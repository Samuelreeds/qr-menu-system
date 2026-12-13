// Table List (floor plan): each table's live status, worked out from the shop's orders, plus the
// open gate orders. Pure: takes `db`, so tests and the desktop endpoint use the same code.
//
// The web has every order (desktop sales are uploaded within seconds, customers' table-QR and gate
// orders are made here), so this is the one place the board is computed. The desktop POS asks
// for it over /api/desktop/sync/tables.
//
// Status of a table (first that applies):
//   FILLED    an order on it is still open: not paid yet, or paid but not completed
//   RESERVED  staff marked it reserved (an order placed after that uses up the reservation)
//   SOON      "available soon": its last order was paid in the last 30 minutes
//   AVAILABLE nothing of the above
// Orders older than the table's clearedAt ("Clear table") or than 12 hours are ignored.

type Db = any;

export const TABLE_WINDOW_MS = 12 * 60 * 60_000;
export const SOON_MS = 30 * 60_000;
export const GATE_WINDOW_MS = 24 * 60 * 60_000;
export const MAX_AREA_LENGTH = 30;
export const MAX_SEATS = 20;

export type TableStatus = 'AVAILABLE' | 'FILLED' | 'SOON' | 'RESERVED';
export type GateStatus = 'NEW' | 'PREPARING' | 'UNPAID' | 'PAID';

export type BoardItem = {
  name: string; quantity: number; price: number;
  /** quantity × saved price (the saved price already holds any add-ons charged). */
  lineTotal: number;
  notes: string | null;
  /** Kept for the receipt: size, mood and add-ons only. */
  customization: { size?: string; mood?: string; toppings?: { name: string; price: number; qty: number }[] } | null;
};
/** One order as the details popup, the payment screen and the bill need it. */
export type BoardOrder = {
  id: string; orderNumber: string | null; source: string | null; orderType: string; tableNumber: string | null;
  createdAt: string; status: string; isPaid: boolean; paymentMethod: string;
  subtotal: number; discount: number; tax: number; total: number; currency: string;
  items: BoardItem[];
};
export type BoardTable = {
  id: string; label: string; area: string; seats: number; isActive: boolean;
  status: TableStatus;
  reservedNote: string | null;
  openOrders: number; openTotal: number;
  /** FILLED: when the oldest open order was placed. SOON: when the table counts as free. */
  since: string | null;
  /** The table's current orders (open ones and those paid in the last 30 min), oldest first. */
  orders?: BoardOrder[];
  /** Sum of the current orders not paid yet. */
  toPay?: number;
};
export type BoardGateOrder = {
  id: string; orderNumber: string | null; phone: string | null; total: number;
  status: GateStatus; createdAt: string; items: { name: string; quantity: number }[];
  /** Full order for the details popup (absent from older servers). */
  order?: BoardOrder;
};
export type TableBoard = {
  areas: { name: string; tables: BoardTable[] }[];
  gate: BoardGateOrder[];
  gateEnabled: boolean;
  updatedAt: string;
};

type TableRow = { id: string; label: string; area?: string | null; seats?: number | null; isActive: boolean; reservedAt?: Date | string | null; reservedNote?: string | null; clearedAt?: Date | string | null };
type OrderRow = { id: string; tableNumber?: string | null; total: number; status: string; isPaid: boolean; createdAt: Date | string; updatedAt?: Date | string | null };
type ItemRow = { name: string; quantity: number; price?: number | null; notes?: string | null; customization?: unknown };
/** An order with what the details need (items, money, payment method). */
type DetailRow = {
  id: string; orderNumber?: string | null; source?: string | null; orderType?: string | null; tableNumber?: string | null;
  createdAt: Date | string; status: string; isPaid: boolean; paymentMethod?: string | null;
  subtotal?: number | null; discount?: number | null; tax?: number | null; total: number; currency?: string | null;
  items?: ItemRow[];
};
type GateRow = DetailRow & { customerPhone?: string | null };

const ms = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : NaN);
const iso = (t: number) => new Date(t).toISOString();
const key = (label: string | null | undefined) => String(label ?? '').trim().toUpperCase();
const money = (n: number) => Math.round(n * 100) / 100;

/** Trimmed area name, or "Indoor". */
export function cleanArea(raw: unknown): string {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_AREA_LENGTH);
  return s || 'Indoor';
}
/** Seats 1..20 (default 4). */
export function cleanSeats(raw: unknown): number {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_SEATS) : 4;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/** Size, mood and add-ons from an item's customization JSON; anything else is dropped. */
function cleanCustomization(raw: unknown): BoardItem['customization'] {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const out: NonNullable<BoardItem['customization']> = {};
  const size = text(c.size, 40); if (size) out.size = size;
  const mood = text(c.mood, 40); if (mood) out.mood = mood;
  if (Array.isArray(c.toppings)) {
    const toppings = c.toppings.slice(0, 20).flatMap((t) => {
      if (!t || typeof t !== 'object') return [];
      const r = t as Record<string, unknown>;
      const name = text(r.name, 60);
      return name ? [{ name, price: money(num(r.price)), qty: Math.max(1, Math.round(num(r.qty)) || 1) }] : [];
    });
    if (toppings.length) out.toppings = toppings;
  }
  return Object.keys(out).length ? out : null;
}

export function toBoardOrder(o: DetailRow): BoardOrder {
  const items = (o.items || []).map((i): BoardItem => {
    const customization = cleanCustomization(i.customization);
    const quantity = Math.max(1, Math.round(num(i.quantity)) || 1);
    const price = money(num(i.price));
    return { name: String(i.name || 'Item'), quantity, price, lineTotal: money(price * quantity), notes: text(i.notes, 200) || null, customization };
  });
  return {
    id: o.id, orderNumber: o.orderNumber || null, source: o.source || null, orderType: o.orderType || 'TABLE', tableNumber: o.tableNumber || null,
    createdAt: iso(ms(o.createdAt)), status: o.status, isPaid: !!o.isPaid, paymentMethod: o.paymentMethod || 'CASH',
    subtotal: money(num(o.subtotal)), discount: money(num(o.discount)), tax: money(num(o.tax)), total: money(num(o.total)), currency: o.currency || 'USD',
    items,
  };
}

const areaRank = (name: string) => (/^indoor$/i.test(name) ? 0 : /^outdoor$/i.test(name) ? 1 : 2);
const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });

export function tableStatus(t: TableRow, orders: OrderRow[], now: number): { status: TableStatus; openOrders: number; openTotal: number; since: string | null; reservationUsed: boolean; current: OrderRow[] } {
  const from = Math.max(now - TABLE_WINDOW_MS, ms(t.clearedAt) || 0);
  const mine = orders.filter((o) => key(o.tableNumber) === key(t.label) && o.status !== 'CANCELLED' && ms(o.createdAt) >= from);
  const isOpen = (o: OrderRow) => !(o.isPaid && o.status === 'COMPLETED');
  const open = mine.filter(isOpen);
  // What the details popup lists: the open orders plus those finished in the last 30 minutes.
  const current = mine.filter((o) => isOpen(o) || now - (ms(o.updatedAt) || ms(o.createdAt)) < SOON_MS);
  const reservedAt = ms(t.reservedAt);
  const reservationUsed = Number.isFinite(reservedAt) && mine.some((o) => ms(o.createdAt) >= reservedAt);
  if (open.length) {
    const first = Math.min(...open.map((o) => ms(o.createdAt)));
    return { status: 'FILLED', openOrders: open.length, openTotal: money(open.reduce((s, o) => s + (o.total || 0), 0)), since: iso(first), reservationUsed, current };
  }
  if (Number.isFinite(reservedAt) && !reservationUsed) return { status: 'RESERVED', openOrders: 0, openTotal: 0, since: null, reservationUsed: false, current: [] };
  const lastPaid = Math.max(-Infinity, ...mine.map((o) => ms(o.updatedAt) || ms(o.createdAt)));
  if (Number.isFinite(lastPaid) && now - lastPaid < SOON_MS) return { status: 'SOON', openOrders: 0, openTotal: 0, since: iso(lastPaid + SOON_MS), reservationUsed, current };
  return { status: 'AVAILABLE', openOrders: 0, openTotal: 0, since: null, reservationUsed, current: [] };
}

export function gateStatus(o: { status: string; isPaid: boolean }): GateStatus {
  if (o.isPaid) return 'PAID';
  if (o.status === 'COMPLETED') return 'UNPAID';
  if (o.status === 'PREPARING') return 'PREPARING';
  return 'NEW';
}

/** Builds the board from rows. `usedReservations`: tables whose reservation an order has used up.
 *  `detailIds`: the table orders the details popup shows; pass their full rows as `details`
 *  (an order without one is listed with no items). */
export function computeTableBoard(input: { tables: TableRow[]; orders: OrderRow[]; gateOrders: GateRow[]; gateEnabled: boolean; now?: Date; details?: DetailRow[] }): TableBoard & { usedReservations: string[]; detailIds: string[] } {
  const now = (input.now || new Date()).getTime();
  const used: string[] = [];
  const detailIds: string[] = [];
  const details = new Map((input.details || []).map((d) => [d.id, d]));
  const areas = new Map<string, BoardTable[]>();
  for (const t of input.tables) {
    const s = tableStatus(t, input.orders, now);
    if (s.reservationUsed && t.reservedAt) used.push(t.id);
    const area = cleanArea(t.area);
    const list = areas.get(area) || [];
    const orders = s.current
      .sort((a, b) => ms(a.createdAt) - ms(b.createdAt))
      .map((o) => { detailIds.push(o.id); return toBoardOrder(details.get(o.id) || { ...o, tableNumber: o.tableNumber ?? t.label }); });
    list.push({
      id: t.id, label: t.label, area, seats: cleanSeats(t.seats), isActive: !!t.isActive,
      status: s.status, reservedNote: s.status === 'RESERVED' ? t.reservedNote || null : null,
      openOrders: s.openOrders, openTotal: s.openTotal, since: s.since,
      orders, toPay: money(orders.filter((o) => !o.isPaid).reduce((sum, o) => sum + o.total, 0)),
    });
    areas.set(area, list);
  }
  const gate = input.gateOrders
    .filter((o) => o.status !== 'CANCELLED' && !(o.isPaid && o.status === 'COMPLETED') && now - ms(o.createdAt) < GATE_WINDOW_MS)
    .sort((a, b) => ms(a.createdAt) - ms(b.createdAt))
    .map((o) => ({
      id: o.id, orderNumber: o.orderNumber || null, phone: o.customerPhone || null, total: money(o.total || 0),
      status: gateStatus(o), createdAt: iso(ms(o.createdAt)),
      items: (o.items || []).map((i) => ({ name: i.name, quantity: i.quantity })),
      order: toBoardOrder(o),
    }));
  return {
    areas: [...areas.entries()]
      .sort(([a], [b]) => areaRank(a) - areaRank(b) || a.localeCompare(b))
      .map(([name, tables]) => ({ name, tables: tables.sort(byLabel) })),
    gate,
    gateEnabled: input.gateEnabled,
    updatedAt: iso(now),
    usedReservations: used,
    detailIds,
  };
}

const DETAIL_SELECT = {
  id: true, orderNumber: true, source: true, orderType: true, tableNumber: true, createdAt: true, status: true, isPaid: true,
  paymentMethod: true, subtotal: true, discount: true, tax: true, total: true, currency: true,
  items: { select: { name: true, quantity: true, price: true, notes: true, customization: true }, orderBy: { createdAt: 'asc' as const } },
};

/** Reads one shop's tables and recent orders and builds its board. Used-up reservations are cleared. */
export async function loadTableBoard(db: Db, shopId: string, now = new Date()): Promise<TableBoard> {
  const since = new Date(now.getTime() - GATE_WINDOW_MS);
  const [tables, orders, gateOrders, settings] = await Promise.all([
    db.table.findMany({ where: { shopId }, select: { id: true, label: true, area: true, seats: true, isActive: true, reservedAt: true, reservedNote: true, clearedAt: true } }),
    db.order.findMany({
      where: { shopId, createdAt: { gte: new Date(now.getTime() - TABLE_WINDOW_MS) }, tableNumber: { not: null } },
      select: { id: true, tableNumber: true, total: true, status: true, isPaid: true, createdAt: true, updatedAt: true },
      orderBy: { createdAt: 'asc' }, take: 3000,
    }),
    db.order.findMany({
      where: { shopId, source: 'GATE', createdAt: { gte: since }, status: { not: 'CANCELLED' } },
      select: { ...DETAIL_SELECT, customerPhone: true },
      orderBy: { createdAt: 'asc' }, take: 200,
    }),
    db.shopSettings.findUnique({ where: { shopId }, select: { gateOrderEnabled: true } }),
  ]);
  const input = { tables, orders, gateOrders, gateEnabled: !!settings?.gateOrderEnabled, now };
  // Items and money only for the orders the details show (not every order of the last 12 hours).
  const ids = computeTableBoard(input).detailIds.slice(0, 500);
  const details = ids.length ? await db.order.findMany({ where: { shopId, id: { in: ids } }, select: DETAIL_SELECT }) : [];
  const { usedReservations, detailIds: _ids, ...board } = computeTableBoard({ ...input, details });
  void _ids;
  if (usedReservations.length) {
    try { await db.table.updateMany({ where: { shopId, id: { in: usedReservations } }, data: { reservedAt: null, reservedNote: null } }); } catch { /* shown correctly anyway */ }
  }
  return board;
}

export type TableAction = { tableId: string; action: 'reserve' | 'unreserve' | 'clear'; note?: string };

/** Reserve / unreserve / clear one table of the shop. Returns false if it is not that shop's table. */
export async function applyTableAction(db: Db, shopId: string, input: TableAction, now = new Date()): Promise<{ ok: boolean; error?: string }> {
  const id = typeof input?.tableId === 'string' ? input.tableId.trim().slice(0, 64) : '';
  if (!id) return { ok: false, error: 'Table not found.' };
  let data: Record<string, Date | string | null>;
  if (input.action === 'reserve') data = { reservedAt: now, reservedNote: String(input.note ?? '').trim().slice(0, 60) || null };
  else if (input.action === 'unreserve') data = { reservedAt: null, reservedNote: null };
  else if (input.action === 'clear') data = { clearedAt: now, reservedAt: null, reservedNote: null };
  else return { ok: false, error: 'Unknown action.' };
  const r = await db.table.updateMany({ where: { id, shopId }, data });
  return r.count ? { ok: true } : { ok: false, error: 'Table not found.' };
}
