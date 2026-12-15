// src/lib/promotions.ts
// Campaign deals ("promotions"), applied automatically when a cart qualifies. ONE file shared by
// every place that prices an order, so the customer pays the same everywhere:
//   - customer QR menu orders (src/lib/gate-orders.ts) and the cart preview,
//   - the web POS (createPosOrder) and its bill preview,
//   - the desktop POS (electron/order-service.ts; the standalone app has an identical copy).
//
// Deal types
//   BUY_X_GET_Y     buy X, get Y free: for every X+Y qualifying items, the cheapest Y are free
//   BUY_N_DISCOUNT  buy at least N qualifying items: each gets PERCENT off or FIXED $ off
//   SPEND_DISCOUNT  qualifying items worth at least minSpend: PERCENT off them, or FIXED $ off
//                   (minSpend 0 + scope ALL = "10% off everything")
// Qualifying items: scope ALL, CATEGORY (targetIds = category ids) or PRODUCTS (product ids).
//
// "Best deal only": an item gets at most ONE deal, and a deal is only used where it beats the
// item's normal price (which may already include a product/category % discount). Item deals are
// chosen greedily, biggest saving first; a spend deal then covers the items left over.
//
// The result is a dollar discount for the whole order. Item prices stay as they are, so saved
// orders keep the shape every other part of Scandine expects (subtotal = sum of items).

export type PromotionType = 'BUY_X_GET_Y' | 'BUY_N_DISCOUNT' | 'SPEND_DISCOUNT';
export type PromotionScope = 'ALL' | 'CATEGORY' | 'PRODUCTS';
export type DiscountKind = 'PERCENT' | 'FIXED';

export const PROMOTION_TYPES: PromotionType[] = ['BUY_X_GET_Y', 'BUY_N_DISCOUNT', 'SPEND_DISCOUNT'];
/** Shops are in Cambodia: dates, weekdays and hours of a deal are shop time (UTC+7). */
export const SHOP_UTC_OFFSET_MIN = 7 * 60;
/** Longest deal label stored on an order (Order.promoCode; the desktop upload accepts 40). */
export const PROMO_LABEL_MAX = 40;

export type PromotionRule = {
  id: string; name: string; type: PromotionType; active: boolean;
  scope: PromotionScope; targetIds: string[];
  buyQty: number; getQty: number; minQty: number;
  discountType: DiscountKind; discountValue: number; minSpend: number;
  startsAt: Date | null; endsAt: Date | null;
  days: number[]; // 0 = Sunday ... 6 = Saturday; empty = every day
  startTime: string | null; endTime: string | null; // "HH:MM" shop time; both null = all day
};

export type CartLine = {
  key: string;
  productId: string;
  categoryId: string | null;
  /** what one item costs without any deal (after a product/category % discount, if the place applies one) */
  unitPrice: number;
  /** one item's price before that product/category discount (defaults to unitPrice) */
  fullPrice?: number;
  qty: number;
};

export type AppliedPromotion = { id: string; name: string; amount: number };
export type PromotionResult = { discount: number; applied: AppliedPromotion[]; label: string | null };

const cents = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const int = (v: unknown, d: number) => { const n = Math.floor(num(v, d)); return n >= 1 ? n : d; };
const list = (v: unknown): unknown[] => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string' && v.trim()) { try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; } }
  return [];
};
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const date = (v: unknown) => { if (!v) return null; const d = new Date(v as any); return Number.isNaN(d.getTime()) ? null : d; };

/** A stored promotion row (database, JSON, desktop SQLite) as a rule; null if it is unusable. */
export function toPromotionRule(row: any): PromotionRule | null {
  if (!row || typeof row !== 'object' || typeof row.id !== 'string') return null;
  const type = String(row.type || '') as PromotionType;
  if (!PROMOTION_TYPES.includes(type)) return null;
  const scope = (['ALL', 'CATEGORY', 'PRODUCTS'].includes(row.scope) ? row.scope : 'ALL') as PromotionScope;
  return {
    id: row.id, name: String(row.name || 'Deal').slice(0, 80), type, active: row.active !== false,
    scope, targetIds: list(row.targetIds).filter((x): x is string => typeof x === 'string'),
    buyQty: int(row.buyQty, 1), getQty: int(row.getQty, 1), minQty: int(row.minQty, 2),
    discountType: row.discountType === 'FIXED' ? 'FIXED' : 'PERCENT',
    discountValue: Math.max(0, num(row.discountValue)), minSpend: Math.max(0, num(row.minSpend)),
    startsAt: date(row.startsAt), endsAt: date(row.endsAt),
    days: list(row.days).map((d) => num(d, -1)).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
    startTime: TIME_RE.test(String(row.startTime || '')) ? String(row.startTime) : null,
    endTime: TIME_RE.test(String(row.endTime || '')) ? String(row.endTime) : null,
  };
}

/** Shop-time parts of an instant. */
export function shopClock(now: Date) {
  const t = new Date(now.getTime() + SHOP_UTC_OFFSET_MIN * 60_000);
  return { weekday: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Is the deal running at `now` (switched on, within its dates, weekdays and hours)? */
export function isPromotionLive(p: PromotionRule, now: Date): boolean {
  if (!p.active) return false;
  if (p.startsAt && now < p.startsAt) return false;
  if (p.endsAt && now > p.endsAt) return false;
  const { weekday, minutes } = shopClock(now);
  if (p.days.length && !p.days.includes(weekday)) return false;
  if (p.startTime && p.endTime) {
    const a = minutesOf(p.startTime), b = minutesOf(p.endTime);
    const inside = a <= b ? minutes >= a && minutes < b : minutes >= a || minutes < b; // b < a: past midnight
    if (!inside) return false;
  }
  return true;
}

/** Does the deal make sense (used by the admin form and as a guard when pricing)? Returns an error or null. */
export function promotionProblem(p: PromotionRule): string | null {
  if (!p.name.trim()) return 'Give the deal a name.';
  if (p.scope !== 'ALL' && p.targetIds.length === 0) return p.scope === 'CATEGORY' ? 'Choose at least one category.' : 'Choose at least one product.';
  if (p.startsAt && p.endsAt && p.endsAt < p.startsAt) return 'The end date is before the start date.';
  if ((p.startTime === null) !== (p.endTime === null)) return 'Set both the start and end time, or neither.';
  if (p.startTime && p.startTime === p.endTime) return 'The start and end time are the same.';
  if (p.type === 'BUY_X_GET_Y') return p.buyQty > 50 || p.getQty > 50 ? 'Buy and free quantities can be at most 50.' : null;
  if (p.discountValue <= 0) return 'Enter the discount.';
  if (p.discountType === 'PERCENT' && p.discountValue > 100) return 'A percent discount can be at most 100%.';
  if (p.type === 'BUY_N_DISCOUNT' && (p.minQty < 2 || p.minQty > 50)) return 'The number of items to buy must be from 2 to 50.';
  if (p.type === 'SPEND_DISCOUNT' && p.minSpend > 100_000) return 'The minimum spend is too large.';
  return null;
}

type Unit = { line: number; productId: string; categoryId: string | null; base: number; full: number; used: boolean };
const MAX_UNITS = 5000; // a cart larger than this gets no deals (never happens in a shop)

const matches = (p: PromotionRule, u: Unit) =>
  p.scope === 'ALL' || (p.scope === 'PRODUCTS' ? p.targetIds.includes(u.productId) : !!u.categoryId && p.targetIds.includes(u.categoryId));

/** Saving of an item deal on the units still free, and the units it takes. */
function itemDeal(p: PromotionRule, units: Unit[]): { saving: number; take: Unit[] } {
  const q = units.filter((u) => !u.used && matches(p, u));
  let saving = 0;
  const take: Unit[] = [];
  if (p.type === 'BUY_X_GET_Y') {
    const size = p.buyQty + p.getQty;
    const sorted = [...q].sort((a, b) => b.full - a.full || a.line - b.line);
    for (let i = 0; i + size <= sorted.length; i += size) {
      const group = sorted.slice(i, i + size);
      const pay = group.slice(0, p.buyQty).reduce((s, u) => s + u.full, 0);
      const normal = group.reduce((s, u) => s + u.base, 0);
      if (normal - pay > 0.0001) { saving += normal - pay; take.push(...group); }
    }
  } else if (p.type === 'BUY_N_DISCOUNT') {
    if (q.length < p.minQty) return { saving: 0, take };
    for (const u of q) {
      const deal = p.discountType === 'PERCENT' ? u.full * (1 - Math.min(100, p.discountValue) / 100) : Math.max(0, u.full - p.discountValue);
      if (u.base - deal > 0.0001) { saving += u.base - deal; take.push(u); }
    }
  }
  return { saving, take };
}

/** Spend deal on the units no item deal took. */
function spendDeal(p: PromotionRule, units: Unit[]): number {
  const scoped = units.filter((u) => matches(p, u));
  const spent = scoped.reduce((s, u) => s + u.base, 0);
  if (spent + 0.0001 < p.minSpend) return 0;
  const free = scoped.filter((u) => !u.used);
  if (p.discountType === 'FIXED') return Math.min(p.discountValue, free.reduce((s, u) => s + u.base, 0));
  const pct = Math.min(100, p.discountValue) / 100;
  return free.reduce((s, u) => s + Math.max(0, u.base - u.full * (1 - pct)), 0);
}

/** The deals a cart gets at `now`. Rules may be raw rows or parsed rules; unusable ones are ignored. */
export function applyPromotions(lines: CartLine[], rules: (PromotionRule | any)[], now: Date = new Date()): PromotionResult {
  const none: PromotionResult = { discount: 0, applied: [], label: null };
  const live = (Array.isArray(rules) ? rules : []).map(toPromotionRule)
    .filter((r): r is PromotionRule => !!r && !promotionProblem(r) && isPromotionLive(r, now));
  if (!live.length || !Array.isArray(lines) || !lines.length) return none;

  const units: Unit[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const qty = Math.floor(num(l.qty));
    const base = Math.max(0, num(l.unitPrice));
    const full = Math.max(base, num(l.fullPrice, base));
    if (qty < 1) continue;
    if (units.length + qty > MAX_UNITS) return none;
    for (let k = 0; k < qty; k++) units.push({ line: i, productId: l.productId, categoryId: l.categoryId ?? null, base, full, used: false });
  }
  const subtotal = units.reduce((s, u) => s + u.base, 0);
  const applied: AppliedPromotion[] = [];

  // item deals, biggest saving first; each item is used by one deal at most
  let pool = live.filter((p) => p.type !== 'SPEND_DISCOUNT');
  while (pool.length) {
    let best: { p: PromotionRule; saving: number; take: Unit[] } | null = null;
    for (const p of pool) {
      const r = itemDeal(p, units);
      if (r.saving > 0.0001 && (!best || r.saving > best.saving + 0.0001)) best = { p, ...r };
    }
    if (!best) break;
    for (const u of best.take) u.used = true;
    applied.push({ id: best.p.id, name: best.p.name, amount: cents(best.saving) });
    pool = pool.filter((p) => p !== best!.p);
  }

  // one spend deal (the best) on what is left
  let spendBest: { p: PromotionRule; saving: number } | null = null;
  for (const p of live.filter((x) => x.type === 'SPEND_DISCOUNT')) {
    const s = spendDeal(p, units);
    if (s > 0.0001 && (!spendBest || s > spendBest.saving + 0.0001)) spendBest = { p, saving: s };
  }
  if (spendBest) applied.push({ id: spendBest.p.id, name: spendBest.p.name, amount: cents(spendBest.saving) });

  const withAmount = applied.filter((a) => a.amount > 0);
  const discount = cents(Math.min(subtotal, withAmount.reduce((s, a) => s + a.amount, 0)));
  if (discount <= 0) return none;
  return { discount, applied: withAmount, label: promotionLabel(withAmount) };
}

/** "Buy 1 Get 1 Latte" / "B1G1 Latte +1" — fits Order.promoCode. */
export function promotionLabel(applied: { name: string }[]): string | null {
  if (!applied.length) return null;
  const first = applied[0].name.trim() || 'Deal';
  const more = applied.length > 1 ? ` +${applied.length - 1}` : '';
  const room = PROMO_LABEL_MAX - more.length;
  return (first.length > room ? first.slice(0, room - 1) + '…' : first) + more;
}

/** One-line description for menus and the admin list, e.g. "Buy 2, get 1 free". */
export function describePromotion(p: PromotionRule): string {
  const off = p.discountType === 'PERCENT' ? `${p.discountValue}% off` : `$${p.discountValue.toFixed(2)} off`;
  if (p.type === 'BUY_X_GET_Y') return `Buy ${p.buyQty}, get ${p.getQty} free`;
  if (p.type === 'BUY_N_DISCOUNT') return `Buy ${p.minQty} or more: ${off}${p.discountType === 'FIXED' ? ' each' : ''}`;
  return p.minSpend > 0 ? `Spend $${p.minSpend.toFixed(2)}: ${off}` : off;
}
