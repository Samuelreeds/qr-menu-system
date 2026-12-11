'use client';
// The customer's order on the gate page, kept in the phone's browser (localStorage) so a refresh
// or a quick look at another app does not lose it. Prices here are for display only: the server
// works out the real prices when the order is sent.
import { useCallback, useEffect, useMemo, useState } from 'react';

export type GateCartItem = {
  key: string;          // productId + size, so the same drink in two sizes is two lines
  productId: string;
  variant: string | null;
  name: string;
  unitPrice: number;
  qty: number;
};

export type LastGateOrder = { id: string; token: string; orderNumber: string; at: number };

const cartKey = (slug: string) => `scandine:gate-cart:${slug}`;
const lastOrderKey = (slug: string) => `scandine:gate-last-order:${slug}`;
export const phoneKey = 'scandine:gate-phone';
const LAST_ORDER_TTL_MS = 6 * 60 * 60 * 1000;

const read = <T,>(key: string, fallback: T): T => {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
};
const write = (key: string, value: unknown) => {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: keep in memory only */ }
};

export function useGateCart(slug: string) {
  const [items, setItems] = useState<GateCartItem[]>([]);
  const [lastOrder, setLastOrderState] = useState<LastGateOrder | null>(null);

  useEffect(() => {
    const saved = read<GateCartItem[]>(cartKey(slug), []);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the saved cart once after mount (localStorage is browser-only)
    setItems(Array.isArray(saved) ? saved.filter((i) => i && i.productId && i.qty > 0) : []);
    const last = read<LastGateOrder | null>(lastOrderKey(slug), null);
    setLastOrderState(last && Date.now() - last.at < LAST_ORDER_TTL_MS ? last : null);
  }, [slug]);

  const save = useCallback((next: GateCartItem[]) => { setItems(next); write(cartKey(slug), next.length ? next : null); }, [slug]);

  const add = useCallback((item: Omit<GateCartItem, 'key'>) => {
    const key = `${item.productId}|${item.variant ?? ''}`;
    setItems((prev) => {
      const found = prev.find((i) => i.key === key);
      const next = found
        ? prev.map((i) => (i.key === key ? { ...i, qty: Math.min(20, i.qty + item.qty), unitPrice: item.unitPrice } : i))
        : [...prev, { ...item, key }];
      write(cartKey(slug), next);
      return next;
    });
  }, [slug]);

  const setQty = useCallback((key: string, qty: number) => {
    setItems((prev) => {
      const next = qty <= 0 ? prev.filter((i) => i.key !== key) : prev.map((i) => (i.key === key ? { ...i, qty: Math.min(20, qty) } : i));
      write(cartKey(slug), next.length ? next : null);
      return next;
    });
  }, [slug]);

  const clear = useCallback(() => save([]), [save]);

  const setLastOrder = useCallback((o: LastGateOrder | null) => { setLastOrderState(o); write(lastOrderKey(slug), o); }, [slug]);

  const totals = useMemo(() => ({
    count: items.reduce((s, i) => s + i.qty, 0),
    total: Math.round(items.reduce((s, i) => s + i.unitPrice * i.qty, 0) * 100) / 100,
  }), [items]);

  return { items, add, setQty, clear, totals, lastOrder, setLastOrder };
}

export type GateCart = ReturnType<typeof useGateCart>;
