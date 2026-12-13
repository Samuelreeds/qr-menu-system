// One bill for a table's orders, shaped like an order so the shop's usual receipt can print it.
import type { BoardOrder } from '@/lib/table-board';

const money = (n: number) => Math.round(n * 100) / 100;

export function billOrder(orders: BoardOrder[]) {
  if (orders.length === 1) return orders[0];
  const first = orders[0];
  const sum = (f: (o: BoardOrder) => number) => money(orders.reduce((s, o) => s + f(o), 0));
  return {
    ...first,
    orderNumber: orders.map((o) => o.orderNumber).filter(Boolean).join(', ') || null,
    createdAt: new Date().toISOString(),
    items: orders.flatMap((o) => o.items),
    subtotal: sum((o) => o.subtotal), discount: sum((o) => o.discount), tax: sum((o) => o.tax), total: sum((o) => o.total),
    isPaid: orders.every((o) => o.isPaid),
  };
}
