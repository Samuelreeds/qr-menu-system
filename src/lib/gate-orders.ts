// src/lib/gate-orders.ts
// Customer self-ordering from the QR code at the shop's gate (/{slug}/gate).
//
// The customer picks items on their phone, gives a phone number and sends the order; they pay at
// the pickup window. Everything the customer sends is untrusted: the shop comes from the URL, and
// products, sizes and prices are taken from the database (the phone only sends ids, a size name
// and quantities). The order is a normal unpaid TAKEAWAY order with source = 'GATE', so the
// cashier takes payment on it like any other unpaid order.
//
// Pure functions over a Prisma-shaped client (`db`) so they can be tested without a database.
import crypto from 'node:crypto';
import { applyPromotions } from './promotions';

export const GATE_SOURCE = 'GATE';
/** Orders customers place themselves from a table's QR code. */
export const TABLE_SOURCE = 'TABLE';
/** Open table-QR orders allowed per table within 30 minutes. */
export const MAX_OPEN_PER_TABLE = 5;
export const MAX_LINES = 30;
export const MAX_QTY_PER_LINE = 20;
export const MAX_TOTAL_QTY = 60;
export const MAX_NOTE_LENGTH = 200;
/** Unfinished orders one phone number may have at a shop in the last 30 minutes. */
export const MAX_OPEN_PER_PHONE = 3;
/** Gate orders a shop accepts in 5 minutes (stops a script from flooding the kitchen). */
export const MAX_PER_SHOP_5_MIN = 40;
/** Cambodia time (no daylight saving): the daily G-001 numbering restarts at local midnight. */
const SHOP_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

type Db = any;
export type GateFailure = { success: false; code: string; error: string };
export type GateCartLine = { productId: string; variant: string | null; qty: number; notes: string | null };

const fail = (code: string, error: string): GateFailure => ({ success: false, code, error });
const cents = (n: number) => Math.round(n * 100) / 100;

/** Digits only (a leading + is kept), 8 to 15 digits; null if it is not a usable phone number. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const plus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[\s\-().]/g, '').replace(/^\+/, '');
  if (!/^\d{8,15}$/.test(digits)) return null;
  return (plus ? '+' : '') + digits;
}

/** The cart as sent by the phone, checked for shape and size. */
export function validateCart(raw: unknown): GateCartLine[] | GateFailure {
  if (!Array.isArray(raw) || raw.length === 0) return fail('EMPTY_CART', 'Your order is empty.');
  if (raw.length > MAX_LINES) return fail('CART_TOO_LARGE', `Please order at most ${MAX_LINES} different items at once.`);
  const lines: GateCartLine[] = [];
  let total = 0;
  for (const r of raw) {
    const productId = typeof r?.productId === 'string' ? r.productId : '';
    const qty = Number(r?.qty);
    if (!productId || productId.length > 64) return fail('INVALID_ITEM', 'One of the items is not valid. Please refresh the menu.');
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_LINE) return fail('INVALID_QTY', `Quantity must be between 1 and ${MAX_QTY_PER_LINE}.`);
    const variant = typeof r?.variant === 'string' && r.variant.trim() ? r.variant.trim().slice(0, 64) : null;
    const notes = typeof r?.notes === 'string' && r.notes.trim() ? r.notes.trim().slice(0, MAX_NOTE_LENGTH) : null;
    total += qty;
    lines.push({ productId, variant, qty, notes });
  }
  if (total > MAX_TOTAL_QTY) return fail('CART_TOO_LARGE', `Please order at most ${MAX_TOTAL_QTY} items at once.`);
  return lines;
}

/** Start of today in the shop's time zone, as a UTC Date. */
export function shopDayStart(now: Date): Date {
  const local = new Date(now.getTime() + SHOP_UTC_OFFSET_MS);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - SHOP_UTC_OFFSET_MS);
}

export type GateShop = { id: string; slug: string; name: string; status: string; deletedAt: Date | null; isDemo?: boolean; expiresAt?: Date | null; settings: { name?: string | null; gateOrderEnabled?: boolean; tableOrderEnabled?: boolean } | null };

/** Finds the shop by slug (or legacy id) with what the gate needs. */
export function findGateShop(db: Db, slug: string): Promise<GateShop | null> {
  return db.shop.findFirst({
    where: { OR: [{ slug }, { id: slug }] },
    select: { id: true, slug: true, name: true, status: true, deletedAt: true, isDemo: true, expiresAt: true, settings: { select: { name: true, gateOrderEnabled: true, tableOrderEnabled: true } } },
  });
}

/** Why the gate cannot take orders right now, or null when it can. */
export function gateClosedReason(shop: GateShop | null, featureAllowed: boolean, now: Date): string | null {
  if (!shop || shop.deletedAt || shop.status === 'LOCKED') return 'This shop is not available.';
  if (shop.isDemo && shop.expiresAt && new Date(shop.expiresAt).getTime() <= now.getTime()) return 'This shop is not available.';
  if (!featureAllowed || !shop.settings?.gateOrderEnabled) return 'Ordering from the gate is not available right now. Please order at the window.';
  return null;
}

/** Why a table QR cannot take orders right now, or null when it can. */
export function tableClosedReason(shop: GateShop | null, featureAllowed: boolean, now: Date): string | null {
  if (!shop || shop.deletedAt || shop.status === 'LOCKED') return 'This shop is not available.';
  if (shop.isDemo && shop.expiresAt && new Date(shop.expiresAt).getTime() <= now.getTime()) return 'This shop is not available.';
  if (!featureAllowed || !shop.settings?.tableOrderEnabled) return 'Ordering from the table is not available right now. Please ask the staff.';
  return null;
}

/** From the gate: phone required. From a table QR: tableId instead, no phone. */
export type PlaceGateOrderInput = { slug: string; items: unknown; phone?: unknown; tableId?: unknown };
export type PlaceGateOrderDeps = {
  /** Plan features of the shop: whether gate ordering is allowed and whether campaign discounts apply. */
  features: (shopId: string) => Promise<{ orderFromGate: boolean; campaignDiscounts: boolean }>;
  /** The shop's campaign deals (src/lib/promotions.ts); only used when campaign discounts apply. */
  promotions?: (shopId: string) => Promise<any[]>;
  now?: () => Date;
  token?: () => string;
};
export type PlaceGateOrderResult =
  | { success: true; orderId: string; orderNumber: string; token: string; shopSlug: string; total: number; shopId: string; phone: string; createdAt: Date;
      /** campaign deal savings already taken off `total`, and the deal names */
      discount: number; deals: string[];
      source: string; tableLabel: string | null;
      items: { name: string; size: string | null; quantity: number; price: number }[] }
  | GateFailure;

/** Validates and saves one customer order from the gate or from a table QR. Never throws for bad input. */
export async function placeGateOrder(db: Db, input: PlaceGateOrderInput, deps: PlaceGateOrderDeps): Promise<PlaceGateOrderResult> {
  const now = deps.now?.() ?? new Date();
  const slug = typeof input?.slug === 'string' ? input.slug.slice(0, 120) : '';
  if (!slug) return fail('SHOP_UNAVAILABLE', 'This shop is not available.');

  const tableId = typeof input?.tableId === 'string' && input.tableId.trim() ? input.tableId.trim().slice(0, 64) : null;
  const source = tableId ? TABLE_SOURCE : GATE_SOURCE;
  const phone = tableId ? null : normalizePhone(input?.phone);
  if (!tableId && !phone) return fail('INVALID_PHONE', 'Please enter a valid phone number so we can reach you about your order.');
  const cart = validateCart(input?.items);
  if (!Array.isArray(cart)) return cart;

  const shop = await findGateShop(db, slug);
  const features = shop ? await deps.features(shop.id) : { orderFromGate: false, campaignDiscounts: false };
  const closed = tableId ? tableClosedReason(shop, features.orderFromGate, now) : gateClosedReason(shop, features.orderFromGate, now);
  if (closed || !shop) return fail(tableId ? 'TABLE_CLOSED' : 'GATE_CLOSED', closed || 'This shop is not available.');

  let tableLabel: string | null = null;
  if (tableId) {
    const table = await db.table.findFirst({ where: { id: tableId, shopId: shop.id, isActive: true }, select: { label: true } });
    if (!table) return fail('TABLE_UNAVAILABLE', 'This table QR code is not active. Please ask the staff.');
    tableLabel = table.label;
  }

  // flood limits
  const since30 = new Date(now.getTime() - 30 * 60 * 1000);
  const [openForCustomer, recentForShop] = await Promise.all([
    tableId
      ? db.order.count({ where: { shopId: shop.id, source: TABLE_SOURCE, tableNumber: tableLabel, status: { in: ['PENDING', 'PREPARING'] }, createdAt: { gte: since30 } } })
      : db.order.count({ where: { shopId: shop.id, source: GATE_SOURCE, customerPhone: phone, status: { in: ['PENDING', 'PREPARING'] }, createdAt: { gte: since30 } } }),
    db.order.count({ where: { shopId: shop.id, source: { in: [GATE_SOURCE, TABLE_SOURCE] }, createdAt: { gte: new Date(now.getTime() - 5 * 60 * 1000) } } }),
  ]);
  if (tableId && openForCustomer >= MAX_OPEN_PER_TABLE) return fail('TOO_MANY_OPEN', 'This table already has several orders waiting. Please ask the staff.');
  if (!tableId && openForCustomer >= MAX_OPEN_PER_PHONE) return fail('TOO_MANY_OPEN', 'You already have orders waiting. Please collect them at the window first.');
  if (recentForShop >= MAX_PER_SHOP_5_MIN) return fail('BUSY', tableId ? 'The shop is very busy right now. Please try again in a few minutes or ask the staff.' : 'The shop is very busy right now. Please try again in a few minutes or order at the window.');

  // prices, sizes and availability come from the database
  const productIds = [...new Set(cart.map((l) => l.productId))];
  const products = await db.product.findMany({
    where: { id: { in: productIds }, shopId: shop.id, deletedAt: null },
    include: { variants: true, category: { select: { discount: true } }, ingredients: true },
  });
  const byId = new Map<string, any>(products.map((p: any) => [p.id, p]));

  const items: { productId: string; name: string; price: number; quantity: number; notes: string | null; customization: any }[] = [];
  const promoLines: { key: string; productId: string; categoryId: string | null; unitPrice: number; fullPrice: number; qty: number }[] = [];
  for (const line of cart) {
    const p = byId.get(line.productId);
    if (!p) return fail('ITEM_UNAVAILABLE', 'An item in your order is no longer on the menu. Please remove it and try again.');
    if (p.isSoldOut) return fail('SOLD_OUT', `${p.name} is sold out. Please remove it and try again.`);
    const sizes = (p.variants || []).filter((v: any) => v.name !== 'Default');
    let unit = Number(p.price) || 0;
    let size: string | null = null;
    if (sizes.length > 0) {
      const v = sizes.find((x: any) => String(x.name).toLowerCase() === (line.variant || '').toLowerCase());
      if (!v) return fail('CHOOSE_SIZE', `Please choose an option for ${p.name}.`);
      unit = Number(v.price) || 0;
      size = v.name;
    }
    const full = unit;
    const discount = features.campaignDiscounts ? (p.discount > 0 ? p.discount : (p.category?.discount || 0)) : 0;
    if (discount > 0) unit = unit * (1 - discount / 100);
    promoLines.push({ key: String(promoLines.length), productId: p.id, categoryId: p.categoryId ?? null, unitPrice: cents(unit), fullPrice: cents(full), qty: line.qty });
    items.push({ productId: p.id, name: p.name, price: cents(unit), quantity: line.qty, notes: line.notes, customization: size ? { size } : null });
  }
  const subtotal = cents(items.reduce((s, i) => s + i.price * i.quantity, 0));
  // campaign deals (best deal only; see src/lib/promotions.ts)
  const deals = features.campaignDiscounts && deps.promotions ? applyPromotions(promoLines, await deps.promotions(shop.id), now) : null;
  const promoDiscount = cents(Math.min(subtotal, deals?.discount || 0));
  const total = cents(subtotal - promoDiscount);

  const todayCount = await db.order.count({ where: { shopId: shop.id, source, createdAt: { gte: shopDayStart(now) } } });
  const orderNumber = `${tableId ? 'TB' : 'G'}-${String(todayCount + 1).padStart(3, '0')}`;
  const token = deps.token?.() ?? crypto.randomBytes(18).toString('base64url');

  const order = await db.$transaction(async (tx: any) => {
    const created = await tx.order.create({
      data: {
        shopId: shop.id, orderNumber, orderType: tableId ? 'TABLE' : 'TAKEAWAY', tableNumber: tableLabel, source, customerPhone: phone, publicToken: token,
        subtotal, discount: promoDiscount, promoCode: promoDiscount > 0 ? deals!.label : null, tax: 0, total, currency: 'USD', amountReceived: 0, changeAmount: 0,
        paymentMethod: 'CASH', status: 'PENDING', isPaid: false, createdAt: now,
        items: { create: items.map((i) => ({ ...i, customization: i.customization ?? undefined })) },
      },
    });
    // stock is taken when the order is placed, the same as a POS sale
    for (const line of cart) {
      for (const recipe of byId.get(line.productId)?.ingredients || []) {
        const used = recipe.quantityUsed * line.qty;
        if (!(used > 0)) continue;
        const ing = await tx.ingredient.findFirst({ where: { id: recipe.ingredientId, shopId: shop.id } });
        if (!ing) continue;
        const newStock = Math.max(0, ing.current - used);
        await tx.ingredient.update({ where: { id: ing.id }, data: { current: newStock } });
        await tx.stockLog.create({ data: { shopId: shop.id, ingredientId: ing.id, change: newStock - ing.current, reason: `Sold (${orderNumber}) ${tableId ? 'table' : 'gate'}`, staffName: tableId ? 'Table order' : 'Gate order', previousStock: ing.current, newStock } });
      }
    }
    return created;
  });

  return {
    success: true, orderId: order.id, orderNumber, token, shopSlug: shop.slug, total, shopId: shop.id, phone: phone || '', createdAt: now,
    discount: promoDiscount, deals: promoDiscount > 0 ? deals!.applied.map((a) => a.name) : [],
    source, tableLabel,
    items: items.map((i) => ({ name: i.name, size: i.customization?.size ?? null, quantity: i.quantity, price: i.price })),
  };
}

export type GateOrderStatus = {
  orderNumber: string; status: string; isPaid: boolean; total: number; createdAt: string; phoneEnding: string;
  /** 'GATE' or 'TABLE'; tableLabel for table orders. */
  source: string; tableLabel: string | null;
  items: { name: string; size: string | null; quantity: number; price: number }[];
};

/** One gate/table order's status for the customer's phone; null unless the id AND token match. */
export async function readGateOrderStatus(db: Db, orderId: unknown, token: unknown): Promise<GateOrderStatus | null> {
  if (typeof orderId !== 'string' || typeof token !== 'string' || !orderId || token.length < 16 || orderId.length > 64 || token.length > 64) return null;
  const o = await db.order.findFirst({
    where: { id: orderId, publicToken: token, source: { in: [GATE_SOURCE, TABLE_SOURCE] } },
    select: { orderNumber: true, status: true, isPaid: true, total: true, createdAt: true, customerPhone: true, source: true, tableNumber: true, items: { select: { name: true, quantity: true, price: true, customization: true } } },
  });
  if (!o) return null;
  return {
    orderNumber: o.orderNumber || '', status: o.status, isPaid: o.isPaid, total: o.total, createdAt: new Date(o.createdAt).toISOString(),
    phoneEnding: String(o.customerPhone || '').slice(-3),
    source: o.source || GATE_SOURCE, tableLabel: o.source === TABLE_SOURCE ? o.tableNumber || null : null,
    items: o.items.map((i: any) => ({ name: i.name, size: (i.customization as any)?.size || null, quantity: i.quantity, price: i.price })),
  };
}

/** Most gate orders a desktop POS downloads per request. */
export const DESKTOP_GATE_BATCH = 50;

/**
 * Gate orders for a desktop POS to download: created at or after `since` (and within the last 24
 * hours), oldest first. The desktop keeps the cloud order id, so a repeat is recognised and
 * skipped, and its later payment/status upload updates this same order.
 */
export async function listGateOrdersForDesktop(db: Db, shopId: string, sinceRaw: unknown, now = new Date(), opts: { includeTable?: boolean } = {}) {
  const floor = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const since = typeof sinceRaw === 'string' && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw) : floor;
  const rows = await db.order.findMany({
    // table-QR orders only for desktops that ask for them (0.1.11+); older ones would show them as gate orders
    where: { shopId, source: opts.includeTable ? { in: [GATE_SOURCE, TABLE_SOURCE] } : GATE_SOURCE, createdAt: { gte: since > floor ? since : floor } },
    orderBy: { createdAt: 'asc' },
    take: DESKTOP_GATE_BATCH,
    select: {
      id: true, orderNumber: true, orderType: true, subtotal: true, discount: true, tax: true, total: true, currency: true,
      paymentMethod: true, status: true, isPaid: true, amountReceived: true, changeAmount: true, customerPhone: true, createdAt: true,
      source: true, tableNumber: true,
      items: { select: { id: true, productId: true, name: true, price: true, quantity: true, notes: true, customization: true }, orderBy: { id: 'asc' } },
    },
  });
  return rows.map((o: any) => ({ ...o, source: o.source || GATE_SOURCE, createdAt: new Date(o.createdAt).toISOString() }));
}

// ---- Telegram alert text (sent by src/lib/gate-telegram.ts) ----
const escHtml = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export type GateOrderSummary = {
  orderNumber: string;
  phone: string;
  /** Set for orders from a table QR (no phone then). */
  tableLabel?: string | null;
  total: number;
  createdAt: Date;
  items: { name: string; size: string | null; quantity: number; price: number }[];
};

/** The Telegram message for a gate or table-QR order (HTML). */
export function gateOrderMessage(shopName: string, o: GateOrderSummary): string {
  const time = o.createdAt.toLocaleTimeString('en-GB', { timeZone: 'Asia/Phnom_Penh', hour: '2-digit', minute: '2-digit' });
  const lines = o.items.map((i) => `• ${i.quantity}× ${escHtml(i.name)}${i.size ? ` (${escHtml(i.size)})` : ''} — $${(i.price * i.quantity).toFixed(2)}`);
  if (o.tableLabel) {
    return [
      `🍽 <b>New table order · Table ${escHtml(o.tableLabel)}</b>`,
      `${escHtml(shopName)} · ${time} · ${escHtml(o.orderNumber)}`,
      '',
      ...lines,
      '',
      `<b>Total: $${o.total.toFixed(2)}</b> (unpaid)`,
    ].join('\n');
  }
  return [
    `🛎 <b>New gate order ${escHtml(o.orderNumber)}</b>`,
    `${escHtml(shopName)} · ${time}`,
    `📞 ${escHtml(o.phone)}`,
    '',
    ...lines,
    '',
    `<b>Total: $${o.total.toFixed(2)}</b> (unpaid: pay at the window)`,
  ].join('\n');
}

