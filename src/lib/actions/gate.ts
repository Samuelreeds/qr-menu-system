// src/lib/actions/gate.ts
// Ordering from the gate QR: the customer's order and status (public), and the owner's switch.
'use server'

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getShopLimitsAndFeatures } from '@/lib/shop-guard';
import { placeGateOrder, readGateOrderStatus } from '@/lib/gate-orders';
import { notifyGateOrder } from '@/lib/gate-telegram';
import { getActiveShopId } from './_shared';
import { checkIsAdmin } from './auth';

async function gateFeatures(shopId: string) {
  const limits: any = await getShopLimitsAndFeatures(shopId);
  return { orderFromGate: !!limits?.featOrderFromTable, campaignDiscounts: !!limits?.featCampaign };
}

/** Public: a customer sends their order from the gate page. */
export async function submitGateOrder(input: { slug: string; items: unknown; phone: unknown }) {
  try {
    const res = await placeGateOrder(prisma, input, { features: gateFeatures });
    if (!res.success) return res;
    revalidatePath('/admin');
    // Telegram alert after the reply, so the customer does not wait for it
    after(() => notifyGateOrder(res.shopId, { orderNumber: res.orderNumber, phone: res.phone, total: res.total, createdAt: res.createdAt, items: res.items }));
    // only what the customer's phone needs
    return { success: true as const, orderId: res.orderId, orderNumber: res.orderNumber, token: res.token, shopSlug: res.shopSlug, total: res.total };
  } catch (error) {
    console.error('Gate order failed', error);
    return { success: false as const, code: 'SERVER_ERROR', error: 'Your order could not be sent. Please try again or order at the window.' };
  }
}

/** Public: the status of one gate order, for the customer's phone (needs the order's token). */
export async function getGateOrderStatus(orderId: string, token: string) {
  try {
    return await readGateOrderStatus(prisma, orderId, token);
  } catch (error) {
    console.error('Gate order status failed', error);
    return null;
  }
}

/** Owner/admin: whether the shop's plan allows gate ordering, and whether it is switched on. */
export async function getGateOrderingState() {
  if (!(await checkIsAdmin())) return { allowed: false, enabled: false };
  const shopId = await getActiveShopId();
  if (!shopId) return { allowed: false, enabled: false };
  const [features, settings] = await Promise.all([
    gateFeatures(shopId),
    prisma.shopSettings.findUnique({ where: { shopId }, select: { gateOrderEnabled: true } }),
  ]);
  return { allowed: features.orderFromGate, enabled: features.orderFromGate && !!settings?.gateOrderEnabled };
}

/** Any signed-in member of the shop: its newest gate order (the admin page checks it to show new orders). */
export async function getLatestGateOrder() {
  const shopId = await getActiveShopId(); // null unless signed in
  if (!shopId) return null;
  const o = await prisma.order.findFirst({
    where: { shopId, source: 'GATE' },
    orderBy: { createdAt: 'desc' },
    select: { id: true, orderNumber: true, createdAt: true },
  });
  return o ? { id: o.id, orderNumber: o.orderNumber, createdAt: o.createdAt.toISOString() } : null;
}

/** Owner/admin: turn ordering from the gate on or off. */
export async function setGateOrdering(enabled: boolean) {
  if (!(await checkIsAdmin())) return { success: false, error: 'Unauthorized' };
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: 'Unauthorized' };
  if (enabled && !(await gateFeatures(shopId)).orderFromGate) {
    return { success: false, error: 'Ordering from the gate is not included in your plan.' };
  }
  try {
    const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { name: true, slug: true } });
    await prisma.shopSettings.upsert({
      where: { shopId },
      update: { gateOrderEnabled: !!enabled },
      create: { shopId, name: shop?.name || 'Shop', gateOrderEnabled: !!enabled },
    });
    revalidatePath('/admin');
    if (shop?.slug) revalidatePath(`/${shop.slug}/gate`);
    return { success: true, enabled: !!enabled };
  } catch (error) {
    console.error('Could not change gate ordering', error);
    return { success: false, error: 'Could not save the setting. Please try again.' };
  }
}
