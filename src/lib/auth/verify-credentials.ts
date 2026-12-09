// src/lib/auth/verify-credentials.ts
// Single source of truth for cloud email/password verification.
// Used by NextAuth (web login) and by the desktop bootstrap endpoint, so both
// share the same lockout / failed-attempt policy. Throws Error(message) on failure.
import { prisma } from '@/lib/prisma';
import bcrypt from 'bcrypt';
import { isExpiredDemo } from '@/lib/demo';

// A sign-in refusal whose message is meant for the user (wrong password, lockout, ...).
export class AuthFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthFailure';
  }
}

// The database could not be reached or failed. Its own message is never shown to the user.
export class AuthServiceUnavailable extends Error {
  constructor() {
    super('Sign-in is temporarily unavailable. Please try again in a moment.');
    this.name = 'AuthServiceUnavailable';
  }
}

export async function verifyCredentials(email: string | undefined, password: string | undefined) {
  try {
    return await checkCredentials(email, password);
  } catch (error) {
    if (error instanceof AuthFailure) throw error;
    console.error('Sign-in failed with an unexpected error', error);
    throw new AuthServiceUnavailable();
  }
}

async function checkCredentials(email: string | undefined, password: string | undefined) {
  if (!email || !password) {
    throw new AuthFailure("Missing credentials");
  }

  const user = await prisma.user.findUnique({
    where: { email },
    include: { shopUsers: { include: { shop: { select: { isDemo: true, expiresAt: true } } } } } // Crucial for multi-tenant mapping
  });

  if (!user) {
    throw new AuthFailure("Invalid credentials");
  }

  // 0. DEMO ACCOUNTS LAST 24 HOURS
  if (user.shopUsers.length > 0 && user.shopUsers.every((su) => isExpiredDemo(su.shop))) {
    throw new AuthFailure("This demo has ended. Start a new demo from the homepage.");
  }

  // 1. CHECK LOCKOUT STATUS
  if (user.lockoutUntil && user.lockoutUntil > new Date()) {
    const now = new Date();
    const diff = user.lockoutUntil.getTime() - now.getTime();
    const minutesLeft = Math.ceil(diff / 60000);
    throw new AuthFailure(`Locked out. Try again in ${minutesLeft} minute(s).`);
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
      throw new AuthFailure(`Too many attempts. Locked for ${minutes} minute(s).`);
    } else {
      const remaining = 4 - newAttempts;
      throw new AuthFailure(`Invalid password. ${remaining} attempts remaining.`);
    }
  }

  // 3. SUCCESS: RESET FAILURES
  await prisma.user.update({
    where: { id: user.id },
    data: { failedAttempts: 0, lockoutUntil: null }
  });

  return user;
}
