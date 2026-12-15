// src/lib/actions/gate.ts
// Ordering from the gate QR: the customer's order and status (public), and the owner's switch.
'use server'

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getShopLimitsAndFeatures } from '@/lib/shop-guard';
import { placeGateOrder, readGateOrderStatus } from '@/lib/gate-orders';
import { notifyGateOrder } from '@/lib/gate-telegram';
import { loadShopPromotions } from '@/lib/promotions-server';
import { getActiveShopId } from './_shared';
import { checkIsAdmin } from './auth';

async function gateFeatures(shopId: string) {
  const limits: any = await getShopLimitsAndFeatures(shopId);
  return { orderFromGate: !!limits?.featOrderFromTable, campaignDiscounts: !!limits?.featCampaign };
}

/** Public: a customer sends their order from the gate page (phone) or a table QR (tableId). */
export async function submitGateOrder(input: { slug: string; items: unknown; phone?: unknown; tableId?: unknown }) {
  try {
    // the plan check is done by gateFeatures (campaignDiscounts), so the loader skips it
    const res = await placeGateOrder(prisma, input, { features: gateFeatures, promotions: (shopId) => loadShopPromotions(shopId, { checkPlan: false }) });
    if (!res.success) return res;
    revalidatePath('/admin');
    // Telegram alert after the reply, so the customer does not wait for it
    after(() => notifyGateOrder(res.shopId, { orderNumber: res.orderNumber, phone: res.phone, tableLabel: res.tableLabel, total: res.total, createdAt: res.createdAt, items: res.items }));
    // only what the customer's phone needs
    return { success: true as const, orderId: res.orderId, orderNumber: res.orderNumber, token: res.token, shopSlug: res.shopSlug, total: res.total, discount: res.discount, deals: res.deals };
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

/** Owner/admin: whether the plan allows ordering from the gate / tables, and whether each is switched on. */
export async function getGateOrderingState() {
  const off = { allowed: false, enabled: false, tableEnabled: false };
  if (!(await checkIsAdmin())) return off;
  const shopId = await getActiveShopId();
  if (!shopId) return off;
  const [features, settings] = await Promise.all([
    gateFeatures(shopId),
    prisma.shopSettings.findUnique({ where: { shopId }, select: { gateOrderEnabled: true, tableOrderEnabled: true } }),
  ]);
  return {
    allowed: features.orderFromGate,
    enabled: features.orderFromGate && !!settings?.gateOrderEnabled,
    tableEnabled: features.orderFromGate && !!settings?.tableOrderEnabled,
  };
}

/** Any signed-in member of the shop: its newest gate or table-QR order (the admin page checks it to show new orders). */
export async function getLatestGateOrder() {
  const shopId = await getActiveShopId(); // null unless signed in
  if (!shopId) return null;
  const o = await prisma.order.findFirst({
    where: { shopId, source: { in: ['GATE', 'TABLE'] } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, orderNumber: true, createdAt: true, source: true, tableNumber: true },
  });
  return o ? { id: o.id, orderNumber: o.orderNumber, createdAt: o.createdAt.toISOString(), tableLabel: o.source === 'TABLE' ? o.tableNumber : null } : null;
}

/** Owner/admin: turn ordering from table QR codes on or off. */
export async function setTableOrdering(enabled: boolean) {
  if (!(await checkIsAdmin())) return { success: false, error: 'Unauthorized' };
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: 'Unauthorized' };
  if (enabled && !(await gateFeatures(shopId)).orderFromGate) {
    return { success: false, error: 'Ordering from the table is not included in your plan.' };
  }
  try {
    const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { name: true, slug: true } });
    await prisma.shopSettings.upsert({
      where: { shopId },
      update: { tableOrderEnabled: !!enabled },
      create: { shopId, name: shop?.name || 'Shop', tableOrderEnabled: !!enabled },
    });
    revalidatePath('/admin');
    if (shop?.slug) revalidatePath(`/${shop.slug}`);
    return { success: true, enabled: !!enabled };
  } catch (error) {
    console.error('Could not change table ordering', error);
    return { success: false, error: 'Could not save the setting. Please try again.' };
  }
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
