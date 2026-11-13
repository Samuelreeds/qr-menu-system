// src/lib/desktop-sync/device-auth.ts
// Desktop POS device tokens (Phase 3 cloud sync).
// - A token is 32 random bytes (base64url) prefixed "sdt_". Only its SHA-256 hash is stored.
// - A token belongs to exactly ONE shop; the shop is always taken from the token,
//   never from the request body.
// - Every request re-checks: token not revoked, shop active, and the user who
//   connected the device is still an OWNER/ADMIN of that shop.
import crypto from 'node:crypto';
import { isDeviceAdminRole } from '@/lib/auth/shop-roles';

export type DeviceContext = { deviceId: string; shopId: string; userId: string };
export type DeviceAuthResult = { ok: true; ctx: DeviceContext } | { ok: false; status: number; code: string; error: string };

const TOKEN_RE = /^sdt_[A-Za-z0-9_-]{43}$/;
const LAST_SEEN_THROTTLE_MS = 60_000;

export const generateDeviceToken = () => `sdt_${crypto.randomBytes(32).toString('base64url')}`;
export const hashDeviceToken = (token: string) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

export const sanitizeDeviceName = (name: unknown) => {
  const s = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) : '';
  return s || 'Desktop POS';
};

/** Creates a device row for (shop, user) and returns the raw token ONCE. */
export async function issueDeviceToken(prisma: any, shopId: string, userId: string, name?: unknown) {
  const token = generateDeviceToken();
  const device = await prisma.desktopDevice.create({
    data: { shopId, userId, name: sanitizeDeviceName(name), tokenHash: hashDeviceToken(token) },
    select: { id: true },
  });
  return { token, deviceId: device.id };
}

const deny = (status: number, code: string, error: string): DeviceAuthResult => ({ ok: false, status, code, error });

export async function authenticateDevice(prisma: any, authorization: string | null | undefined): Promise<DeviceAuthResult> {
  const m = /^Bearer\s+(\S+)$/i.exec(authorization || '');
  if (!m || !TOKEN_RE.test(m[1])) return deny(401, 'AUTH_REQUIRED', 'Device is not connected to Scandine cloud.');
  const device = await prisma.desktopDevice.findUnique({
    where: { tokenHash: hashDeviceToken(m[1]) },
    include: { shop: { select: { id: true, status: true, deletedAt: true } } },
  });
  if (!device) return deny(401, 'AUTH_INVALID', 'Device token is not valid. Reconnect this device.');
  if (device.revokedAt) return deny(401, 'AUTH_REVOKED', 'This device was disconnected from Scandine cloud. Reconnect this device.');
  if (!device.shop || device.shop.deletedAt) return deny(403, 'SHOP_UNAVAILABLE', 'The shop for this device no longer exists.');
  if (device.shop.status === 'LOCKED') return deny(403, 'SHOP_LOCKED', 'The shop for this device is locked.');
  const membership = await prisma.shopUser.findFirst({ where: { userId: device.userId, shopId: device.shopId }, select: { role: true } });
  if (!membership || !isDeviceAdminRole(membership.role)) {
    return deny(403, 'AUTH_ROLE', 'The account that connected this device is no longer an owner or admin of the shop. Reconnect this device.');
  }
  if (!device.lastSeenAt || Date.now() - new Date(device.lastSeenAt).getTime() > LAST_SEEN_THROTTLE_MS) {
    await prisma.desktopDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  }
  return { ok: true, ctx: { deviceId: device.id, shopId: device.shopId, userId: device.userId } };
}
