// Ordering from the gate QR (src/lib/gate-orders.ts) against an in-memory stand-in for Prisma.
// Run: npm run test:gate
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeGateOrder, readGateOrderStatus, normalizePhone, validateCart, shopDayStart, MAX_OPEN_PER_PHONE, MAX_OPEN_PER_TABLE, listGateOrdersForDesktop, gateOrderMessage } from '../../src/lib/gate-orders.ts';

const NOW = new Date('2026-12-11T03:00:00Z'); // 10:00 in Phnom Penh

function makeDb(over: { gateOn?: boolean; tableOn?: boolean; status?: string; deletedAt?: Date | null } = {}) {
  const shop = { id: 'shop1', slug: 'hum', name: 'Hum', status: over.status ?? 'ACTIVE', deletedAt: over.deletedAt ?? null, isDemo: false, expiresAt: null, settings: { name: 'Hum Cafe', gateOrderEnabled: over.gateOn ?? true, tableOrderEnabled: over.tableOn ?? true } };
  const tables = [
    { id: 'tbl1', shopId: 'shop1', label: 'T01', isActive: true },
    { id: 'tbl-off', shopId: 'shop1', label: 'T09', isActive: false },
    { id: 'tbl-other', shopId: 'shop2', label: 'T01', isActive: true },
  ];
  const products = [
    { id: 'latte', shopId: 'shop1', name: 'Latte', price: 1.65, discount: 0, isSoldOut: false, deletedAt: null, category: { discount: 0 },
      variants: [{ name: 'Hot', price: 1.65 }, { name: 'Iced', price: 1.75 }, { name: 'Frappe', price: 2.0 }], ingredients: [{ ingredientId: 'milk', quantityUsed: 0.2 }] },
    { id: 'soda', shopId: 'shop1', name: 'Peach Soda', price: 1.75, discount: 20, isSoldOut: false, deletedAt: null, category: { discount: 0 }, variants: [{ name: 'Default', price: 1.75 }], ingredients: [] },
    { id: 'gone', shopId: 'shop1', name: 'Old', price: 1, discount: 0, isSoldOut: true, deletedAt: null, category: { discount: 0 }, variants: [], ingredients: [] },
    { id: 'other', shopId: 'shop2', name: 'Other shop drink', price: 0.1, discount: 0, isSoldOut: false, deletedAt: null, category: { discount: 0 }, variants: [], ingredients: [] },
  ];
  const ingredients = [{ id: 'milk', shopId: 'shop1', current: 10 }];
  const orders: any[] = [];
  const stockLogs: any[] = [];
  const matches = (o: any, w: any) => Object.entries(w).every(([k, v]: [string, any]) => {
    if (v && typeof v === 'object' && 'in' in v) return v.in.includes(o[k]);
    if (v && typeof v === 'object' && 'gte' in v) return o[k] >= v.gte;
    return o[k] === v;
  });
  const db: any = {
    shop: { findFirst: async ({ where }: any) => (where.OR.some((c: any) => c.slug === shop.slug || c.id === shop.id) ? shop : null) },
    product: { findMany: async ({ where }: any) => products.filter((p) => where.id.in.includes(p.id) && p.shopId === where.shopId && p.deletedAt === null) },
    order: {
      count: async ({ where }: any) => orders.filter((o) => matches(o, where)).length,
      create: async ({ data }: any) => { const o = { id: `ord${orders.length + 1}`, ...data, items: data.items.create }; orders.push(o); return o; },
      findFirst: async ({ where }: any) => orders.find((o) => matches(o, where)) ?? null,
      findMany: async ({ where }: any) => orders.filter((o) => matches(o, where)),
    },
    table: { findFirst: async ({ where }: any) => tables.find((t) => matches(t, where)) ?? null },
    ingredient: {
      findFirst: async ({ where }: any) => ingredients.find((i) => i.id === where.id && i.shopId === where.shopId) ?? null,
      update: async ({ where, data }: any) => Object.assign(ingredients.find((i) => i.id === where.id)!, data),
    },
    stockLog: { create: async ({ data }: any) => { stockLogs.push(data); return data; } },
    $transaction: async (fn: any) => fn(db),
  };
  return { db, orders, ingredients, stockLogs, shop };
}

let tokenN = 0;
const deps = (features = { orderFromGate: true, campaignDiscounts: true }) => ({
  features: async () => features, now: () => NOW, token: () => `tok_${String(++tokenN).padStart(20, '0')}`,
});
const latte = (variant: string | null = 'Iced', qty = 2) => ({ productId: 'latte', variant, qty });

test('phone numbers: spaces and dashes removed, 8 to 15 digits, + kept', () => {
  assert.equal(normalizePhone(' 012 345-678 '), '012345678');
  assert.equal(normalizePhone('+855 12 345 678'), '+85512345678');
  assert.equal(normalizePhone('1234567'), null);
  assert.equal(normalizePhone('012abc345'), null);
  assert.equal(normalizePhone(12345678), null);
});

test('cart shape and size limits', () => {
  assert.equal((validateCart([]) as any).code, 'EMPTY_CART');
  assert.equal((validateCart([{ productId: 'a', qty: 0 }]) as any).code, 'INVALID_QTY');
  assert.equal((validateCart([{ productId: 'a', qty: 1.5 }]) as any).code, 'INVALID_QTY');
  assert.equal((validateCart(Array.from({ length: 31 }, () => ({ productId: 'a', qty: 1 }))) as any).code, 'CART_TOO_LARGE');
  assert.equal((validateCart([{ productId: 'a', qty: 20 }, { productId: 'b', qty: 20 }, { productId: 'c', qty: 20 }, { productId: 'd', qty: 1 }]) as any).code, 'CART_TOO_LARGE');
  assert.deepEqual(validateCart([{ productId: 'a', qty: 2, variant: ' Iced ', notes: '  less sugar ' }]), [{ productId: 'a', variant: 'Iced', qty: 2, notes: 'less sugar' }]);
});

test('a valid order is saved unpaid with database prices, the chosen size and the phone', async () => {
  const { db, orders } = makeDb();
  const res: any = await placeGateOrder(db, { slug: 'hum', phone: '012 345 678', items: [latte('iced', 2), { productId: 'soda', qty: 1, variant: null }] }, deps());
  assert.equal(res.success, true);
  assert.equal(res.orderNumber, 'G-001');
  const o = orders[0];
  assert.equal(o.source, 'GATE');
  assert.equal(o.orderType, 'TAKEAWAY');
  assert.equal(o.status, 'PENDING');
  assert.equal(o.isPaid, false);
  assert.equal(o.amountReceived, 0);
  assert.equal(o.customerPhone, '012345678');
  assert.equal(o.shopId, 'shop1');
  // Iced latte 1.75 x2 + soda 1.75 with 20% off = 1.40
  assert.deepEqual(o.items.map((i: any) => [i.name, i.price, i.quantity, i.customization?.size ?? null]), [['Latte', 1.75, 2, 'Iced'], ['Peach Soda', 1.4, 1, null]]);
  assert.equal(o.total, 4.9);
  assert.equal(o.tax, 0);
});

test('campaign discounts are not applied when the plan has no campaigns', async () => {
  const { db, orders } = makeDb();
  await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [{ productId: 'soda', qty: 1 }] }, deps({ orderFromGate: true, campaignDiscounts: false }));
  assert.equal(orders[0].total, 1.75);
});

test('stock is taken from the recipe once, like a POS sale', async () => {
  const { db, ingredients, stockLogs } = makeDb();
  await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte('Hot', 3)] }, deps());
  assert.equal(Math.round(ingredients[0].current * 100) / 100, 9.4);
  assert.equal(stockLogs.length, 1);
  assert.match(stockLogs[0].reason, /G-001/);
});

test('a drink with sizes needs a size; prices never come from the phone', async () => {
  const { db, orders } = makeDb();
  assert.equal(((await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte(null)] }, deps())) as any).code, 'CHOOSE_SIZE');
  assert.equal(((await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte('Giant')] }, deps())) as any).code, 'CHOOSE_SIZE');
  await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [{ productId: 'latte', variant: 'Frappe', qty: 1, price: 0.01 } as any] }, deps());
  assert.equal(orders[0].total, 2);
});

test('sold-out items and other shops’ products are refused', async () => {
  const { db, orders } = makeDb();
  assert.equal(((await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [{ productId: 'gone', qty: 1 }] }, deps())) as any).code, 'SOLD_OUT');
  assert.equal(((await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [{ productId: 'other', qty: 1 }] }, deps())) as any).code, 'ITEM_UNAVAILABLE');
  assert.equal(orders.length, 0);
});

test('closed when switched off, not in the plan, locked or deleted', async () => {
  for (const [db, features] of [
    [makeDb({ gateOn: false }).db, { orderFromGate: true, campaignDiscounts: true }],
    [makeDb().db, { orderFromGate: false, campaignDiscounts: true }],
  ] as const) {
    assert.equal(((await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte()] }, deps(features))) as any).code, 'GATE_CLOSED');
  }
  assert.equal(((await placeGateOrder(makeDb({ status: 'LOCKED' }).db, { slug: 'hum', phone: '012345678', items: [latte()] }, deps())) as any).code, 'GATE_CLOSED');
  assert.equal(((await placeGateOrder(makeDb({ deletedAt: new Date() }).db, { slug: 'hum', phone: '012345678', items: [latte()] }, deps())) as any).code, 'GATE_CLOSED');
  assert.equal(((await placeGateOrder(makeDb().db, { slug: 'nope', phone: '012345678', items: [latte()] }, deps())) as any).code, 'GATE_CLOSED');
});

test('bad phone is refused before anything is saved', async () => {
  const { db, orders } = makeDb();
  assert.equal(((await placeGateOrder(db, { slug: 'hum', phone: '12', items: [latte()] }, deps())) as any).code, 'INVALID_PHONE');
  assert.equal(orders.length, 0);
});

test(`one phone can have at most ${MAX_OPEN_PER_PHONE} unfinished orders`, async () => {
  const { db } = makeDb();
  for (let i = 0; i < MAX_OPEN_PER_PHONE; i++) assert.equal(((await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte()] }, deps())) as any).success, true);
  assert.equal(((await placeGateOrder(db, { slug: 'hum', phone: '012 345 678', items: [latte()] }, deps())) as any).code, 'TOO_MANY_OPEN');
  assert.equal(((await placeGateOrder(db, { slug: 'hum', phone: '098765432', items: [latte()] }, deps())) as any).success, true);
});

test('numbers count up per day: G-001, G-002 ...', async () => {
  const { db } = makeDb();
  const a: any = await placeGateOrder(db, { slug: 'hum', phone: '011111111', items: [latte()] }, deps());
  const b: any = await placeGateOrder(db, { slug: 'hum', phone: '022222222', items: [latte()] }, deps());
  assert.deepEqual([a.orderNumber, b.orderNumber], ['G-001', 'G-002']);
  // Phnom Penh midnight = 17:00 UTC the day before
  assert.equal(shopDayStart(NOW).toISOString(), '2026-12-10T17:00:00.000Z');
});

test('status is only readable with the right token', async () => {
  const { db } = makeDb();
  const res: any = await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte('Iced', 1)] }, deps());
  const s = await readGateOrderStatus(db, res.orderId, res.token);
  assert.equal(s?.orderNumber, 'G-001');
  assert.equal(s?.status, 'PENDING');
  assert.equal(s?.phoneEnding, '678');
  assert.deepEqual(s?.items, [{ name: 'Latte', size: 'Iced', quantity: 1, price: 1.75 }]);
  assert.equal(await readGateOrderStatus(db, res.orderId, 'tok_wrongwrongwrongwrong'), null);
  assert.equal(await readGateOrderStatus(db, res.orderId, 'short'), null);
  assert.equal(await readGateOrderStatus(db, res.orderId, undefined), null);
});

test('desktop sends a gate order back as paid: the web updates the same order (no copy, no rejection)', async () => {
  const { syncOrder } = await import('../../src/lib/desktop-sync/order-sync.ts');
  const { db, orders } = makeDb();
  const placed: any = await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte('Iced', 2)] }, deps());
  const cloud = orders[0];
  cloud.items = cloud.items.map((i: any, n: number) => ({ ...i, id: `item${n + 1}` }));
  // what the desktop uploads after the cashier took cash (electron/sync-service.ts toUpload shape)
  const upload = {
    id: placed.orderId, orderNumber: 'G-001', orderType: 'TAKEAWAY', tableNumber: null, deliveryAgent: null,
    subtotal: cloud.subtotal, discount: 0, promoCode: null, tax: 0, total: cloud.total, currency: 'USD',
    amountReceived: 5, changeAmount: 1.5, paymentMethod: 'CASH', status: 'COMPLETED', isPaid: true, userId: null,
    createdAt: NOW.toISOString(),
    items: cloud.items.map((i: any) => ({ id: i.id, productId: i.productId, name: i.name, price: i.price, quantity: i.quantity, notes: null, customization: JSON.stringify(i.customization) })),
  };
  const syncDb: any = {
    order: {
      findUnique: async ({ where }: any) => { const o = orders.find((x) => x.id === where.id); return o ? { ...o, items: o.items.map((i: any) => ({ id: i.id })) } : null; },
      updateMany: async ({ where, data }: any) => { const o = orders.find((x) => x.id === where.id && x.status === where.status && x.isPaid === where.isPaid); if (!o) return { count: 0 }; Object.assign(o, data); return { count: 1 }; },
    },
  };
  const r: any = await syncOrder(syncDb, 'shop1', upload);
  assert.equal(r.result, 'updated');
  assert.equal(orders.length, 1);
  assert.equal(orders[0].isPaid, true);
  assert.equal(orders[0].status, 'COMPLETED');
  assert.equal(orders[0].amountReceived, 5);
});

test('Telegram message lists the order, phone and unpaid total', async () => {
  const { gateOrderMessage } = await import('../../src/lib/gate-orders.ts');
  const msg = gateOrderMessage('Hum <Cafe>', { orderNumber: 'G-007', phone: '012345678', total: 4.9, createdAt: NOW, items: [{ name: 'Latte', size: 'Iced', quantity: 2, price: 1.75 }] });
  assert.match(msg, /New gate order G-007/);
  assert.match(msg, /Hum &lt;Cafe&gt; · 10:00/);
  assert.match(msg, /012345678/);
  assert.match(msg, /2× Latte \(Iced\) — \$3\.50/);
  assert.match(msg, /Total: \$4\.90/);
});

// ---------------------------------------------------------------- ordering from a table QR

test('table order: no phone, saved to that table as an unpaid TABLE order numbered TB-001', async () => {
  const { db, orders, stockLogs } = makeDb();
  const res: any = await placeGateOrder(db, { slug: 'hum', tableId: 'tbl1', items: [latte('Hot', 1)] }, deps());
  assert.equal(res.success, true);
  assert.equal(res.orderNumber, 'TB-001');
  assert.equal(res.tableLabel, 'T01');
  assert.equal(res.source, 'TABLE');
  const o = orders[0];
  assert.equal(o.source, 'TABLE');
  assert.equal(o.orderType, 'TABLE');
  assert.equal(o.tableNumber, 'T01');
  assert.equal(o.customerPhone, null);
  assert.equal(o.isPaid, false);
  assert.equal(o.total, 1.65);
  assert.match(stockLogs[0].reason, /TB-001\) table/);
  // the gate keeps its own numbering
  const g: any = await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte()] }, deps());
  assert.equal(g.orderNumber, 'G-001');
});

test('table order: refused when switched off, not in the plan, or the table is off / of another shop', async () => {
  const items = [latte('Hot', 1)];
  assert.equal(((await placeGateOrder(makeDb({ tableOn: false }).db, { slug: 'hum', tableId: 'tbl1', items }, deps())) as any).code, 'TABLE_CLOSED');
  assert.equal(((await placeGateOrder(makeDb().db, { slug: 'hum', tableId: 'tbl1', items }, deps({ orderFromGate: false, campaignDiscounts: false }))) as any).code, 'TABLE_CLOSED');
  assert.equal(((await placeGateOrder(makeDb().db, { slug: 'hum', tableId: 'tbl-off', items }, deps())) as any).code, 'TABLE_UNAVAILABLE');
  assert.equal(((await placeGateOrder(makeDb().db, { slug: 'hum', tableId: 'tbl-other', items }, deps())) as any).code, 'TABLE_UNAVAILABLE');
  // the gate switch does not open tables, and the table switch does not open the gate
  assert.equal(((await placeGateOrder(makeDb({ gateOn: false }).db, { slug: 'hum', tableId: 'tbl1', items }, deps())) as any).success, true);
  assert.equal(((await placeGateOrder(makeDb({ gateOn: false }).db, { slug: 'hum', phone: '012345678', items }, deps())) as any).code, 'GATE_CLOSED');
});

test(`table order: at most ${MAX_OPEN_PER_TABLE} unfinished orders per table`, async () => {
  const { db } = makeDb();
  for (let i = 0; i < MAX_OPEN_PER_TABLE; i++) assert.equal(((await placeGateOrder(db, { slug: 'hum', tableId: 'tbl1', items: [latte('Hot', 1)] }, deps())) as any).success, true);
  assert.equal(((await placeGateOrder(db, { slug: 'hum', tableId: 'tbl1', items: [latte('Hot', 1)] }, deps())) as any).code, 'TOO_MANY_OPEN');
});

test('table order: status page shows the table; desktop gets table orders only when it asks', async () => {
  const { db } = makeDb();
  const t: any = await placeGateOrder(db, { slug: 'hum', tableId: 'tbl1', items: [latte('Hot', 1)] }, deps());
  await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte()] }, deps());
  const s = await readGateOrderStatus(db, t.orderId, t.token);
  assert.equal(s?.source, 'TABLE');
  assert.equal(s?.tableLabel, 'T01');
  assert.equal(s?.phoneEnding, '');
  const old = await listGateOrdersForDesktop(db, 'shop1', null, NOW);
  assert.deepEqual(old.map((o: any) => o.source), ['GATE'], 'older desktops: gate orders only');
  const all = await listGateOrdersForDesktop(db, 'shop1', null, NOW, { includeTable: true });
  assert.deepEqual(all.map((o: any) => o.source).sort(), ['GATE', 'TABLE']);
});

test('Telegram message for a table order names the table, no phone line', () => {
  const msg = gateOrderMessage('Hum <Cafe>', { orderNumber: 'TB-003', phone: '', tableLabel: 'T01', total: 3.5, createdAt: NOW, items: [{ name: 'Latte', size: 'Hot', quantity: 2, price: 1.75 }] });
  assert.match(msg, /New table order · Table T01/);
  assert.match(msg, /Hum &lt;Cafe&gt;/);
  assert.doesNotMatch(msg, /📞/);
  assert.match(msg, /Total: \$3\.50/);
});

test('campaign deals: Buy 1 get 1 free is taken off the order total; none without the plan feature', async () => {
  const b1g1 = { id: 'promo1', name: 'B1G1 Latte', type: 'BUY_X_GET_Y', active: true, scope: 'PRODUCTS', targetIds: '["latte"]', buyQty: 1, getQty: 1 };
  const withDeals = (features = { orderFromGate: true, campaignDiscounts: true }) => ({ ...deps(features), promotions: async () => [b1g1] });
  const { db, orders } = makeDb();
  const res: any = await placeGateOrder(db, { slug: 'hum', phone: '012345678', items: [latte('Iced', 2), { productId: 'soda', qty: 1, variant: null }] }, withDeals());
  assert.equal(res.success, true);
  // 2 iced lattes (1 free) + soda 1.40 = 4.90 - 1.75
  assert.equal(orders[0].subtotal, 4.9);
  assert.equal(orders[0].discount, 1.75);
  assert.equal(orders[0].total, 3.15);
  assert.equal(orders[0].promoCode, 'B1G1 Latte');
  assert.equal(res.total, 3.15);
  assert.deepEqual(res.deals, ['B1G1 Latte']);

  const off = makeDb();
  const r2: any = await placeGateOrder(off.db, { slug: 'hum', phone: '012345679', items: [latte('Iced', 2)] }, withDeals({ orderFromGate: true, campaignDiscounts: false }));
  assert.equal(r2.discount, 0);
  assert.equal(off.orders[0].total, 3.5);
  assert.equal(off.orders[0].promoCode, null);
});
