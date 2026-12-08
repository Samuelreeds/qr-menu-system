// The Telegram message for a report (HTML parse mode), in the owner's template:
//
//   ━━━━━━━━━━━━━━━━━━
//   📊 DAILY REPORT (Tue 8 Dec 2026)
//   ━━━━━━━━━━━━━━━━━━
//   Orders / Product Sales
//   Delivery Income / Other Income
//   TOTAL INCOME / TOTAL EXPENSES
//   NET PROFIT
//
// It is sent as the caption of the Excel file (details: items, payments, stock, orders), so it
// must stay under Telegram's 1024-character caption limit.
import type { ShopReport } from './build';

export const CAPTION_LIMIT = 1024;
const LINE = '━━━━━━━━━━━━━━━━━━';

export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const TITLE: Record<string, string> = { DAILY: 'DAILY REPORT', MONTHLY: 'MONTHLY REPORT', CUSTOM: 'REPORT' };

/** Income that is not from orders, and expenses: not recorded in Scandine yet (expense tracking is Phase 2). */
const OTHER_INCOME = 0;
const EXPENSES = 0;

export function reportFigures(r: ShopReport) {
  const totalIncome = Math.round((r.sales.productSales + r.sales.deliveryIncome + OTHER_INCOME) * 100) / 100;
  return { orders: r.sales.completed, productSales: r.sales.productSales, deliveryIncome: r.sales.deliveryIncome, otherIncome: OTHER_INCOME, totalIncome, totalExpenses: EXPENSES, netProfit: Math.round((totalIncome - EXPENSES) * 100) / 100 };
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
    LINE,
    b('Delivery Income', money(f.deliveryIncome)),
    b('Other Income', money(f.otherIncome)),
    LINE,
    b('TOTAL INCOME', money(f.totalIncome)),
    b('TOTAL EXPENSES', money(f.totalExpenses)),
    LINE,
    b('NET PROFIT', money(f.netProfit)),
    LINE,
  ].join('\n');
  return text.length <= CAPTION_LIMIT ? text : text.slice(0, CAPTION_LIMIT); // only with an absurdly long shop name
}

/** "Business_Report_2026-12-08.xlsx" (period key: a day, a month or a range). */
export const reportFileName = (r: ShopReport) => `Business_Report_${r.period.key.replace(/[^0-9A-Za-z_-]/g, '')}.xlsx`;
