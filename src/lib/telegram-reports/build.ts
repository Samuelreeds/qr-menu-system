// Collects one shop's business numbers for a period. Read-only: it never changes data.
//
// Money: order totals are stored in USD (the price list currency); `currency` only records
// what the customer paid with. Income = COMPLETED orders, as in the Excel export.
import { businessDayKey, localHour, type ReportPeriod } from './period';

export type ShopReport = {
  shop: { id: string; name: string };
  period: ReportPeriod;
  generatedAt: Date;
  sales: {
    completed: number; gross: number; discount: number; tax: number; net: number; average: number;
    byPayment: { method: string; orders: number; amount: number }[];
    byType: { type: string; orders: number; amount: number }[];
    paidInKhr: number; // completed orders the customer paid in riel
    cancelled: { orders: number; amount: number };
    open: { orders: number; amount: number }; // not completed and not cancelled yet (unpaid / in progress)
    productSales: number; // completed dine-in / takeaway orders
    deliveryIncome: number; // completed DELIVERY orders
  };
  /** Every order in the period (all statuses), oldest first: the Excel "Orders" sheet. */
  orders: { number: string; at: Date; type: string; table: string; payment: string; currency: string; status: string; items: string; total: number }[];
  previous: { label: string; net: number; completed: number };
  items: { name: string; qty: number; amount: number }[]; // completed orders only, most sold first
  itemsTotal: number;
  busiestHour: { hour: number; orders: number } | null; // daily-length periods
  days: { key: string; orders: number; net: number }[]; // multi-day periods, one row per business day with sales
  stock: {
    used: StockLine[]; // "Sold" movements (recipe deductions from sales)
    waste: StockLine[]; // "Waste" (damaged / spilled)
    restocked: StockLine[];
    adjusted: StockLine[]; // "Manual" and any other reason, net change
    cups: StockLine[]; // ingredients whose name looks like a cup, used + wasted
    low: { name: string; unit: string; current: number; max: number }[]; // low right now
  };
  shifts: { closed: number; cashDifference: number; shortages: number };
};

export type StockLine = { name: string; unit: string; qty: number; entries: number };

// Prisma client (cloud) or anything with the same shape (tests).
type Db = any;

const round2 = (n: number) => Math.round(n * 100) / 100;
const CUP_RE = /\bcups?\b|កែវ|lid|straw/i;

export async function buildShopReport(db: Db, shopId: string, period: ReportPeriod, now = new Date()): Promise<ShopReport> {
  const range = { gte: period.start, lt: period.end };
  const [shop, orders, prevAgg, logs, ingredients, shifts] = await Promise.all([
    db.shop.findUnique({ where: { id: shopId }, select: { id: true, name: true } }),
    db.order.findMany({
      where: { shopId, createdAt: range },
      select: {
        id: true, orderNumber: true, tableNumber: true,
        total: true, subtotal: true, discount: true, tax: true, status: true, isPaid: true, paymentMethod: true,
        orderType: true, currency: true, createdAt: true, items: { select: { name: true, price: true, quantity: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    db.order.aggregate({ where: { shopId, status: 'COMPLETED', createdAt: { gte: period.prev.start, lt: period.prev.end } }, _sum: { total: true }, _count: { _all: true } }),
    db.stockLog.findMany({ where: { shopId, timestamp: range }, select: { change: true, reason: true, ingredient: { select: { name: true, unit: true } } } }),
    db.ingredient.findMany({ where: { shopId }, select: { name: true, unit: true, current: true, max: true, lowThreshold: true } }),
    db.posShift.findMany({ where: { shopId, status: 'CLOSED', endTime: range }, select: { expectedEndingCash: true, actualEndingCash: true } }),
  ]);
  if (!shop) throw new Error('Shop not found');

  const sum = (rows: any[], f: (r: any) => number) => round2(rows.reduce((s, r) => s + (Number(f(r)) || 0), 0));
  const done = orders.filter((o: any) => o.status === 'COMPLETED');
  const cancelled = orders.filter((o: any) => o.status === 'CANCELLED');
  const open = orders.filter((o: any) => o.status !== 'COMPLETED' && o.status !== 'CANCELLED');

  const groupBy = (rows: any[], key: (r: any) => string) => {
    const m = new Map<string, { orders: number; amount: number }>();
    for (const r of rows) { const k = key(r); const g = m.get(k) || { orders: 0, amount: 0 }; g.orders++; g.amount += Number(r.total) || 0; m.set(k, g); }
    return [...m.entries()].map(([k, g]) => ({ k, orders: g.orders, amount: round2(g.amount) })).sort((a, b) => b.amount - a.amount);
  };

  const itemMap = new Map<string, { qty: number; amount: number }>();
  for (const o of done) for (const i of o.items) {
    const g = itemMap.get(i.name) || { qty: 0, amount: 0 };
    g.qty += i.quantity; g.amount += i.price * i.quantity; itemMap.set(i.name, g);
  }
  const items = [...itemMap.entries()].map(([name, g]) => ({ name, qty: g.qty, amount: round2(g.amount) }))
    .sort((a, b) => b.qty - a.qty || b.amount - a.amount || a.name.localeCompare(b.name));

  const multiDay = period.end.getTime() - period.start.getTime() > 86_400_000 + 1000 || period.kind === 'MONTHLY';
  let busiestHour: ShopReport['busiestHour'] = null;
  if (!multiDay && done.length) {
    const hours = new Array(24).fill(0);
    for (const o of done) hours[localHour(new Date(o.createdAt))]++;
    const best = hours.reduce((bi, n, i) => (n > hours[bi] ? i : bi), 0);
    busiestHour = { hour: best, orders: hours[best] };
  }
  const days: ShopReport['days'] = [];
  if (multiDay) {
    const m = new Map<string, { orders: number; net: number }>();
    for (const o of done) { const k = businessDayKey(new Date(o.createdAt)); const g = m.get(k) || { orders: 0, net: 0 }; g.orders++; g.net += Number(o.total) || 0; m.set(k, g); }
    for (const [key, g] of [...m.entries()].sort()) days.push({ key, orders: g.orders, net: round2(g.net) });
  }

  const stockGroup = (rows: any[], sign: number): StockLine[] => {
    const m = new Map<string, StockLine>();
    for (const l of rows) {
      const name = l.ingredient?.name || 'Unknown item', unit = l.ingredient?.unit || '';
      const k = `${name}\u0000${unit}`;
      const g = m.get(k) || { name, unit, qty: 0, entries: 0 };
      g.qty += sign * l.change; g.entries++; m.set(k, g);
    }
    return [...m.values()].map((g) => ({ ...g, qty: round2(g.qty) })).filter((g) => g.qty !== 0).sort((a, b) => b.qty - a.qty);
  };
  const reasonIs = (r: string) => (l: any) => String(l.reason || '').toLowerCase() === r;
  const used = stockGroup(logs.filter(reasonIs('sold')), -1);
  const waste = stockGroup(logs.filter(reasonIs('waste')), -1);
  const restocked = stockGroup(logs.filter(reasonIs('restock')), 1);
  const adjusted = stockGroup(logs.filter((l: any) => !['sold', 'waste', 'restock'].includes(String(l.reason || '').toLowerCase())), 1);
  const cups = stockGroup(logs.filter((l: any) => (reasonIs('sold')(l) || reasonIs('waste')(l)) && CUP_RE.test(l.ingredient?.name || '')), -1);
  const low = ingredients
    .filter((i: any) => i.max > 0 && (i.current / i.max) * 100 < i.lowThreshold)
    .map((i: any) => ({ name: i.name, unit: i.unit, current: round2(i.current), max: i.max }))
    .sort((a: any, b: any) => a.current / a.max - b.current / b.max);

  const net = sum(done, (o) => o.total);
  return {
    shop: { id: shop.id, name: shop.name },
    period,
    generatedAt: now,
    sales: {
      completed: done.length,
      gross: sum(done, (o) => o.subtotal),
      discount: sum(done, (o) => o.discount),
      tax: sum(done, (o) => o.tax),
      net,
      average: done.length ? round2(net / done.length) : 0,
      byPayment: groupBy(done, (o) => o.paymentMethod).map((g) => ({ method: g.k, orders: g.orders, amount: g.amount })),
      byType: groupBy(done, (o) => o.orderType).map((g) => ({ type: g.k, orders: g.orders, amount: g.amount })),
      paidInKhr: done.filter((o: any) => String(o.currency).toUpperCase() === 'KHR').length,
      cancelled: { orders: cancelled.length, amount: sum(cancelled, (o) => o.total) },
      open: { orders: open.length, amount: sum(open, (o) => o.total) },
      productSales: sum(done.filter((o: any) => o.orderType !== 'DELIVERY'), (o) => o.total),
      deliveryIncome: sum(done.filter((o: any) => o.orderType === 'DELIVERY'), (o) => o.total),
    },
    orders: orders.map((o: any) => ({
      number: o.orderNumber || String(o.id).slice(-6).toUpperCase(),
      at: new Date(o.createdAt),
      type: String(o.orderType || ''),
      table: o.tableNumber || '',
      payment: String(o.paymentMethod || ''),
      currency: String(o.currency || 'USD'),
      status: String(o.status || ''),
      items: (o.items || []).map((i: any) => `${i.quantity}x ${i.name}`).join(', '),
      total: round2(Number(o.total) || 0),
    })),
    previous: { label: period.prev.label, net: round2(Number(prevAgg?._sum?.total) || 0), completed: prevAgg?._count?._all || 0 },
    items,
    itemsTotal: items.reduce((s, i) => s + i.qty, 0),
    busiestHour,
    days,
    stock: { used, waste, restocked, adjusted, cups, low },
    shifts: {
      closed: shifts.length,
      cashDifference: sum(shifts.filter((s: any) => s.actualEndingCash != null && s.expectedEndingCash != null), (s) => s.actualEndingCash - s.expectedEndingCash),
      shortages: shifts.filter((s: any) => s.actualEndingCash != null && s.expectedEndingCash != null && s.actualEndingCash - s.expectedEndingCash < -0.005).length,
    },
  };
}
