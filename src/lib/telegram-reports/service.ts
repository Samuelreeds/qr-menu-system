// Telegram reports: account linking, the bot's commands, and the scheduled 23:00 send.
//
// Who receives the scheduled 23:00 reports: OWNER/ADMIN users of a shop who linked their PERSONAL
// Telegram (private chat with the bot) - unless the owner turned on "group reports" for the shop:
// then they go ONLY to the shop's group (Shop.telegramChatId, optional topic Shop.reportTopicId).
// /report and "Send to my Telegram" always answer in the personal chat.
// Group messages to the bot are ignored. Every check is repeated at send time, so removing
// someone's admin role stops their reports immediately.
import crypto from 'node:crypto';
import { isDeviceAdminRole } from '../auth/shop-roles';
import { buildShopReport } from './build';
import { buildReportWorkbook } from './excel';
import { formatCaption, reportFileName } from './format';
import type { ShopReport } from './build';
import { dailyPeriod, isLastDayOfMonth, lastClosedBusinessDay, monthlyPeriod, parseReportArgs, REPORT_COMMAND_HELP, type LocalDate, type ReportPeriod } from './period';
import type { SendResult, TelegramApi } from './telegram';

type Db = any;
type Log = Pick<Console, 'log' | 'error'>;

export const LINK_CODE_TTL_MS = 15 * 60_000;
const STALE_SENDING_MS = 10 * 60_000;
const hash = (code: string) => crypto.createHash('sha256').update(code).digest('hex');

export type AdminShop = { id: string; name: string; isDemo: boolean };

/** Shops where this user is OWNER/ADMIN and the shop is active. */
export async function adminShopsOf(db: Db, userId: string): Promise<AdminShop[]> {
  const rows = await db.shopUser.findMany({
    where: { userId },
    select: { role: true, shop: { select: { id: true, name: true, status: true, deletedAt: true, isDemo: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return rows
    .filter((r: any) => isDeviceAdminRole(r.role) && r.shop && r.shop.status !== 'LOCKED' && !r.shop.deletedAt)
    .map((r: any) => ({ id: r.shop.id, name: r.shop.name, isDemo: !!r.shop.isDemo }));
}

// ---------------------------------------------------------------- linking

/** A new one-time code for "Connect my Telegram". Older unused codes of this user stop working. */
export async function createLinkCode(db: Db, userId: string, now = new Date()): Promise<string> {
  const code = crypto.randomBytes(24).toString('base64url'); // 32 chars, valid as a Telegram /start parameter
  await db.$transaction([
    db.telegramLinkCode.deleteMany({ where: { userId, usedAt: null } }),
    db.telegramLinkCode.create({ data: { userId, codeHash: hash(code), expiresAt: new Date(now.getTime() + LINK_CODE_TTL_MS) } }),
  ]);
  return code;
}

type Chat = { id: number | string; username?: string; first_name?: string };

/** Links the Telegram chat to the code's user. One chat = one user, one user = one chat. */
export async function consumeLinkCode(db: Db, code: string, chat: Chat, now = new Date()): Promise<{ ok: true; userId: string } | { ok: false }> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(code)) return { ok: false };
  const row = await db.telegramLinkCode.findUnique({ where: { codeHash: hash(code) } });
  if (!row || row.usedAt || row.expiresAt.getTime() <= now.getTime()) return { ok: false };
  const chatId = String(chat.id);
  return db.$transaction(async (tx: Db) => {
    const claimed = await tx.telegramLinkCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
    if (claimed.count !== 1) return { ok: false as const };
    await tx.telegramAccount.deleteMany({ where: { chatId, NOT: { userId: row.userId } } });
    const data = { chatId, username: chat.username?.slice(0, 64) || null, firstName: chat.first_name?.slice(0, 64) || null, reportsEnabled: true, linkedAt: now };
    await tx.telegramAccount.upsert({ where: { userId: row.userId }, create: { userId: row.userId, ...data }, update: data });
    return { ok: true as const, userId: row.userId };
  });
}

// ---------------------------------------------------------------- sending one report

type Prepared = { caption: string; fileName: string; file: Uint8Array | null };

/** The message (owner's template) and the Excel file with the details. */
export function prepareReport(report: ShopReport, log: Log = console): Prepared {
  let file: Uint8Array | null = null;
  try { file = buildReportWorkbook(report); } catch (e: any) { log.error(`Excel build failed for shop ${report.shop.id}: ${e?.message || e}`); }
  return { caption: formatCaption(report), fileName: reportFileName(report), file };
}

/** Sends the Excel file with the template as its caption. If the file cannot be sent, the figures still go as a message. */
export async function deliverReport(api: TelegramApi, chatId: string, p: Prepared, threadId?: number): Promise<SendResult> {
  if (p.file) {
    const r = await api.sendDocument(chatId, p.fileName, p.file, p.caption, threadId);
    if (r.ok || r.blocked) return r;
  }
  return api.sendMessage(chatId, p.caption, threadId);
}

/** Builds and sends one shop's report for a period to one chat (a topic of it with `threadId`). */
export async function sendShopReport(deps: { db: Db; api: TelegramApi; now?: Date; log?: Log }, shopId: string, period: ReportPeriod, chatId: string, threadId?: number) {
  const report = await buildShopReport(deps.db, shopId, period, deps.now || new Date());
  return deliverReport(deps.api, chatId, prepareReport(report, deps.log), threadId);
}

// ---------------------------------------------------------------- shop group

/** Delivery records for the group use this in place of a user id. */
export const GROUP_RECIPIENT = 'GROUP';

/** A topic id as Telegram wants it, or undefined when blank/invalid. */
export function parseTopicId(raw: string | null | undefined): number | undefined {
  const s = String(raw ?? '').trim();
  if (!/^\d{1,10}$/.test(s)) return undefined;
  const n = Number(s);
  return n > 0 ? n : undefined;
}

export type GroupTarget = { chatId: string; threadId?: number };

/** Where a shop's scheduled reports go when group reports are on; null = personal chats as before. */
export function groupTargetOf(shop: { groupReportsEnabled?: boolean | null; telegramChatId?: string | null; reportTopicId?: string | null }): GroupTarget | null {
  const chatId = String(shop.telegramChatId ?? '').trim();
  if (!shop.groupReportsEnabled || !chatId) return null;
  return { chatId, threadId: parseTopicId(shop.reportTopicId) };
}

// ---------------------------------------------------------------- bot commands (webhook)

const HELP = [
  '<b>Scandine reports bot</b>',
  'Every day at 23:00 you get the daily report, and on the last day of the month the monthly report.',
  '',
  REPORT_COMMAND_HELP,
  '/pause — stop the automatic reports',
  '/resume — start them again',
  '/disconnect — unlink this Telegram account',
].join('\n');

const NOT_LINKED = 'This Telegram account is not connected to Scandine yet.\n\nOpen Scandine admin → <b>Order History → Export Excel → Connect my Telegram</b>, then tap the link.';

/** Handles one Telegram update. Never throws; replies only in private chats. */
export async function handleTelegramUpdate(update: any, deps: { db: Db; api: TelegramApi; now?: Date; log?: Log }) {
  const log = deps.log || console;
  const msg = update?.message;
  const text: string | undefined = msg?.text;
  if (!msg || typeof text !== 'string' || msg.chat?.type !== 'private' || !msg.from || msg.from.is_bot) return { handled: false };
  const chatId = String(msg.chat.id);
  const reply = (t: string) => deps.api.sendMessage(chatId, t);
  const m = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  const cmd = m ? m[1].toLowerCase() : '';
  const args = (m?.[2] || '').trim();
  const now = deps.now || new Date();

  try {
    if (cmd === 'start' && args) {
      const r = await consumeLinkCode(deps.db, args, { id: msg.chat.id, username: msg.from.username, first_name: msg.from.first_name }, now);
      if (!r.ok) { await reply('This link has expired or was already used. Please press <b>Connect my Telegram</b> in Scandine admin again.'); return { handled: true }; }
      const shops = await adminShopsOf(deps.db, r.userId);
      await reply(`✅ Connected. You will receive reports for: <b>${shops.map((s) => s.name.replace(/[<>&]/g, '')).join(', ') || '(no shops yet)'}</b>.\n\nDaily report: every day at 23:00. Monthly report: last day of the month at 23:00.\n\nSend /help for commands.`);
      return { handled: true };
    }

    const account = await deps.db.telegramAccount.findUnique({ where: { chatId } });
    if (!account) { await reply(NOT_LINKED); return { handled: true }; }

    if (cmd === 'report') {
      const shops = await adminShopsOf(deps.db, account.userId);
      if (!shops.length) { await reply('You are not an owner or admin of any active shop, so there is nothing to report.'); return { handled: true }; }
      const parsed = parseReportArgs(args, now);
      if (!parsed.period) { await reply(`${parsed.error}\n\n${REPORT_COMMAND_HELP}`); return { handled: true }; }
      for (const shop of shops) {
        const r = await sendShopReport(deps, shop.id, parsed.period, chatId);
        if (!r.ok) log.error(`Telegram /report send failed for shop ${shop.id}: ${r.error}`);
      }
      return { handled: true };
    }
    if (cmd === 'pause' || cmd === 'stop') {
      await deps.db.telegramAccount.update({ where: { id: account.id }, data: { reportsEnabled: false } });
      await reply('⏸ Automatic reports paused. /report still works. Send /resume to start them again.');
      return { handled: true };
    }
    if (cmd === 'resume') {
      await deps.db.telegramAccount.update({ where: { id: account.id }, data: { reportsEnabled: true } });
      await reply('▶️ Automatic reports are on again.');
      return { handled: true };
    }
    if (cmd === 'disconnect' || cmd === 'unlink') {
      await deps.db.telegramAccount.delete({ where: { id: account.id } });
      await reply('Disconnected. You will not receive any more reports here.');
      return { handled: true };
    }
    await reply(HELP);
    return { handled: true };
  } catch (e: any) {
    log.error(`Telegram command failed: ${e?.message || e}`);
    try { await reply('Sorry, something went wrong. Please try again in a minute.'); } catch { /* ignore */ }
    return { handled: true, error: true };
  }
}

// ---------------------------------------------------------------- scheduled send (cron)

export type ScheduleResult = {
  businessDay: string; monthly: string | null;
  shops: number; sent: number; skipped: number; failed: number;
  failures: { shopId: string; userId: string; kind: string; error: string }[];
};

/** Claims one delivery so a repeated run never sends twice. Returns false if already sent / in progress. */
async function claim(db: Db, key: { shopId: string; userId: string; kind: string; periodKey: string }, chatId: string) {
  try {
    await db.telegramReportDelivery.create({ data: { ...key, chatId, status: 'SENDING' } });
    return true;
  } catch (e: any) {
    if (e?.code !== 'P2002') throw e;
  }
  const ex = await db.telegramReportDelivery.findUnique({ where: { shopId_userId_kind_periodKey: key } });
  if (!ex || ex.status === 'SENT') return false;
  // updatedAt is written with the real clock, so staleness is judged with the real clock too (not the report's `now`).
  if (ex.status === 'SENDING' && Date.now() - new Date(ex.updatedAt).getTime() < STALE_SENDING_MS) return false;
  const r = await db.telegramReportDelivery.updateMany({ where: { id: ex.id, status: ex.status, updatedAt: ex.updatedAt }, data: { status: 'SENDING', error: null, chatId } });
  return r.count === 1;
}

/**
 * Sends the daily report for the business day that just closed (and the monthly report when that
 * day is the last of the month) to every linked OWNER/ADMIN, or to the shop group only for shops
 * with group reports on. Safe to run more than once.
 * `day` re-sends a specific business day (only to recipients who did not get it yet).
 */
export async function runScheduledReports(deps: { db: Db; api: TelegramApi; now?: Date; log?: Log; day?: LocalDate }): Promise<ScheduleResult> {
  const now = deps.now || new Date();
  const log = deps.log || console;
  const day = deps.day || lastClosedBusinessDay(now);
  const jobs: ReportPeriod[] = [dailyPeriod(day, now)];
  if (isLastDayOfMonth(day)) jobs.push(monthlyPeriod(day.y, day.m, now));

  type Recipient = { chatId: string; userId: string; threadId?: number };
  const byShop = new Map<string, Recipient[]>();

  // Shops that send to their group: the group is the only recipient.
  const groupShops = await deps.db.shop.findMany({
    where: { groupReportsEnabled: true, isDemo: false, deletedAt: null, NOT: { status: 'LOCKED' } },
    select: { id: true, groupReportsEnabled: true, telegramChatId: true, reportTopicId: true },
  });
  const groupOnly = new Set<string>();
  for (const s of groupShops) {
    const target = groupTargetOf(s);
    if (!target) continue; // switch on but no group chat id yet: personal chats as before
    groupOnly.add(s.id);
    byShop.set(s.id, [{ chatId: target.chatId, userId: GROUP_RECIPIENT, threadId: target.threadId }]);
  }

  const accounts = await deps.db.telegramAccount.findMany({ where: { reportsEnabled: true }, select: { userId: true, chatId: true } });
  for (const a of accounts) {
    for (const shop of await adminShopsOf(deps.db, a.userId)) {
      if (shop.isDemo || groupOnly.has(shop.id)) continue;
      const list = byShop.get(shop.id) || [];
      list.push({ chatId: a.chatId, userId: a.userId });
      byShop.set(shop.id, list);
    }
  }

  const result: ScheduleResult = { businessDay: jobs[0].key, monthly: jobs[1]?.key || null, shops: byShop.size, sent: 0, skipped: 0, failed: 0, failures: [] };
  for (const [shopId, recipients] of byShop) {
    for (const period of jobs) {
      let prepared: Prepared | null = null;
      for (const rcp of recipients) {
        const key = { shopId, userId: rcp.userId, kind: period.kind, periodKey: period.key };
        try {
          if (!(await claim(deps.db, key, rcp.chatId))) { result.skipped++; continue; }
          prepared ??= prepareReport(await buildShopReport(deps.db, shopId, period, now), log);
          const r = await deliverReport(deps.api, rcp.chatId, prepared, rcp.threadId);
          await deps.db.telegramReportDelivery.update({ where: { shopId_userId_kind_periodKey: key }, data: r.ok ? { status: 'SENT', error: null } : { status: 'FAILED', error: r.error || 'failed' } });
          if (r.ok) result.sent++;
          else { result.failed++; result.failures.push({ ...key, kind: period.kind, error: r.error || 'failed' }); }
        } catch (e: any) {
          const error = String(e?.message || e).slice(0, 300);
          result.failed++; result.failures.push({ shopId, userId: rcp.userId, kind: period.kind, error });
          log.error(`Scheduled ${period.kind} report failed for shop ${shopId}: ${error}`);
          try { await deps.db.telegramReportDelivery.updateMany({ where: key, data: { status: 'FAILED', error } }); } catch { /* ignore */ }
        }
      }
    }
  }
  return result;
}
