// Turns a ShopReport into Telegram messages (HTML parse mode), each under Telegram's 4096-character limit.
import { shortDayLabel } from './period';
import type { ShopReport, StockLine } from './build';

export const TELEGRAM_LIMIT = 4000; // a little under 4096 for safety
const MAX_ITEM_LINES = 60;
const MAX_STOCK_LINES = 25;

export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const money = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 }));
const hour12 = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`;
const LABEL: Record<string, string> = { CASH: 'Cash', KHQR: 'KHQR', TABLE: 'Table', TAKEAWAY: 'Takeaway', DELIVERY: 'Delivery' };
const nice = (k: string) => LABEL[k] || k.charAt(0) + k.slice(1).toLowerCase();

function change(now: number, before: number): string {
  if (before <= 0) return now > 0 ? 'new sales (none before)' : 'no change';
  const pct = ((now - before) / before) * 100;
  if (Math.abs(pct) < 0.5) return 'about the same';
  return `${pct > 0 ? '▲ +' : '▼ '}${pct.toFixed(0)}%`;
}

const stockLines = (rows: StockLine[], withEntries = false) => {
  const out = rows.slice(0, MAX_STOCK_LINES).map((r) => `• ${esc(r.name)}: ${qty(r.qty)} ${esc(r.unit)}${withEntries && r.entries > 1 ? ` (${r.entries} times)` : ''}`);
  if (rows.length > MAX_STOCK_LINES) out.push(`…and ${rows.length - MAX_STOCK_LINES} more`);
  return out;
};

/** Sections in reading order; each is a list of lines. Kept separate so long reports split cleanly. */
export function reportSections(r: ShopReport): string[][] {
  const s = r.sales;
  const sections: string[][] = [];

  sections.push([
    `📊 <b>${esc(r.period.title)} — ${esc(r.shop.name)}</b>`,
    `<b>${esc(r.period.label)}</b>${r.period.partial ? ' <i>(so far)</i>' : ''}`,
    `<i>${esc(r.period.window)}</i>`,
  ]);

  const sales = [
    '💰 <b>Income</b>',
    `Net income: <b>${money(s.net)}</b> from ${s.completed} order${s.completed === 1 ? '' : 's'}`,
  ];
  if (s.discount > 0 || s.tax > 0) sales.push([`Gross ${money(s.gross)}`, s.discount > 0 ? `discounts −${money(s.discount)}` : '', s.tax > 0 ? `tax ${money(s.tax)}` : ''].filter(Boolean).join(' · '));
  if (s.completed) sales.push(`Average order: ${money(s.average)}`);
  if (s.byPayment.length) sales.push(`Payment: ${s.byPayment.map((p) => `${nice(p.method)} ${money(p.amount)} (${p.orders})`).join(' · ')}`);
  if (s.paidInKhr) sales.push(`Paid in riel: ${s.paidInKhr} order${s.paidInKhr === 1 ? '' : 's'}`);
  if (s.byType.length > 1) sales.push(`Order type: ${s.byType.map((t) => `${nice(t.type)} ${t.orders}`).join(' · ')}`);
  sales.push(r.previous.net > 0 ? `vs ${esc(r.previous.label)}: ${change(s.net, r.previous.net)} (${money(r.previous.net)})` : `vs ${esc(r.previous.label)}: no sales then to compare`);
  if (s.cancelled.orders) sales.push(`❌ Cancelled: ${s.cancelled.orders} (${money(s.cancelled.amount)})`);
  if (s.open.orders) sales.push(`⏳ Not completed / unpaid: ${s.open.orders} (${money(s.open.amount)})`);
  sections.push(sales);

  sections.push(['🧾 <b>Expenses</b>', '<i>Not recorded yet — expense tracking is the next update.</i>']);

  const items = [`🥤 <b>Items sold</b> (${qty(r.itemsTotal)} total)`];
  if (!r.items.length) items.push('No items sold.');
  r.items.slice(0, MAX_ITEM_LINES).forEach((i, n) => items.push(`${n + 1}. ${esc(i.name)} — ${qty(i.qty)} · ${money(i.amount)}`));
  if (r.items.length > MAX_ITEM_LINES) items.push(`…and ${r.items.length - MAX_ITEM_LINES} more (see the Excel export)`);
  sections.push(items);

  if (r.busiestHour) sections.push([`🕐 <b>Busiest hour:</b> ${hour12(r.busiestHour.hour)}–${hour12((r.busiestHour.hour + 1) % 24)} (${r.busiestHour.orders} orders)`]);
  if (r.days.length) {
    const best = [...r.days].sort((a, b) => b.net - a.net)[0];
    const total = r.days.reduce((a, d) => a + d.net, 0);
    const lines = ['📅 <b>By day</b>', `Best day: ${shortDayLabel(best.key)} — ${money(best.net)} (${best.orders} orders)`, `Average per trading day: ${money(total / r.days.length)} over ${r.days.length} day${r.days.length === 1 ? '' : 's'}`];
    if (r.days.length <= 31) for (const d of r.days) lines.push(`${shortDayLabel(d.key)}: ${money(d.net)} (${d.orders})`);
    sections.push(lines);
  }

  const st = r.stock;
  const stock = ['📦 <b>Stock</b>'];
  if (st.cups.length) stock.push('<b>Cups &amp; packaging (sold + damaged):</b>', ...stockLines(st.cups));
  if (st.used.length) stock.push('<b>Used by sales:</b>', ...stockLines(st.used));
  stock.push(st.waste.length ? '🗑 <b>Waste / damaged:</b>' : '🗑 Waste / damaged: none recorded');
  if (st.waste.length) stock.push(...stockLines(st.waste, true));
  if (st.restocked.length) stock.push('📥 <b>Restocked:</b>', ...stockLines(st.restocked));
  if (st.adjusted.length) stock.push('✏️ <b>Manual adjustments:</b>', ...stockLines(st.adjusted).map((l) => l.replace(/: (?!−|-)/, ': +')));
  if (st.low.length) stock.push('⚠️ <b>Low stock now:</b>', ...st.low.slice(0, MAX_STOCK_LINES).map((l) => `• ${esc(l.name)}: ${qty(l.current)} / ${qty(l.max)} ${esc(l.unit)}`));
  if (stock.length === 2 && !st.waste.length) stock.splice(1, 1, 'No stock movements recorded.');
  sections.push(stock);

  if (r.shifts.closed) {
    sections.push([`👤 <b>Shifts closed:</b> ${r.shifts.closed} · cash difference ${r.shifts.cashDifference >= 0 ? '+' : ''}${money(r.shifts.cashDifference)}${r.shifts.shortages ? ` · ⚠️ ${r.shifts.shortages} short` : ''}`]);
  }
  return sections;
}

/** Joins sections into as few messages as possible, never cutting a section unless it alone is too long. */
export function formatReport(r: ShopReport): string[] {
  const messages: string[] = [];
  let cur = '';
  const push = (block: string) => {
    if (!cur) cur = block;
    else if (cur.length + 2 + block.length <= TELEGRAM_LIMIT) cur += `\n\n${block}`;
    else { messages.push(cur); cur = block; }
  };
  for (const lines of reportSections(r)) {
    const block = lines.join('\n');
    if (block.length <= TELEGRAM_LIMIT) { push(block); continue; }
    let part = '';
    for (const line of lines) {
      if (part && part.length + 1 + line.length > TELEGRAM_LIMIT) { push(part); part = ''; }
      part = part ? `${part}\n${line}` : line.slice(0, TELEGRAM_LIMIT);
    }
    if (part) push(part);
  }
  if (cur) messages.push(cur);
  return messages;
}
