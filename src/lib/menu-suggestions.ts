// "Goes well with": items suggested to a customer right after they add something to their QR order.
//  1. Frequently bought together: items that were in the same orders as the one just added
//     (this shop's last 90 days; worked out on the server, see menu-suggestions-server.ts).
//  2. Fallback for shops without much history: food added -> popular drinks (else any drinks);
//     a drink added -> popular food; then the shop's popular items.
// Never suggests the item just added, items already in the order, or sold-out items.
// Pure functions: used by the server (pairings) and the customer's phone (suggestions).

export const SUGGEST_MAX = 6;
export const PAIR_WINDOW_DAYS = 90;
/** an item pair must have been ordered together at least this often to count */
export const PAIR_MIN_COUNT = 2;
const PER_PRODUCT = 8;
/** orders with more different items than this (parties, staff meals) say little about pairing */
const MAX_ITEMS_PER_ORDER = 25;

export type PairRow = { orderId: string; productId: string };
/** productId -> other productIds, most often ordered together first */
export type Pairings = Record<string, string[]>;

export function buildPairings(rows: PairRow[], opts: { minCount?: number; perProduct?: number; keep?: Set<string> } = {}): Pairings {
  const minCount = opts.minCount ?? PAIR_MIN_COUNT;
  const perProduct = opts.perProduct ?? PER_PRODUCT;
  const byOrder = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r?.orderId || !r?.productId) continue;
    if (opts.keep && !opts.keep.has(r.productId)) continue;
    let s = byOrder.get(r.orderId);
    if (!s) byOrder.set(r.orderId, (s = new Set()));
    s.add(r.productId);
  }
  const counts = new Map<string, Map<string, number>>();
  const bump = (a: string, b: string) => {
    let m = counts.get(a);
    if (!m) counts.set(a, (m = new Map()));
    m.set(b, (m.get(b) || 0) + 1);
  };
  for (const ids of byOrder.values()) {
    if (ids.size < 2 || ids.size > MAX_ITEMS_PER_ORDER) continue;
    const list = [...ids];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { bump(list[i], list[j]); bump(list[j], list[i]); }
  }
  const out: Pairings = {};
  for (const [id, m] of counts) {
    const top = [...m.entries()]
      .filter(([, n]) => n >= minCount)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, perProduct)
      .map(([other]) => other);
    if (top.length) out[id] = top;
  }
  return out;
}

export type SuggestProduct = { id: string; categoryId?: string | null; isPopular?: boolean; isSoldOut?: boolean };

/** Product ids to suggest after `addedId` was added (menu order kept within each group). */
export function suggestFor(addedId: string, opts: {
  products: SuggestProduct[];
  drinkCategoryIds: Set<string>;
  pairings?: Pairings | null;
  /** already in the order */
  exclude?: Iterable<string>;
  max?: number;
}): string[] {
  const max = opts.max ?? SUGGEST_MAX;
  const byId = new Map(opts.products.map((p) => [p.id, p]));
  const added = byId.get(addedId);
  const skip = new Set<string>([addedId, ...(opts.exclude || [])]);
  const out: string[] = [];
  const take = (id: string) => {
    if (out.length >= max || skip.has(id)) return;
    const p = byId.get(id);
    if (!p || p.isSoldOut) return;
    skip.add(id);
    out.push(id);
  };
  for (const id of opts.pairings?.[addedId] || []) take(id);
  if (out.length >= max || !added) return out;

  const isDrink = (p: SuggestProduct) => !!p.categoryId && opts.drinkCategoryIds.has(p.categoryId);
  const addedIsDrink = isDrink(added);
  const complement = opts.products.filter((p) => isDrink(p) !== addedIsDrink);
  for (const p of complement) if (p.isPopular) take(p.id);
  for (const p of opts.products) if (p.isPopular) take(p.id);
  // food without a drink: any drink is a sensible suggestion
  if (!addedIsDrink && opts.drinkCategoryIds.size) for (const p of complement) take(p.id);
  return out;
}
