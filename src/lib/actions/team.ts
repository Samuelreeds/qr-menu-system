// src/lib/actions/team.ts
// Shop staff accounts and their activity.
'use server'

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import bcrypt from 'bcrypt';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { getActiveShopId } from './_shared';
import { checkIsAdmin } from './auth';

export async function getTeamMembers() {
  if (!(await checkIsAdmin())) return { success: false, data: [] };
  
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, data: [] };

  const members = await prisma.shopUser.findMany({
    where: { shopId },
    include: { user: true }
  });

  return {
    success: true,
    data: members.map(m => ({
      id: m.user.id,
      email: m.user.email,
      role: m.user.role || 'staff',
      createdAt: m.createdAt
    }))
  };
}

export async function createTeamMember(formData: FormData) {
  if (!(await checkIsAdmin())) return { success: false, error: "Unauthorized. Admin access required." };
  
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "No active shop." };
  
  const session = await getServerSession(authOptions);
  const currentUser = await prisma.user.findUnique({ where: { email: session!.user!.email! } });
  
  const email = formData.get('email') as string;
  const password = formData.get('password') as string;
  const role = formData.get('role') as string; // 'admin' | 'staff'
  
  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) return { success: false, error: "Email already in use." };
  
  const hashedPassword = await bcrypt.hash(password, 10);
  
  try {
    await prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email,
          password: hashedPassword,
          role,
          createdBy: currentUser!.id
        }
      });
      
      await tx.shopUser.create({
        data: {
          userId: newUser.id,
          shopId,
          role: role === 'admin' ? 'OWNER' : 'STAFF'
        }
      });
    });
    revalidatePath('/admin');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to create user." };
  }
}

export async function updateTeamMemberRole(formData: FormData) {
  if (!(await checkIsAdmin())) return { success: false, error: "Unauthorized." };
  
  const userId = formData.get('userId') as string;
  const role = formData.get('role') as string;
  
  try {
    await prisma.user.update({
      where: { id: userId },
      data: { role }
    });
    
    // Sync ShopUser role
    const shopId = await getActiveShopId();
    if (shopId) {
      const su = await prisma.shopUser.findFirst({
         where: { userId: userId, shopId: shopId }
      });
      if (su) {
        await prisma.shopUser.update({
          where: { id: su.id },
          data: { role: role === 'admin' ? 'OWNER' : 'STAFF' }
        });
      }
    }
    revalidatePath('/admin');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: "Failed to update role." };
  }
}

export async function deleteTeamMember(formData: FormData) {
  if (!(await checkIsAdmin())) return { success: false, error: "Unauthorized." };
  
  const userId = formData.get('userId') as string;
  const session = await getServerSession(authOptions);
  const currentUser = await prisma.user.findUnique({ where: { email: session!.user!.email! } });
  
  if (userId === currentUser!.id) {
    return { success: false, error: "You cannot delete yourself." };
  }
  
  try {
    await prisma.user.delete({ where: { id: userId } });
    revalidatePath('/admin');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: "Failed to delete user." };
  }
}

export async function getUserActivity(userId: string) {
  if (!(await checkIsAdmin())) return { success: false, error: "Unauthorized" };
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "No active shop" };

  const targetUser = await prisma.user.findUnique({ where: { id: userId } });
  if (!targetUser) return { success: false, error: "User not found" };

  const orders = await prisma.order.findMany({
    where: { shopId, userId },
    orderBy: { createdAt: 'desc' },
    include: { items: true }
  });

  const totalSales = orders.reduce((sum, o) => sum + (o.status !== 'CANCELLED' ? o.total : 0), 0);

  const staffNamePrefix = targetUser.email.split('@')[0];
  const stockLogs = await prisma.stockLog.findMany({
    where: { shopId, staffName: staffNamePrefix },
    orderBy: { timestamp: 'desc' }
  });

  return {
    success: true,
    data: {
      orders,
      totalSales,
      stockLogs
    }
  };
}
