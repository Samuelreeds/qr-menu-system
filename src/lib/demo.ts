// src/lib/demo.ts
// Demo ("test") accounts from the homepage's "Live Admin Demo" button.
// A demo shop and its user live for DEMO_LIFETIME_MS. After that the shop is closed
// everywhere (login, admin, public menu) and purgeExpiredDemos() deletes it for good.
// Safe to import from client code: no server-only dependencies here.

export const DEMO_LIFETIME_MS = 24 * 60 * 60 * 1000; // 24 hours

export function isExpiredDemo(shop: { isDemo?: boolean | null; expiresAt?: Date | string | null } | null | undefined): boolean {
  if (!shop?.isDemo || !shop.expiresAt) return false;
  return new Date(shop.expiresAt).getTime() <= Date.now();
}
