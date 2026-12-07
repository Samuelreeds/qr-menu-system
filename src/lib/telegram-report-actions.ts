'use server';
// Admin-page actions for Telegram reports. Only OWNER/ADMIN of the active shop may use them,
// and a report is only ever sent to the signed-in user's own linked Telegram chat.
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { prisma } from '@/lib/prisma';
import { isDeviceAdminRole } from '@/lib/auth/shop-roles';
import { createLinkCode, sendShopReport } from '@/lib/telegram-reports/service';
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
  return {
    canUse: true as const,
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
