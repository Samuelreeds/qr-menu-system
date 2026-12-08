// The Excel file attached to each Telegram report: the template figures plus every detail.
// Times are shown in shop time (Cambodia, UTC+7). Money cells are real numbers formatted as $.
import * as XLSX from 'xlsx';
import type { ShopReport } from './build';
import { reportFigures } from './format';
import { localParts } from './period';

const USD = '"$"#,##0.00';
const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (t: Date) => { const p = localParts(t); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };
const localTime = (t: Date) => { const p = localParts(t); return `${pad(p.hour)}:${pad(p.minute)}`; };
const LABEL: Record<string, string> = { CASH: 'Cash', KHQR: 'KHQR', TABLE: 'Dine-in', TAKEAWAY: 'Takeaway', DELIVERY: 'Delivery' };
const nice = (k: string) => LABEL[k] || (k ? k.charAt(0) + k.slice(1).toLowerCase().replace(/_/g, ' ') : '');

type Cell = string | number | null;

/** A sheet from rows; `money` lists the 0-based columns holding dollar amounts (header row excluded). */
function sheet(rows: Cell[][], widths: number[], money: number[] = [], headerRow = 0) {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = widths.map((wch) => ({ wch }));
  for (let r = headerRow + 1; r < rows.length; r++) {
    for (const c of money) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (ws[ref] && typeof ws[ref].v === 'number') ws[ref].z = USD;
    }
  }
  return ws;
}

export function buildReportWorkbook(r: ShopReport): Buffer {
  const f = reportFigures(r);
  const s = r.sales;
  const wb = XLSX.utils.book_new();

  // ---- Summary: the template first, then the details behind it
  const summary: Cell[][] = [
    [`${r.shop.name} — ${r.period.title}`, null],
    ['Period', `${r.period.label}${r.period.partial ? ' (so far)' : ''}`],
    ['Time window', r.period.window],
    ['Generated', `${localDate(r.generatedAt)} ${localTime(r.generatedAt)}`],
    [null, null],
    ['Orders', f.orders],
    ['Product Sales', f.productSales],
    ['Delivery Income', f.deliveryIncome],
    ['Other Income', f.otherIncome],
    ['TOTAL INCOME', f.totalIncome],
    ['TOTAL EXPENSES', f.totalExpenses],
    ['NET PROFIT', f.netProfit],
    [null, null],
    ['Details', null],
    ['Gross sales (before discounts)', s.gross],
    ['Discounts', -s.discount],
    ['Tax', s.tax],
    ['Average order', s.average],
    ['Orders paid in riel', s.paidInKhr],
    ['Cancelled orders', s.cancelled.orders],
    ['Cancelled amount', s.cancelled.amount],
    ['Unpaid / open orders', s.open.orders],
    ['Unpaid / open amount', s.open.amount],
    [`Previous period (${r.previous.label})`, r.previous.net],
    ['Previous period orders', r.previous.completed],
    ['Peak hour', r.busiestHour ? `${pad(r.busiestHour.hour)}:00-${pad((r.busiestHour.hour + 1) % 24)}:00 (${r.busiestHour.orders} orders)` : '-'],
    ['Shifts closed', r.shifts.closed],
    ['Cash difference (counted - expected)', r.shifts.cashDifference],
    ['Shifts short', r.shifts.shortages],
    [null, null],
    ['Note', 'Sales count completed orders only. Other income and expenses are not recorded in Scandine yet.'],
  ];
  const sumWs = sheet(summary, [38, 30], [], -1);
  const moneyRows = new Set(['Product Sales', 'Delivery Income', 'Other Income', 'TOTAL INCOME', 'TOTAL EXPENSES', 'NET PROFIT', 'Gross sales (before discounts)', 'Discounts', 'Tax', 'Average order', 'Cancelled amount', 'Unpaid / open amount', 'Cash difference (counted - expected)']);
  summary.forEach((row, i) => {
    const ref = XLSX.utils.encode_cell({ r: i, c: 1 });
    if (sumWs[ref] && typeof sumWs[ref].v === 'number' && (moneyRows.has(String(row[0])) || String(row[0]).startsWith('Previous period ('))) sumWs[ref].z = USD;
  });
  XLSX.utils.book_append_sheet(wb, sumWs, 'Summary');

  // ---- Items sold
  XLSX.utils.book_append_sheet(wb, sheet([['Item', 'Qty sold', 'Amount'], ...r.items.map((i) => [i.name, i.qty, i.amount])], [36, 10, 14], [2]), 'Items');

  // ---- Payments and order types
  const pay: Cell[][] = [['Payment method', 'Orders', 'Amount'], ...s.byPayment.map((p) => [nice(p.method), p.orders, p.amount]), [null, null, null], ['Order type', 'Orders', 'Amount'], ...s.byType.map((t) => [nice(t.type), t.orders, t.amount])];
  const payWs = sheet(pay, [20, 10, 14], []);
  pay.forEach((row, i) => { const ref = XLSX.utils.encode_cell({ r: i, c: 2 }); if (payWs[ref] && typeof payWs[ref].v === 'number') payWs[ref].z = USD; });
  XLSX.utils.book_append_sheet(wb, payWs, 'Payments');

  // ---- Stock
  const st = r.stock;
  const stock: Cell[][] = [['Group', 'Item', 'Quantity', 'Unit', 'Times recorded']];
  const add = (group: string, rows: typeof st.used) => rows.forEach((x) => stock.push([group, x.name, x.qty, x.unit, x.entries]));
  add('Cups & packaging (sold + damaged)', st.cups);
  add('Used by sales', st.used);
  add('Waste / damaged', st.waste);
  add('Restocked', st.restocked);
  add('Manual adjustment', st.adjusted);
  st.low.forEach((l) => stock.push(['Low stock now', l.name, l.current, l.unit, `max ${l.max}`]));
  if (stock.length === 1) stock.push(['No stock movements recorded', null, null, null, null]);
  XLSX.utils.book_append_sheet(wb, sheet(stock, [32, 30, 10, 8, 14]), 'Stock');

  // ---- Every order
  const orders: Cell[][] = [['Order #', 'Date', 'Time', 'Type', 'Table', 'Payment', 'Paid in', 'Status', 'Items', 'Total']];
  for (const o of r.orders) orders.push([o.number, localDate(o.at), localTime(o.at), nice(o.type), o.table, nice(o.payment), o.currency, nice(o.status), o.items, o.total]);
  XLSX.utils.book_append_sheet(wb, sheet(orders, [12, 11, 7, 10, 8, 10, 8, 11, 50, 12], [9]), 'Orders');

  // ---- By day (monthly and multi-day reports)
  if (r.days.length) XLSX.utils.book_append_sheet(wb, sheet([['Business day', 'Orders', 'Net sales'], ...r.days.map((d) => [d.key, d.orders, d.net])], [14, 10, 14], [2]), 'By day');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
