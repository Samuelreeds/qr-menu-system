// src/lib/gate-telegram.ts
// Posts a new gate order to the shop's Telegram group (the same group as "Call staff"), in the
// "New order" topic when the owner set one in Settings. Uses the plan's Telegram alerts feature.
// Never throws: a Telegram problem must not fail the customer's order.
import 'server-only';
import { prisma } from '@/lib/prisma';
import { getShopLimitsAndFeatures } from '@/lib/shop-guard';
import { gateOrderMessage, type GateOrderSummary } from '@/lib/gate-orders';

export async function notifyGateOrder(shopId: string, o: GateOrderSummary): Promise<void> {
  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) return;
    const [limits, shop] = await Promise.all([
      getShopLimitsAndFeatures(shopId) as Promise<any>,
      prisma.shop.findUnique({ where: { id: shopId }, select: { name: true, telegramChatId: true, newOrderTopicId: true, telegramNotificationsEnabled: true, settings: { select: { name: true } } } }),
    ]);
    if (!limits?.featAlertBarista || !shop?.telegramChatId || shop.telegramNotificationsEnabled === false) return;

    const payload: Record<string, unknown> = {
      chat_id: shop.telegramChatId,
      text: gateOrderMessage(shop.settings?.name || shop.name, o),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    };
    const topic = Number(shop.newOrderTopicId);
    if (shop.newOrderTopicId && Number.isInteger(topic) && topic > 0) payload.message_thread_id = topic;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: ctrl.signal,
      });
      if (!res.ok) console.error('Gate order Telegram alert failed', res.status, (await res.text().catch(() => '')).slice(0, 300));
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    console.error('Gate order Telegram alert failed', error);
  }
}
