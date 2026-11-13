// src/lib/auth/shop-roles.ts
// Shop-level roles (ShopUser.role) allowed to set up / link a desktop POS
// and to download a shop's master sync payload. Staff are never allowed.
export const DEVICE_ADMIN_ROLES = ['OWNER', 'ADMIN'] as const;

export function isDeviceAdminRole(role: string | null | undefined): boolean {
  return !!role && (DEVICE_ADMIN_ROLES as readonly string[]).includes(role.toUpperCase());
}
