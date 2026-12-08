// src/lib/actions/auth.ts
// Who is signed in: superadmin and shop-admin checks.
'use server'

import { prisma } from '@/lib/prisma';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';

export async function verifySuperAdmin() {
  const session = await getServerSession(authOptions);
  
  if ((session as any)?.user?.isSuperAdmin || (session as any)?.user?.role === 'SUPERADMIN') {
    return {
      id: (session as any).user?.id,
      email: session?.user?.email,
      role: (session as any).user?.role,
      isSuperAdmin: (session as any).user?.isSuperAdmin
    };
  }

  if (!session?.user?.email) return null;

  const user = await prisma.user.findUnique({
    where: { email: session.user.email }
  });

  if (!user) return null;
  
  if (user.role === 'SUPERADMIN' || user.isSuperAdmin) {
    return user;
  }
  
  return null;
}

export async function checkIsAdmin() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) return false;
  
  const user = await prisma.user.findUnique({ 
    where: { email: session.user.email },
    include: { shopUsers: true } 
  });
  
  if (!user) return false;
  if (user.isSuperAdmin || user.role === 'SUPERADMIN') return true;
  if (user.role === 'admin') return true;
  
  if (user.shopUsers.some(su => su.role === 'OWNER' || su.role === 'admin')) return true;
  
  return false;
}
