'use server';
// Admin-page actions for Telegram reports. Only OWNER/ADMIN of the active shop may use them.
// A report goes to the signed-in user's own linked Telegram chat, or to the shop's group chat
// (the Telegram Chat ID set in Settings → Notifications) for the group functions.
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { prisma } from '@/lib/prisma';
import { isDeviceAdminRole } from '@/lib/auth/shop-roles';
import { createLinkCode, groupTargetOf, parseTopicId, sendShopReport } from '@/lib/telegram-reports/service';
import { periodFromChoice } from '@/lib/telegram-reports/period';
import { defaultTelegramApi, reportBotToken } from '@/lib/telegram-reports/telegram';

async function currentAdmin() {
  const session: any = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return null;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, shopUsers: { select: { shopId: true, role: true } } } });
  if (!user) return null;
  const shopId = session.user.shopId || user.shopUsers[0]?.shopId;
  const membership = user.shopUsers.find((m) => m.shopId === shopId);
  if (!shopId || !membership || !isDeviceAdminRole(membership.role)) return null;
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { status: true, deletedAt: true } });
  if (!shop || shop.status === 'LOCKED' || shop.deletedAt) return null;
  return { userId: user.id, shopId };
}

export async function getMyTelegramReportStatus() {
  const me = await currentAdmin();
  if (!me) return { canUse: false as const };
  const account = await prisma.telegramAccount.findUnique({ where: { userId: me.userId }, select: { username: true, firstName: true, reportsEnabled: true } });
  const shop = await prisma.shop.findUnique({ where: { id: me.shopId }, select: { groupReportsEnabled: true, telegramChatId: true } });
  return {
    canUse: true as const,
    groupReports: !!(shop?.groupReportsEnabled && shop.telegramChatId?.trim()),
    botConfigured: !!reportBotToken(),
    linked: !!account,
    name: account ? (account.username ? `@${account.username}` : account.firstName || 'your Telegram') : null,
    reportsEnabled: account?.reportsEnabled ?? false,
  };
}

export async function startTelegramLink(): Promise<{ url?: string; error?: string }> {
  const me = await currentAdmin();
  if (!me) return { error: 'Only the shop owner or an admin can connect Telegram reports.' };
  if (!reportBotToken()) return { error: 'The Telegram bot is not set up on the server yet.' };
  const bot = await defaultTelegramApi().getBotUsername();
  if (!bot) return { error: 'Could not reach the Telegram bot. Please try again.' };
  const code = await createLinkCode(prisma, me.userId);
  return { url: `https://t.me/${bot}?start=${code}` };
}

export async function setMyTelegramReports(enabled: boolean): Promise<{ success: boolean; error?: string }> {
  const me = await currentAdmin();
  if (!me) return { success: false, error: 'Unauthorized' };
  const r = await prisma.telegramAccount.updateMany({ where: { userId: me.userId }, data: { reportsEnabled: !!enabled } });
  return r.count ? { success: true } : { success: false, error: 'Telegram is not connected.' };
}

export async function disconnectMyTelegram(): Promise<{ success: boolean; error?: string }> {
  const me = await currentAdmin();
  if (!me) return { success: false, error: 'Unauthorized' };
  await prisma.telegramAccount.deleteMany({ where: { userId: me.userId } });
  return { success: true };
}

export async function sendReportToMyTelegram(input: { type: string; start?: string; end?: string }): Promise<{ success: boolean; error?: string }> {
  const me = await currentAdmin();
  if (!me) return { success: false, error: 'Only the shop owner or an admin can send reports.' };
  const account = await prisma.telegramAccount.findUnique({ where: { userId: me.userId }, select: { chatId: true } });
  if (!account) return { success: false, error: 'Connect your Telegram first.' };
  const { period, error } = periodFromChoice(String(input?.type || ''), input?.start, input?.end, new Date());
  if (!period) return { success: false, error: error || 'Invalid period.' };
  try {
    const r = await sendShopReport({ db: prisma, api: defaultTelegramApi() }, me.shopId, period, account.chatId);
    if (r.ok) return { success: true };
    return { success: false, error: (r as any).blocked ? 'Telegram refused: open the bot and press Start, then try again.' : 'Telegram did not accept the message. Please try again.' };
  } catch (e) {
    console.error('sendReportToMyTelegram failed:', e);
    return { success: false, error: 'Could not build the report. Please try again.' };
  }
}

// ---------------------------------------------------------------- shop group reports

export async function getGroupReportSettings() {
  const me = await currentAdmin();
  if (!me) return { canUse: false as const };
  const shop = await prisma.shop.findUnique({ where: { id: me.shopId }, select: { groupReportsEnabled: true, reportTopicId: true, telegramChatId: true } });
  return {
    canUse: true as const,
    botConfigured: !!reportBotToken(),
    hasGroup: !!shop?.telegramChatId?.trim(),
    enabled: !!shop?.groupReportsEnabled,
    topicId: shop?.reportTopicId || '',
  };
}

/** Owner/admin switch: scheduled reports go to the shop group only. */
export async function setGroupReports(input: { enabled: boolean; topicId?: string }): Promise<{ success: boolean; error?: string }> {
  const me = await currentAdmin();
  if (!me) return { success: false, error: 'Only the shop owner or an admin can change this.' };
  const raw = String(input?.topicId ?? '').trim();
  if (raw && !parseTopicId(raw)) return { success: false, error: 'The topic ID must be a number, or leave it empty.' };
  if (input.enabled) {
    const shop = await prisma.shop.findUnique({ where: { id: me.shopId }, select: { telegramChatId: true } });
    if (!shop?.telegramChatId?.trim()) return { success: false, error: 'Add the group\'s Telegram Chat ID in Settings → Notifications first.' };
  }
  await prisma.shop.update({ where: { id: me.shopId }, data: { groupReportsEnabled: !!input.enabled, reportTopicId: raw || null } });
  return { success: true };
}

/** Sends a report to the shop group now (to check the bot can post there). */
export async function sendReportToGroup(input: { type: string; start?: string; end?: string }): Promise<{ success: boolean; error?: string }> {
  const me = await currentAdmin();
  if (!me) return { success: false, error: 'Only the shop owner or an admin can send reports.' };
  const shop = await prisma.shop.findUnique({ where: { id: me.shopId }, select: { groupReportsEnabled: true, telegramChatId: true, reportTopicId: true } });
  const target = shop ? groupTargetOf({ ...shop, groupReportsEnabled: true }) : null;
  if (!target) return { success: false, error: 'Add the group\'s Telegram Chat ID in Settings → Notifications first.' };
  const { period, error } = periodFromChoice(String(input?.type || ''), input?.start, input?.end, new Date());
  if (!period) return { success: false, error: error || 'Invalid period.' };
  try {
    const r = await sendShopReport({ db: prisma, api: defaultTelegramApi() }, me.shopId, period, target.chatId, target.threadId);
    if (r.ok) return { success: true };
    return { success: false, error: `Telegram refused: ${r.error || 'unknown error'}. Make sure the reports bot is a member of the group (and the topic ID is right).` };
  } catch (e) {
    console.error('sendReportToGroup failed:', e);
    return { success: false, error: 'Could not build the report. Please try again.' };
  }
}
