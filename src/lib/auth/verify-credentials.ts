// src/lib/auth/verify-credentials.ts
// Single source of truth for cloud email/password verification.
// Used by NextAuth (web login) and by the desktop bootstrap endpoint, so both
// share the same lockout / failed-attempt policy. Throws Error(message) on failure.
import { prisma } from '@/lib/prisma';
import bcrypt from 'bcrypt';
import { isExpiredDemo } from '@/lib/demo';

export async function verifyCredentials(email: string | undefined, password: string | undefined) {
  if (!email || !password) {
    throw new Error("Missing credentials");
  }

  const user = await prisma.user.findUnique({
    where: { email },
    include: { shopUsers: { include: { shop: { select: { isDemo: true, expiresAt: true } } } } } // Crucial for multi-tenant mapping
  });

  if (!user) {
    throw new Error("Invalid credentials");
  }

  // 0. DEMO ACCOUNTS LAST 24 HOURS
  if (user.shopUsers.length > 0 && user.shopUsers.every((su) => isExpiredDemo(su.shop))) {
    throw new Error("This demo has ended. Start a new demo from the homepage.");
  }

  // 1. CHECK LOCKOUT STATUS
  if (user.lockoutUntil && user.lockoutUntil > new Date()) {
    const now = new Date();
    const diff = user.lockoutUntil.getTime() - now.getTime();
    const minutesLeft = Math.ceil(diff / 60000);
    throw new Error(`Locked out. Try again in ${minutesLeft} minute(s).`);
  }

  const isPasswordValid = await bcrypt.compare(password, user.password);

  // 2. HANDLE INVALID PASSWORD (PENALTY LOGIC)
  if (!isPasswordValid) {
    const newAttempts = user.failedAttempts + 1;
    let newLockout = null;

    if (newAttempts >= 4) {
      const penaltyMinutes = Math.pow(2, newAttempts - 4);
      newLockout = new Date(Date.now() + penaltyMinutes * 60000);
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedAttempts: newAttempts,
        lockoutUntil: newLockout
      }
    });

    if (newLockout) {
      const minutes = Math.pow(2, newAttempts - 4);
      throw new Error(`Too many attempts. Locked for ${minutes} minute(s).`);
    } else {
      const remaining = 4 - newAttempts;
      throw new Error(`Invalid password. ${remaining} attempts remaining.`);
    }
  }

  // 3. SUCCESS: RESET FAILURES
  await prisma.user.update({
    where: { id: user.id },
    data: { failedAttempts: 0, lockoutUntil: null }
  });

  return user;
}
