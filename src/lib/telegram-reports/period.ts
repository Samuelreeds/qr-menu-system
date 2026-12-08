// Business-day periods for Telegram reports.
//
// Shops run on Cambodia time (UTC+7, no daylight saving). The business day CLOSES at 23:00:
//   business day "7 Dec"  = 6 Dec 23:00 -> 7 Dec 23:00
//   business month "Dec"  = 30 Nov 23:00 -> 31 Dec 23:00
// A sale at 23:30 therefore belongs to the next day's report. Every moment belongs to exactly
// one business day, so nothing is lost or counted twice.

export const SHOP_UTC_OFFSET_MIN = 7 * 60;
export const CLOSE_HOUR = 23;
export const MAX_RANGE_DAYS = 366;

export type LocalDate = { y: number; m: number; d: number }; // m = 1..12

export type ReportPeriod = {
  kind: 'DAILY' | 'MONTHLY' | 'CUSTOM';
  start: Date; // inclusive
  end: Date; // exclusive
  title: string; // "Daily report", "Monthly report", "Report"
  label: string; // "Mon 7 Dec 2026"
  window: string; // "6 Dec 23:00 – 7 Dec 23:00" (ends at "now" while the period is in progress)
  key: string; // "2026-12-07" | "2026-12" | "2026-12-01_2026-12-05"
  partial: boolean; // period not finished yet (report "so far")
  prev: { start: Date; end: Date; label: string }; // the same-length period before, for comparison
};

const OFFSET_MS = SHOP_UTC_OFFSET_MIN * 60_000;
const DAY_MS = 86_400_000;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad = (n: number) => String(n).padStart(2, '0');

/** The UTC instant of a shop-local wall-clock time. Day/month overflow rolls over (d=0 = last day of previous month). */
export function utcFromLocal(y: number, m: number, d: number, hour = 0, minute = 0): Date {
  return new Date(Date.UTC(y, m - 1, d, hour, minute) - OFFSET_MS);
}

/** Shop-local wall-clock parts of an instant. */
export function localParts(t: Date) {
  const s = new Date(t.getTime() + OFFSET_MS);
  return { y: s.getUTCFullYear(), m: s.getUTCMonth() + 1, d: s.getUTCDate(), hour: s.getUTCHours(), minute: s.getUTCMinutes(), dow: s.getUTCDay() };
}

const norm = (y: number, m: number, d: number): LocalDate => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
export const addDays = (x: LocalDate, n: number) => norm(x.y, x.m, x.d + n);
export const dateKey = (x: LocalDate) => `${x.y}-${pad(x.m)}-${pad(x.d)}`;
export const monthKey = (y: number, m: number) => `${y}-${pad(m)}`;
export const isLastDayOfMonth = (x: LocalDate) => addDays(x, 1).d === 1;
const cmp = (a: LocalDate, b: LocalDate) => Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(b.y, b.m - 1, b.d);
const dayLabel = (x: LocalDate) => `${DOW[new Date(Date.UTC(x.y, x.m - 1, x.d)).getUTCDay()]} ${x.d} ${MON[x.m - 1]} ${x.y}`;
const shortStamp = (t: Date) => { const p = localParts(t); return `${p.d} ${MON[p.m - 1]} ${pad(p.hour)}:${pad(p.minute)}`; };

/** The business day an instant belongs to (23:00 and later counts as the next day). */
export function businessDateOf(t: Date): LocalDate {
  const p = localParts(t);
  return p.hour >= CLOSE_HOUR ? addDays(p, 1) : { y: p.y, m: p.m, d: p.d };
}

/** The most recent business day that has fully closed at `now`. */
export const lastClosedBusinessDay = (now: Date) => addDays(businessDateOf(now), -1);

const dayStart = (x: LocalDate) => utcFromLocal(x.y, x.m, x.d - 1, CLOSE_HOUR);
const dayEnd = (x: LocalDate) => utcFromLocal(x.y, x.m, x.d, CLOSE_HOUR);

function finish(p: Omit<ReportPeriod, 'window' | 'partial'>, now?: Date): ReportPeriod {
  const partial = !!now && now.getTime() < p.end.getTime();
  const end = partial ? new Date(Math.max(p.start.getTime(), now!.getTime())) : p.end;
  return { ...p, end, partial, window: `${shortStamp(p.start)} – ${shortStamp(end)}` };
}

/** One business day. With `now`, a day still in progress ends at `now`. */
export function dailyPeriod(x: LocalDate, now?: Date): ReportPeriod {
  const prevDay = addDays(x, -1);
  return finish({
    kind: 'DAILY', title: 'Daily report', start: dayStart(x), end: dayEnd(x), label: dayLabel(x), key: dateKey(x),
    prev: { start: dayStart(prevDay), end: dayEnd(prevDay), label: dayLabel(prevDay) },
  }, now);
}

/** One business month: last day of the previous month 23:00 -> last day of this month 23:00. */
export function monthlyPeriod(y: number, m: number, now?: Date): ReportPeriod {
  const first: LocalDate = { y, m, d: 1 };
  const last = addDays(norm(y, m + 1, 1), -1);
  const pm = norm(y, m - 1, 1);
  const pmLast = addDays(first, -1);
  return finish({
    kind: 'MONTHLY', title: 'Monthly report', start: dayStart(first), end: dayEnd(last), label: `${MONTH_FULL[m - 1]} ${y}`, key: monthKey(y, m),
    prev: { start: dayStart(pm), end: dayEnd(pmLast), label: `${MONTH_FULL[pm.m - 1]} ${pm.y}` },
  }, now);
}

/** Business days `from` .. `to`, both included. */
export function customPeriod(from: LocalDate, to: LocalDate, now?: Date): ReportPeriod {
  if (cmp(from, to) > 0) [from, to] = [to, from];
  if (cmp(from, to) === 0) return { ...dailyPeriod(from, now), kind: 'CUSTOM', title: 'Report' };
  const days = Math.round(cmp(to, from) / DAY_MS) + 1;
  const pFrom = addDays(from, -days), pTo = addDays(from, -1);
  return finish({
    kind: 'CUSTOM', title: 'Report', start: dayStart(from), end: dayEnd(to),
    label: `${dayLabel(from)} – ${dayLabel(to)} (${days} days)`, key: `${dateKey(from)}_${dateKey(to)}`,
    prev: { start: dayStart(pFrom), end: dayEnd(pTo), label: `${dayLabel(pFrom)} – ${dayLabel(pTo)}` },
  }, now);
}

export function parseLocalDate(s: string): LocalDate | null {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s.trim());
  let y: number, mo: number, d: number;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(s.trim()))) { d = +m[1]; mo = +m[2]; y = +m[3]; } // DD/MM/YYYY
  else return null;
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1) return null;
  const n = norm(y, mo, d);
  return n.m === mo && n.d === d ? n : null; // rejects 31 Feb etc.
}

function rangeError(from: LocalDate, to: LocalDate, now: Date): string | null {
  const [a, b] = cmp(from, to) <= 0 ? [from, to] : [to, from];
  if (Math.round(cmp(b, a) / DAY_MS) + 1 > MAX_RANGE_DAYS) return `A report can cover at most ${MAX_RANGE_DAYS} days.`;
  if (cmp(a, businessDateOf(now)) > 0) return 'That date is in the future.';
  return null;
}

/** A period from the admin page's choice (daily = today so far, monthly = this month so far, ...). */
export function periodFromChoice(type: string, startStr: string | undefined, endStr: string | undefined, now: Date): { period?: ReportPeriod; error?: string } {
  const today = businessDateOf(now);
  if (type === 'daily') return { period: dailyPeriod(today, now) };
  if (type === 'monthly') return { period: monthlyPeriod(today.y, today.m, now) };
  if (type === 'yearly') {
    const p = customPeriod({ y: today.y, m: 1, d: 1 }, today, now);
    return { period: { ...p, label: `${today.y} so far` } };
  }
  if (type === 'custom') {
    const a = parseLocalDate(startStr || ''), b = parseLocalDate(endStr || '');
    if (!a || !b) return { error: 'Please choose a start and an end date.' };
    const err = rangeError(a, b, now);
    if (err) return { error: err };
    return { period: customPeriod(a, b, now) };
  }
  return { error: 'Unknown report type.' };
}

export const REPORT_COMMAND_HELP = [
  '/report — today so far',
  '/report yesterday',
  '/report month — this month so far',
  '/report lastmonth',
  '/report 2026-12-05 — one business day',
  '/report 2026-12-01 2026-12-05 — a date range',
  '/report 2026-11 — a whole month',
].join('\n');

/** Parses the arguments of the Telegram `/report` command. */
export function parseReportArgs(args: string, now: Date): { period?: ReportPeriod; error?: string } {
  const words = args.toLowerCase().replace(/\s+(to|-|–|until)\s+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const today = businessDateOf(now);
  if (words.length === 0 || (words.length === 1 && words[0] === 'today')) return { period: dailyPeriod(today, now) };
  const w = words.join(' ');
  if (w === 'yesterday') return { period: dailyPeriod(addDays(today, -1), now) };
  if (w === 'month' || w === 'this month' || w === 'thismonth') return { period: monthlyPeriod(today.y, today.m, now) };
  if (w === 'lastmonth' || w === 'last month') { const p = norm(today.y, today.m - 1, 1); return { period: monthlyPeriod(p.y, p.m, now) }; }
  if (words.length === 1) {
    const mm = /^(\d{4})-(\d{1,2})$/.exec(words[0]);
    if (mm) {
      const y = +mm[1], m = +mm[2];
      if (m < 1 || m > 12 || y < 2000 || y > 2100) return { error: 'That month is not valid.' };
      if (cmp({ y, m, d: 1 }, today) > 0) return { error: 'That month is in the future.' };
      return { period: monthlyPeriod(y, m, now) };
    }
    const d = parseLocalDate(words[0]);
    if (!d) return { error: `I didn't understand "${words[0]}". Use a date like 2026-12-05.` };
    const err = rangeError(d, d, now);
    return err ? { error: err } : { period: dailyPeriod(d, now) };
  }
  if (words.length === 2) {
    const a = parseLocalDate(words[0]), b = parseLocalDate(words[1]);
    if (!a || !b) return { error: 'Use dates like 2026-12-01 2026-12-05.' };
    const err = rangeError(a, b, now);
    return err ? { error: err } : { period: customPeriod(a, b, now) };
  }
  return { error: 'Too many words.' };
}

/** Shop-local hour (0-23) and business date of an instant; used to group sales. */
export const localHour = (t: Date) => localParts(t).hour;
export const businessDayKey = (t: Date) => dateKey(businessDateOf(t));
export const shortDayLabel = (key: string) => { const [y, m, d] = key.split('-').map(Number); return `${DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MON[m - 1]}`; };
