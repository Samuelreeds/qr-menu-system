// src/app/api/desktop/bootstrap/route.ts
// Cloud endpoint used ONLY by the Electron main process during desktop first-run
// setup ("purpose: setup"), when linking a local-only install ("purpose: link"), or
// when (re)connecting an installed device to cloud order sync ("purpose: device").
// With requestDeviceToken: true (or purpose "device") a revocable device token for
// background order sync is issued once; only its hash is stored in the cloud.
//
// Security:
// - Credentials are verified with the same function NextAuth uses (lockout included).
// - Only OWNER/ADMIN members of a shop may proceed; superadmins are refused.
// - Data is scoped to ONE shop the caller is a verified member of (tenant isolation).
// - The response never contains password hashes, reset tokens, other staff, or orders.
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyCredentials, AuthServiceUnavailable } from '@/lib/auth/verify-credentials';
import { isDeviceAdminRole } from '@/lib/auth/shop-roles';
import { issueDeviceToken } from '@/lib/desktop-sync/device-auth';

export const dynamic = 'force-dynamic';

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: Request) {
  try {
    return await handleBootstrap(req);
  } catch (err) {
    console.error('Desktop bootstrap error:', err);
    return json({ success: false, error: 'Scandine cloud is temporarily unavailable. Please try again.' }, 503);
  }
}

async function handleBootstrap(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ success: false, error: 'Invalid request body' }, 400);
  }

  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const requestedShopId = typeof body?.shopId === 'string' && body.shopId ? body.shopId : null;
  const purpose = body?.purpose === 'link' ? 'link' : body?.purpose === 'device' ? 'device' : 'setup';
  const wantsDeviceToken = purpose === 'device' || body?.requestDeviceToken === true;
  // reconnecting a device always names the shop it is linked to
  if (purpose === 'device' && !requestedShopId) return json({ success: false, error: 'Shop is required.' }, 400);

  // 1. Verify credentials (shared policy with web login)
  let user;
  try {
    user = await verifyCredentials(email, password);
  } catch (err: any) {
    // Never leak internal/DB errors; only auth messages from verifyCredentials reach the client
    if (err instanceof AuthServiceUnavailable || String(err?.name || '').startsWith('PrismaClient')) {
      console.error('Desktop bootstrap DB error:', err);
      return json({ success: false, error: 'Scandine cloud is temporarily unavailable. Please try again.' }, 503);
    }
    return json({ success: false, error: err?.message || 'Invalid credentials' }, 401);
  }

  if (user.isSuperAdmin) {
    return json({ success: false, error: 'Superadmin accounts cannot be used to set up a desktop POS.' }, 403);
  }

  // 2. Shops this user may administer (OWNER/ADMIN only, active shops only)
  const memberships = await prisma.shopUser.findMany({
    where: { userId: user.id },
    include: { shop: { select: { id: true, name: true, status: true, deletedAt: true } } },
  });
  const eligible = memberships.filter(
    (m) => isDeviceAdminRole(m.role) && m.shop && !m.shop.deletedAt && m.shop.status !== 'LOCKED'
  );

  if (eligible.length === 0) {
    return json({ success: false, error: 'Only a shop OWNER or ADMIN can set up or link this device.' }, 403);
  }

  let membership = eligible[0];
  if (requestedShopId) {
    const match = eligible.find((m) => m.shopId === requestedShopId);
    if (!match) {
      return json({ success: false, error: 'You are not an owner or admin of the selected shop.' }, 403);
    }
    membership = match;
  } else if (eligible.length > 1) {
    return json({
      success: true,
      needsShopSelection: true,
      shops: eligible.map((m) => ({ id: m.shop.id, name: m.shop.name })),
    });
  }

  const shopId = membership.shopId;
  const account = { id: user.id, email: user.email, role: user.role, isSuperAdmin: false, createdBy: user.createdBy };
  const shopUser = { id: membership.id, userId: membership.userId, shopId, role: membership.role, createdAt: membership.createdAt };

  const deviceToken = wantsDeviceToken ? (await issueDeviceToken(prisma, shopId, user.id, body?.deviceName)).token : undefined;

  // Linking / connecting only needs the verified identity, never data.
  if (purpose === 'link' || purpose === 'device') {
    return json({ success: true, data: { account, shopUser, shop: { id: shopId, name: membership.shop.name }, deviceToken } });
  }

  // 3. Shop-scoped snapshot (no orders / transactions / other users)
  const [shop, settings, categories, products, toppings, ingredients] = await Promise.all([
    prisma.shop.findUnique({ where: { id: shopId } }),
    prisma.shopSettings.findUnique({ where: { shopId } }),
    prisma.category.findMany({ where: { shopId } }),
    prisma.product.findMany({ where: { shopId, deletedAt: null }, include: { variants: true, ingredients: true } }),
    prisma.topping.findMany({ where: { shopId } }),
    prisma.ingredient.findMany({ where: { shopId } }),
  ]);

  if (!shop) {
    return json({ success: false, error: 'Shop not found.' }, 404);
  }

  return json({
    success: true,
    data: { account, shopUser, shop, settings, categories, products, toppings, ingredients, deviceToken },
  });
}
