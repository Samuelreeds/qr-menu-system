// src/lib/desktop-sync/order-sync.ts
// Cloud side of desktop order upload (Phase 3).
// - The shop comes from the authenticated device, never from the payload.
// - Orders keep their desktop id (primary key = idempotency key), number,
//   timestamps, cashier, items, prices, variants/toppings (customization) and payment state.
// - Uploaded figures are validated for internal consistency (subtotal = items,
//   discount <= subtotal, tax = 0 or 10%, total = subtotal - discount + tax).
// - Re-uploading an order never creates a second one: the existing order is
//   returned, and its status/payment only ever move forward.
// - Stock is deducted from the cloud recipe once, in the same transaction that
//   creates the order (a replay or a racing duplicate cannot deduct twice).

export const MAX_ORDERS_PER_REQUEST = 25;
export const MAX_LOOKUP_IDS = 100;
export const TAX_RATE = 0.1;

const ORDER_TYPES = new Set(['WALK-IN', 'TAKEAWAY', 'TABLE', 'DELIVERY']);
const PAYMENT_METHODS = new Set(['CASH', 'KHQR']);
const CURRENCIES = new Set(['USD', 'KHR']);
const STATUS_RANK: Record<string, number> = { PENDING: 0, PREPARING: 1, COMPLETED: 2, CANCELLED: 3 };
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MONEY_MAX = 10_000_000;
const EPS = 0.011;

export class SyncValidationError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
const bad = (code: string, msg: string): never => { throw new SyncValidationError(code, msg); };
const money = (n: number) => Math.round(n * 100) / 100;
const near = (a: number, b: number) => Math.abs(a - b) < EPS;

const str = (v: unknown, max: number, label: string, required = false): string | null => {
  if (v === null || v === undefined || v === '') {
    if (required) bad('INVALID_ORDER', `${label} is required.`);
    return null;
  }
  if (typeof v !== 'string') bad('INVALID_ORDER', `${label} must be text.`);
  const s = (v as string).trim();
  if (s.length > max) bad('INVALID_ORDER', `${label} is too long.`);
  return s || null;
};
const amount = (v: unknown, label: string, max = MONEY_MAX) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) bad('INVALID_ORDER', `${label} is invalid.`);
  return v as number;
};
const date = (v: unknown, label: string) => {
  const d = typeof v === 'string' || typeof v === 'number' ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) bad('INVALID_ORDER', `${label} is invalid.`);
  if (d!.getFullYear() < 2020 || d!.getTime() > Date.now() + 10 * 60_000) bad('INVALID_ORDER', `${label} is out of range.`);
  return d!;
};

export type UploadedItem = { id: string; productId: string; name: string; price: number; quantity: number; notes: string | null; customization: any };
export type UploadedOrder = {
  id: string; orderNumber: string | null; orderType: string; tableNumber: string | null; deliveryAgent: string | null;
  subtotal: number; discount: number; promoCode: string | null; tax: number; total: number; currency: string;
  amountReceived: number; changeAmount: number; paymentMethod: string; status: string; isPaid: boolean;
  userId: string | null; createdAt: Date; items: UploadedItem[];
};

/** Validates one uploaded order. Throws SyncValidationError (permanent) on bad data. */
export function validateUploadedOrder(raw: any): UploadedOrder {
  if (!raw || typeof raw !== 'object') bad('INVALID_ORDER', 'Order must be an object.');
  const id = typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : bad('INVALID_ORDER', 'Order id is invalid.');
  const orderType = String(raw.orderType || '').toUpperCase();
  if (!ORDER_TYPES.has(orderType)) bad('INVALID_ORDER', 'Order type is invalid.');
  const paymentMethod = String(raw.paymentMethod || '').toUpperCase();
  if (!PAYMENT_METHODS.has(paymentMethod)) bad('INVALID_ORDER', 'Payment method is invalid.');
  const currency = String(raw.currency || 'USD').toUpperCase();
  if (!CURRENCIES.has(currency)) bad('INVALID_ORDER', 'Currency is invalid.');
  const status = String(raw.status || '').toUpperCase();
  if (!(status in STATUS_RANK)) bad('INVALID_ORDER', 'Order status is invalid.');
  if (typeof raw.isPaid !== 'boolean') bad('INVALID_ORDER', 'Paid flag is invalid.');

  if (!Array.isArray(raw.items) || raw.items.length === 0 || raw.items.length > 200) bad('INVALID_ORDER', 'Order must have 1 to 200 items.');
  const itemIds = new Set<string>();
  const items: UploadedItem[] = raw.items.map((i: any, n: number) => {
    if (!i || typeof i !== 'object') bad('INVALID_ORDER', `Item ${n + 1} is invalid.`);
    const iid = typeof i.id === 'string' && ID_RE.test(i.id) ? i.id : bad('INVALID_ORDER', `Item ${n + 1} id is invalid.`);
    if (itemIds.has(iid)) bad('INVALID_ORDER', 'Duplicate item id.');
    itemIds.add(iid);
    const productId = typeof i.productId === 'string' && ID_RE.test(i.productId) ? i.productId : bad('INVALID_ORDER', `Item ${n + 1} product is invalid.`);
    const quantity = i.quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) bad('INVALID_ORDER', `Item ${n + 1} quantity is invalid.`);
    let customization = i.customization ?? null;
    if (typeof customization === 'string') {
      try { customization = JSON.parse(customization); } catch { bad('INVALID_ORDER', `Item ${n + 1} options are invalid.`); }
    }
    if (customization !== null && (typeof customization !== 'object' || JSON.stringify(customization).length > 4000)) bad('INVALID_ORDER', `Item ${n + 1} options are invalid.`);
    return {
      id: iid, productId, name: str(i.name, 120, `Item ${n + 1} name`, true)!, price: amount(i.price, `Item ${n + 1} price`, 1_000_000),
      quantity, notes: str(i.notes, 500, `Item ${n + 1} notes`), customization,
    };
  });

  const subtotal = amount(raw.subtotal, 'Subtotal');
  const discount = amount(raw.discount ?? 0, 'Discount');
  const tax = amount(raw.tax ?? 0, 'Tax');
  const total = amount(raw.total, 'Total');
  const itemsSum = money(items.reduce((t, i) => t + i.price * i.quantity, 0));
  if (!near(subtotal, itemsSum)) bad('TOTALS_MISMATCH', 'Subtotal does not match the items.');
  if (discount > subtotal + EPS) bad('TOTALS_MISMATCH', 'Discount is larger than the subtotal.');
  if (tax !== 0 && !near(tax, money((subtotal - discount) * TAX_RATE))) bad('TOTALS_MISMATCH', 'Tax does not match the tax rate.');
  if (!near(total, money(subtotal - discount + tax))) bad('TOTALS_MISMATCH', 'Total does not match subtotal, discount and tax.');

  return {
    id, orderNumber: str(raw.orderNumber, 40, 'Order number'), orderType,
    tableNumber: str(raw.tableNumber, 20, 'Table number'), deliveryAgent: str(raw.deliveryAgent, 60, 'Delivery agent'),
    subtotal, discount, promoCode: str(raw.promoCode, 40, 'Promo code'), tax, total, currency,
    amountReceived: amount(raw.amountReceived ?? 0, 'Amount received'), changeAmount: amount(raw.changeAmount ?? 0, 'Change'),
    paymentMethod, status, isPaid: raw.isPaid,
    userId: typeof raw.userId === 'string' && ID_RE.test(raw.userId) ? raw.userId : null,
    createdAt: date(raw.createdAt, 'Order date'), items,
  };
}

export type OrderSummary = {
  id: string; shopId: string; orderNumber: string | null; total: number; itemCount: number;
  status: string; isPaid: boolean; createdAt: string;
};
export const summarize = (o: any): OrderSummary => ({
  id: o.id, shopId: o.shopId, orderNumber: o.orderNumber ?? null, total: o.total,
  itemCount: Array.isArray(o.items) ? o.items.length : o._count?.items ?? 0,
  status: o.status, isPaid: o.isPaid, createdAt: new Date(o.createdAt).toISOString(),
});

export type SyncResult =
  | { id: string; result: 'created' | 'updated' | 'unchanged'; order: OrderSummary; cashierLinked?: boolean }
  | { id: string; result: 'rejected'; code: string; error: string; permanent: boolean };

const isUniqueViolation = (e: any) => e?.code === 'P2002' || /unique constraint/i.test(String(e?.message || ''));

/** Same order? Guards against two different orders sharing an id: same total, line
 *  count and creation time. Desktop-created orders ("offline_" ids) keep their line ids
 *  on upload, so those must match exactly too. (Cloud orders copied down to a desktop
 *  got new local line ids, so for them the line ids are not compared.) */
const sameOrder = (existing: any, o: UploadedOrder) => {
  if (!near(existing.total, o.total) || existing.items.length !== o.items.length) return false;
  if (Math.abs(new Date(existing.createdAt).getTime() - o.createdAt.getTime()) > 1000) return false;
  if (!o.id.startsWith('offline_')) return true;
  const ids = new Set(existing.items.map((i: any) => i.id));
  return o.items.every((i) => ids.has(i.id));
};

async function applyForwardUpdate(prisma: any, existing: any, o: UploadedOrder): Promise<SyncResult> {
  const data: any = {};
  if (STATUS_RANK[o.status] > STATUS_RANK[existing.status]) data.status = o.status;
  if (o.isPaid && !existing.isPaid) {
    data.isPaid = true;
    data.paymentMethod = o.paymentMethod;
    data.amountReceived = o.amountReceived;
    data.changeAmount = o.changeAmount;
    if (!data.status && existing.status === 'PENDING' && o.status !== 'PENDING') data.status = o.status;
  }
  if (!Object.keys(data).length) return { id: o.id, result: 'unchanged', order: summarize(existing) };
  // conditional on the state we read, so two racing updates cannot move it backwards
  const n = await prisma.order.updateMany({ where: { id: existing.id, shopId: existing.shopId, status: existing.status, isPaid: existing.isPaid }, data });
  const fresh = await prisma.order.findUnique({ where: { id: existing.id }, include: { items: { select: { id: true } } } });
  return { id: o.id, result: n.count ? 'updated' : 'unchanged', order: summarize(fresh) };
}

async function deductCloudStock(tx: any, shopId: string, o: UploadedOrder, staffName: string) {
  const qtyByProduct = new Map<string, number>();
  for (const i of o.items) qtyByProduct.set(i.productId, (qtyByProduct.get(i.productId) || 0) + i.quantity);
  const recipes = await tx.productIngredient.findMany({ where: { productId: { in: [...qtyByProduct.keys()] } } });
  const need = new Map<string, number>();
  for (const r of recipes) need.set(r.ingredientId, (need.get(r.ingredientId) || 0) + r.quantityUsed * (qtyByProduct.get(r.productId) || 0));
  for (const [ingredientId, used] of need) {
    if (!(used > 0)) continue;
    const ing = await tx.ingredient.findFirst({ where: { id: ingredientId, shopId } });
    if (!ing) continue;
    const newStock = Math.max(0, ing.current - used);
    await tx.ingredient.update({ where: { id: ing.id }, data: { current: newStock } });
    await tx.stockLog.create({
      data: { shopId, ingredientId: ing.id, change: newStock - ing.current, reason: `Sold (${o.orderNumber || o.id}) desktop`, staffName, previousStock: ing.current, newStock },
    });
  }
}

/** Creates or confirms one desktop order for the device's shop. Never throws for bad data. */
export async function syncOrder(prisma: any, shopId: string, raw: any): Promise<SyncResult> {
  const rawId = typeof raw?.id === 'string' ? raw.id.slice(0, 64) : '';
  let o: UploadedOrder;
  try { o = validateUploadedOrder(raw); } catch (e: any) {
    if (e instanceof SyncValidationError) return { id: rawId, result: 'rejected', code: e.code, error: e.message, permanent: true };
    throw e;
  }

  const existingOf = () => prisma.order.findUnique({ where: { id: o.id }, include: { items: { select: { id: true } } } });
  const conflict = (): SyncResult => ({ id: o.id, result: 'rejected', code: 'ID_CONFLICT', error: 'A different order already uses this id.', permanent: true });
  const resolveExisting = async (existing: any) => {
    if (existing.shopId !== shopId || !sameOrder(existing, o)) return conflict();
    return applyForwardUpdate(prisma, existing, o);
  };

  const existing = await existingOf();
  if (existing) return resolveExisting(existing);

  // products must exist in THIS shop's cloud catalog (deleted products are fine: history)
  const productIds = [...new Set(o.items.map((i) => i.productId))];
  const products = await prisma.product.findMany({ where: { id: { in: productIds }, shopId }, select: { id: true } });
  const known = new Set(products.map((p: any) => p.id));
  const missing = productIds.filter((id) => !known.has(id));
  if (missing.length) {
    return { id: o.id, result: 'rejected', code: 'UNKNOWN_PRODUCT', permanent: true,
      error: `${missing.length} product(s) in this order do not exist in the cloud menu (created on the desktop only?).` };
  }

  // keep the cashier only if they are a cloud member of this shop
  let userId: string | null = null;
  let staffName = 'Desktop POS';
  if (o.userId) {
    const m = await prisma.shopUser.findFirst({ where: { userId: o.userId, shopId }, include: { user: { select: { email: true } } } });
    if (m) { userId = o.userId; staffName = m.user?.email?.split('@')[0] || staffName; }
  }

  try {
    const created = await prisma.$transaction(async (tx: any) => {
      const order = await tx.order.create({
        data: {
          id: o.id, shopId, userId, orderNumber: o.orderNumber,
          orderType: o.orderType === 'WALK-IN' ? 'TAKEAWAY' : o.orderType,
          tableNumber: o.tableNumber, deliveryAgent: o.deliveryAgent,
          subtotal: o.subtotal, discount: o.discount, promoCode: o.promoCode, tax: o.tax, total: o.total,
          currency: o.currency, amountReceived: o.amountReceived, changeAmount: o.changeAmount,
          paymentMethod: o.paymentMethod, status: o.status, isPaid: o.isPaid, createdAt: o.createdAt,
          items: { create: o.items.map((i) => ({ id: i.id, productId: i.productId, name: i.name, price: i.price, quantity: i.quantity, notes: i.notes, customization: i.customization ?? undefined, createdAt: o.createdAt })) },
        },
        include: { items: { select: { id: true } } },
      });
      await deductCloudStock(tx, shopId, o, staffName);
      return order;
    });
    return { id: o.id, result: 'created', order: summarize(created), cashierLinked: !!userId };
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    // lost a race with a concurrent upload of the same order (or an item id is taken)
    const again = await existingOf();
    return again ? resolveExisting(again) : conflict();
  }
}

/** Which of these ids exist for this shop (other shops' orders are reported as missing). */
export async function lookupOrders(prisma: any, shopId: string, ids: string[]) {
  const clean = [...new Set(ids.filter((id) => typeof id === 'string' && ID_RE.test(id)))].slice(0, MAX_LOOKUP_IDS);
  const rows = clean.length
    ? await prisma.order.findMany({ where: { id: { in: clean }, shopId }, include: { items: { select: { id: true } } } })
    : [];
  const byId = new Map(rows.map((r: any) => [r.id, summarize(r)]));
  return clean.map((id) => ({ id, found: byId.has(id), order: byId.get(id) ?? null }));
}
