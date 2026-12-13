// Table List: table colours from orders, reservations, "Clear table", the gate section, area order,
// and reserve/clear only touching the caller's own shop. Pure functions + a fake db (no database).
// Run: npm run test:tables
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTableBoard, tableStatus, gateStatus, applyTableAction, loadTableBoard, cleanArea, cleanSeats, SOON_MS,
} from '../../src/lib/table-board.ts';

const NOW = new Date('2026-12-13T12:00:00Z');
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
const T = (label: string, extra: any = {}) => ({ id: `id-${label}`, label, area: 'Indoor', seats: 4, isActive: true, ...extra });
const O = (table: string, extra: any = {}) => ({ id: `o-${Math.random()}`, tableNumber: table, total: 5, status: 'PENDING', isPaid: false, createdAt: ago(20), updatedAt: ago(20), ...extra });

test('no orders: available', () => {
  assert.equal(tableStatus(T('T-01'), [], NOW.getTime()).status, 'AVAILABLE');
});

test('an open order fills the table: unpaid, or paid but not completed', () => {
  const now = NOW.getTime();
  assert.equal(tableStatus(T('T-01'), [O('T-01')], now).status, 'FILLED');
  assert.equal(tableStatus(T('T-01'), [O('T-01', { status: 'COMPLETED', isPaid: false })], now).status, 'FILLED', 'served, waiting to pay');
  assert.equal(tableStatus(T('T-01'), [O('T-01', { status: 'PREPARING', isPaid: true })], now).status, 'FILLED', 'paid first, still preparing');
  const s = tableStatus(T('T-01'), [O('T-01', { total: 2.5, createdAt: ago(40) }), O('T-01', { total: 1.25 })], now);
  assert.equal(s.openOrders, 2);
  assert.equal(s.openTotal, 3.75);
  assert.equal(s.since, ago(40).toISOString(), 'since the oldest open order');
});

test('table labels match without case/space differences; cancelled and other tables ignored', () => {
  const now = NOW.getTime();
  assert.equal(tableStatus(T('T-01'), [O(' t-01 ')], now).status, 'FILLED');
  assert.equal(tableStatus(T('T-01'), [O('T-01', { status: 'CANCELLED' })], now).status, 'AVAILABLE');
  assert.equal(tableStatus(T('T-01'), [O('T-02')], now).status, 'AVAILABLE');
});

test('paid in the last 30 minutes: available soon, then available', () => {
  const paid = (min: number) => O('T-01', { status: 'COMPLETED', isPaid: true, createdAt: ago(min + 15), updatedAt: ago(min) });
  const s = tableStatus(T('T-01'), [paid(10)], NOW.getTime());
  assert.equal(s.status, 'SOON');
  assert.equal(s.since, new Date(ago(10).getTime() + SOON_MS).toISOString(), 'free 30 minutes after payment');
  assert.equal(tableStatus(T('T-01'), [paid(31)], NOW.getTime()).status, 'AVAILABLE');
});

test('orders older than 12 hours or before "Clear table" are ignored', () => {
  const now = NOW.getTime();
  assert.equal(tableStatus(T('T-01'), [O('T-01', { createdAt: ago(13 * 60) })], now).status, 'AVAILABLE');
  const cleared = T('T-01', { clearedAt: ago(5) });
  assert.equal(tableStatus(cleared, [O('T-01', { createdAt: ago(20) })], now).status, 'AVAILABLE', 'cleared after the order');
  assert.equal(tableStatus(cleared, [O('T-01', { createdAt: ago(2) })], now).status, 'FILLED', 'a new order after clearing fills it again');
});

test('reserved until an order arrives; an order uses up the reservation', () => {
  const now = NOW.getTime();
  const r = T('T-05', { reservedAt: ago(30), reservedNote: 'Dara 7pm' });
  assert.equal(tableStatus(r, [], now).status, 'RESERVED');
  assert.equal(tableStatus(r, [O('T-05', { createdAt: ago(40), status: 'COMPLETED', isPaid: true, updatedAt: ago(35) })], now).status, 'RESERVED', 'older orders do not cancel it');
  const used = tableStatus(r, [O('T-05', { createdAt: ago(5) })], now);
  assert.equal(used.status, 'FILLED');
  assert.equal(used.reservationUsed, true);
  const b = computeTableBoard({ tables: [r], orders: [], gateOrders: [], gateEnabled: false, now: NOW });
  assert.equal(b.areas[0].tables[0].reservedNote, 'Dara 7pm');
});

test('board: areas Indoor, Outdoor, then A-Z; labels in natural order; seats and area cleaned', () => {
  const b = computeTableBoard({
    tables: [T('T-10'), T('T-2'), T('T-1'), T('P-1', { area: 'Patio' }), T('O-1', { area: 'outdoor' }), T('X', { area: '  ', seats: 99 })],
    orders: [], gateOrders: [], gateEnabled: true, now: NOW,
  });
  assert.deepEqual(b.areas.map((a) => a.name), ['Indoor', 'outdoor', 'Patio']);
  assert.deepEqual(b.areas[0].tables.map((t) => t.label), ['T-1', 'T-2', 'T-10', 'X']);
  assert.equal(b.areas[0].tables.find((t) => t.label === 'X')!.seats, 20);
  assert.equal(cleanArea(''), 'Indoor');
  assert.equal(cleanSeats('abc'), 4);
  assert.equal(cleanSeats(0), 4);
  assert.equal(cleanSeats(2.4), 2);
});

test('gate section: open gate orders oldest first, with their status; finished/cancelled/old ones left out', () => {
  const g = (n: string, extra: any) => ({ id: n, orderNumber: n, customerPhone: '012345678', total: 3, status: 'PENDING', isPaid: false, createdAt: ago(10), items: [{ name: 'Latte', quantity: 2 }], ...extra });
  const b = computeTableBoard({
    tables: [], orders: [], gateEnabled: true, now: NOW,
    gateOrders: [
      g('G-002', { createdAt: ago(5), status: 'PREPARING' }),
      g('G-001', { createdAt: ago(9) }),
      g('G-003', { status: 'COMPLETED', isPaid: false }),
      g('G-004', { isPaid: true }),
      g('G-005', { status: 'COMPLETED', isPaid: true }),
      g('G-006', { status: 'CANCELLED' }),
      g('G-000', { createdAt: ago(25 * 60) }),
    ],
  });
  assert.deepEqual(b.gate.map((o) => `${o.orderNumber}:${o.status}`), ['G-003:UNPAID', 'G-004:PAID', 'G-001:NEW', 'G-002:PREPARING']);
  assert.deepEqual(b.gate[0].items, [{ name: 'Latte', quantity: 2 }]);
  assert.equal(b.gateEnabled, true);
  assert.equal(gateStatus({ status: 'PENDING', isPaid: false }), 'NEW');
});

// ---------------------------------------------------------------- fake db for the loader / actions
function fakeDb(tables: any[], orders: any[] = [], gate: any[] = []) {
  const updates: any[] = [];
  return {
    updates,
    table: {
      findMany: async ({ where }: any) => tables.filter((t) => t.shopId === where.shopId),
      updateMany: async ({ where, data }: any) => {
        const hit = tables.filter((t) => t.shopId === where.shopId && (where.id?.in ? where.id.in.includes(t.id) : t.id === where.id));
        hit.forEach((t) => Object.assign(t, data));
        updates.push({ where, data, count: hit.length });
        return { count: hit.length };
      },
    },
    order: {
      findMany: async ({ where }: any) => (where.id?.in ? orders.filter((o) => where.id.in.includes(o.id)) : where.source === 'GATE' ? gate : orders).filter((o) => o.shopId === where.shopId),
    },
    shopSettings: { findUnique: async () => ({ gateOrderEnabled: true }) },
  };
}

test('reserve / unreserve / clear only change a table of the same shop', async () => {
  const tables = [{ ...T('T-01'), shopId: 'A' }, { ...T('T-09', { id: 'id-other' }), shopId: 'B' }];
  const db = fakeDb(tables);
  assert.deepEqual(await applyTableAction(db, 'A', { tableId: 'id-T-01', action: 'reserve', note: '  Sok  ' }, NOW), { ok: true });
  assert.equal(tables[0].reservedNote, 'Sok');
  assert.equal((tables[0] as any).reservedAt, NOW);
  assert.equal((await applyTableAction(db, 'A', { tableId: 'id-other', action: 'reserve' }, NOW)).ok, false, "another shop's table");
  assert.equal((tables[1] as any).reservedAt, undefined);
  await applyTableAction(db, 'A', { tableId: 'id-T-01', action: 'clear' }, NOW);
  assert.equal((tables[0] as any).clearedAt, NOW);
  assert.equal((tables[0] as any).reservedAt, null, 'clearing also ends a reservation');
  assert.equal((await applyTableAction(db, 'A', { tableId: 'id-T-01', action: 'drop' as any }, NOW)).ok, false);
  assert.equal((await applyTableAction(db, 'A', { tableId: '', action: 'clear' }, NOW)).ok, false);
});

test('details: open orders plus those paid in the last 30 min, with items, add-ons, payment and what is left to pay', () => {
  const orders = [
    O('T-01', { id: 'old', status: 'COMPLETED', isPaid: true, createdAt: ago(120), updatedAt: ago(90) }),
    O('T-01', { id: 'paid', status: 'COMPLETED', isPaid: true, paymentMethod: 'KHQR', total: 3, createdAt: ago(25), updatedAt: ago(10) }),
    O('T-01', { id: 'open', total: 7.5, createdAt: ago(5), updatedAt: ago(5) }),
    O('T-02', { id: 'other-table' }),
  ];
  const details = [
    { ...orders[2], orderNumber: 'TB-002', source: 'TABLE', subtotal: 8, discount: 0.5, tax: 0, currency: 'USD', paymentMethod: 'CASH',
      items: [
        { name: 'Latte', quantity: 2, price: 2.5, notes: ' less ice ', customization: { size: 'Large', sugar: '50%', toppings: [{ name: 'Pearl', price: 0.5, qty: 1 }, { bad: true }] } },
        { name: 'Cake', quantity: 1, price: 2, customization: null },
      ] },
  ];
  const b = computeTableBoard({ tables: [T('T-01'), T('T-02', { reservedAt: ago(60) })], orders, gateOrders: [], gateEnabled: false, now: NOW, details });
  const t1 = b.areas[0].tables.find((t) => t.label === 'T-01')!;
  assert.deepEqual(t1.orders!.map((o) => o.id), ['paid', 'open'], 'the order finished 90 min ago is not part of this sitting');
  assert.equal(t1.toPay, 7.5);
  const open = t1.orders![1];
  assert.equal(open.orderNumber, 'TB-002');
  assert.equal(open.discount, 0.5);
  assert.deepEqual(open.items[0], { name: 'Latte', quantity: 2, price: 2.5, lineTotal: 5, notes: 'less ice', customization: { size: 'Large', toppings: [{ name: 'Pearl', price: 0.5, qty: 1 }] } });
  assert.equal(open.items[1].customization, null);
  const paid = t1.orders![0];
  assert.equal(paid.isPaid, true);
  assert.equal(paid.paymentMethod, 'KHQR');
  assert.deepEqual(paid.items, [], 'no detail row: listed without items');
  assert.equal(paid.tableNumber, 'T-01');
  assert.deepEqual(b.detailIds.sort(), ['open', 'paid', 'other-table'].sort());
  // A reserved table with no orders lists nothing.
  const t2 = b.areas[0].tables.find((t) => t.label === 'T-02')!;
  assert.equal(t2.status, 'FILLED');
  const t3 = computeTableBoard({ tables: [T('T-03', { reservedAt: ago(1) })], orders: [], gateOrders: [], gateEnabled: false, now: NOW }).areas[0].tables[0];
  assert.deepEqual([t3.status, t3.orders, t3.toPay], ['RESERVED', [], 0]);
});

test('gate orders carry the full order for the details popup', () => {
  const g = { id: 'g1', orderNumber: 'G-001', customerPhone: '012', total: 4, subtotal: 4, status: 'PREPARING', isPaid: true, paymentMethod: 'KHQR', createdAt: ago(3), items: [{ name: 'Tea', quantity: 2, price: 2 }] };
  const b = computeTableBoard({ tables: [], orders: [], gateOrders: [g], gateEnabled: true, now: NOW });
  assert.equal(b.gate[0].order!.paymentMethod, 'KHQR');
  assert.equal(b.gate[0].order!.items[0].lineTotal, 4);
  assert.deepEqual(b.gate[0].items, [{ name: 'Tea', quantity: 2 }], 'old field kept for older desktop apps');
});

test('loader: builds the board and clears reservations used up by an order', async () => {
  const tables = [{ ...T('T-01', { reservedAt: ago(30), reservedNote: 'x' }), shopId: 'A' }, { ...T('T-02'), shopId: 'A' }];
  const db = fakeDb(tables, [{ ...O('T-01', { createdAt: ago(3) }), shopId: 'A' }], [{ id: 'g', orderNumber: 'G-001', total: 2, status: 'PENDING', isPaid: false, createdAt: ago(1), items: [], shopId: 'A' }]);
  const board = await loadTableBoard(db, 'A', NOW);
  assert.deepEqual(board.areas[0].tables.map((t) => `${t.label}:${t.status}`), ['T-01:FILLED', 'T-02:AVAILABLE']);
  assert.equal(board.gate.length, 1);
  assert.equal((board as any).usedReservations, undefined, 'internal list not sent');
  assert.equal(tables[0].reservedAt, null, 'used reservation cleared in the db');
  assert.equal(board.areas[0].tables[0].orders!.length, 1, 'details loaded for the open order');
  assert.equal(board.areas[0].tables[0].toPay, 5);
  assert.equal((board as any).detailIds, undefined, 'internal list not sent');
});
