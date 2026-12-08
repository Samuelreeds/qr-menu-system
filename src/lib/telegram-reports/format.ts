// The Telegram message for a report (HTML parse mode), in the owner's template:
//
//   ━━━━━━━━━━━━━━━━━━
//   📊 DAILY REPORT (Tue 8 Dec 2026)
//   ━━━━━━━━━━━━━━━━━━
//   Orders / Product Sales / Delivery Sales
//   Total Cash / Total KHQR
//   Discounts / Cancelled / Unpaid
//   TOTAL SALES
//
// It is sent as the caption of the Excel file (details: items, payments, stock, orders), so it
// must stay under Telegram's 1024-character caption limit.
import type { ShopReport } from './build';

export const CAPTION_LIMIT = 1024;
const LINE = '━━━━━━━━━━━━━━━━━━';

export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const TITLE: Record<string, string> = { DAILY: 'DAILY REPORT', MONTHLY: 'MONTHLY REPORT', CUSTOM: 'REPORT' };

/** The headline figures, all from completed orders except cancelled / unpaid. Scandine has no expense data, so no profit. */
export function reportFigures(r: ShopReport) {
  const s = r.sales;
  const paid = (m: string) => s.byPayment.find((p) => p.method === m)?.amount || 0;
  return {
    orders: s.completed,
    productSales: s.productSales, // dine-in + takeaway
    deliverySales: s.deliveryIncome,
    cash: paid('CASH'),
    khqr: paid('KHQR'),
    discounts: s.discount,
    cancelled: s.cancelled,
    unpaid: s.open,
    totalSales: s.net,
  };
}

/** The report message (also the Excel file's caption). */
export function formatCaption(r: ShopReport): string {
  const f = reportFigures(r);
  const p = r.period;
  const b = (label: string, value: string) => `<b>${label}:</b> ${value}`;
  const text = [
    LINE,
    `📊 <b>${TITLE[p.kind] || 'REPORT'} (${esc(p.label)})</b>`,
    `<b>${esc(r.shop.name.slice(0, 100))}</b>${p.partial ? ' · <i>so far</i>' : ''}`,
    LINE,
    '',
    b('Orders', String(f.orders)),
    b('Product Sales', money(f.productSales)),
    b('Delivery Sales', money(f.deliverySales)),
    LINE,
    b('Total Cash', money(f.cash)),
    b('Total KHQR', money(f.khqr)),
    LINE,
    b('Discounts', money(-f.discounts)),
    b('Cancelled', `${f.cancelled.orders} (${money(f.cancelled.amount)})`),
    b('Unpaid', `${f.unpaid.orders} (${money(f.unpaid.amount)})`),
    LINE,
    b('TOTAL SALES', money(f.totalSales)),
    LINE,
  ].join('\n');
  return text.length <= CAPTION_LIMIT ? text : text.slice(0, CAPTION_LIMIT); // only with an absurdly long shop name
}

/** "Business_Report_2026-12-08.xlsx" (period key: a day, a month or a range). */
export const reportFileName = (r: ShopReport) => `Business_Report_${r.period.key.replace(/[^0-9A-Za-z_-]/g, '')}.xlsx`;
