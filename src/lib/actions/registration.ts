// src/lib/actions/registration.ts
// Sign-up, invites, password reset and the demo account.
'use server'

import { prisma } from '@/lib/prisma';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { verifySuperAdmin } from './auth';
import { DEMO_LIFETIME_MS, isExpiredDemo } from '@/lib/demo';
import { deleteShopPermanently, purgeExpiredDemos } from '@/lib/shop-deletion';

export async function validateInviteToken(token: string) {
  if (!token) return { valid: false, error: "No token provided" };

  const invite = await prisma.invite.findUnique({
    where: { token }
  });

  if (!invite) return { valid: false, error: "Invite not found or invalid" };
  if (invite.isUsed) return { valid: false, error: "This invite has already been used" };
  if (new Date() > invite.expiresAt) return { valid: false, error: "This invite has expired" };

  return { valid: true, invite };
}

export async function registerShopFromInvite(formData: FormData) {
  const token = formData.get('token') as string;
  const email = formData.get('email') as string;
  const password = formData.get('password') as string;
  const shopName = formData.get('shopName') as string;

  const inviteCheck = await validateInviteToken(token);
  if (!inviteCheck.valid) return { success: false, error: inviteCheck.error };

  const slug = shopName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const hashedPassword = await bcrypt.hash(password, 10);

  try {
    await prisma.$transaction(async (tx) => {
      const shop = await tx.shop.create({
        data: { name: shopName, slug, plan: "PRO", status: "ACTIVE" }
      });
      const user = await tx.user.create({
        data: { email, password: hashedPassword }
      });
      await tx.shopUser.create({
        data: { userId: user.id, shopId: shop.id, role: "OWNER" }
      });
      await tx.invite.update({
        where: { token },
        data: { isUsed: true }
      });
    });
    return { success: true };
  } catch (error) {
    return { success: false, error: "Registration failed" };
  }
}

export async function requestPasswordReset(formData: FormData) {
  if (!await verifySuperAdmin()) return { success: false, error: "Unauthorized" };
  
  const email = formData.get('email') as string;
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return { success: true, debugLink: null };

  const resetToken = crypto.randomBytes(32).toString('hex');
  const resetTokenExpiry = new Date(Date.now() + 3600000);

  await (prisma.user as any).update({
    where: { email },
    data: { resetToken, resetTokenExpiry }
  });

  return { success: true, debugLink: `/auth/${email}/reset-password?token=${resetToken}` };
}

export async function resetPassword(formData: FormData) {
  const token = formData.get('token') as string;
  const newPassword = formData.get('password') as string;
  const user = await (prisma.user as any).findUnique({ where: { resetToken: token } });
  const userData = user as any; 

  if (!userData || !userData.resetTokenExpiry || new Date() > new Date(userData.resetTokenExpiry)) {
    return { success: false, error: "Invalid or expired token" };
  }

  const hashedPassword = await bcrypt.hash(newPassword, 10);
  await (prisma.user as any).update({
    where: { id: userData.id },
    data: { password: hashedPassword, resetToken: null, resetTokenExpiry: null }
  });

  return { success: true };
}

export async function registerPublicShop(formData: FormData): Promise<{ success: boolean; error?: string }> {
  const email = formData.get('email') as string;
  const password = formData.get('password') as string;
  const telegram = formData.get('telegram') as string;
  const phone = formData.get('phone') as string;
  const requestedPlan = (formData.get('plan') as string)?.toUpperCase() || 'FREE';
  
  const shopName = email.split('@')[0] + "'s Shop";

  if (!email || !password) {
    return { success: false, error: "Email and password are required" };
  }

  const validPlans = ['FREE', 'BASIC', 'EXCLUSIVE'];
  const plan = validPlans.includes(requestedPlan) ? requestedPlan : 'FREE';

  let trialEndsAt: Date | undefined = undefined;
  if (plan === 'BASIC') {
    trialEndsAt = new Date();
    trialEndsAt.setDate(trialEndsAt.getDate() + 7);
  }

  const slug = shopName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const hashedPassword = await bcrypt.hash(password, 10);

  try {
    return await prisma.$transaction(async (tx) => {
      const shop = await tx.shop.create({
        data: { 
          name: shopName, 
          slug, 
          plan, 
          status: "ACTIVE",
          trialEndsAt 
        }
      });

      const user = await tx.user.create({
        data: { email, password: hashedPassword }
      });

      await tx.shopUser.create({
        data: { userId: user.id, shopId: shop.id, role: "OWNER" }
      });

      await tx.shopSettings.create({
        data: {
          shopId: shop.id,
          name: shopName,
          themeColor: "#000000",
          headerDesign: "design1",
          socials: "[]",
          telegram: telegram || null,
          phone: phone || null
        }
      });

      return { success: true };
    });
  } catch (error: any) {
    return { success: false, error: "Registration failed. Please try again." };
  }
}

export async function ensureDemoAccountExists(demoId: string = 'default') {
  try {
    const demoEmail = `demo_${demoId}@scandine.xyz`;
    const slug = `demo-cafe-${demoId}`;

    // Demo accounts live for 24 hours. Clear out any whose time is up (including this
    // visitor's own, if theirs has expired) before handing out a demo.
    try {
      await purgeExpiredDemos(10);
    } catch (e) {
      console.error('Demo cleanup failed:', e);
    }

    const existingUser = await prisma.user.findUnique({ 
      where: { email: demoEmail },
      select: { id: true, shopUsers: { select: { shop: { select: { id: true, isDemo: true, expiresAt: true } } } } }
    });

    if (existingUser) {
      const demoShop = existingUser.shopUsers[0]?.shop;
      if (demoShop && !isExpiredDemo(demoShop)) return { success: true };
      // Expired, or left without a shop: remove what is left so a fresh demo can be made below.
      if (demoShop) await deleteShopPermanently(demoShop.id, { deleteOrphanedUsers: true });
      await prisma.user.deleteMany({ where: { id: existingUser.id, shopUsers: { none: {} }, isSuperAdmin: false } });
    }
    // A demo shop left behind without its user would block the slug.
    const strayShop = await prisma.shop.findUnique({ where: { slug }, select: { id: true, isDemo: true } });
    if (strayShop?.isDemo) await deleteShopPermanently(strayShop.id, { deleteOrphanedUsers: true });

    const DEMO_PRODUCT_IMAGE = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MDAiIGhlaWdodD0iNDAwIj48cmVjdCB3aWR0aD0iNDAwIiBoZWlnaHQ9IjQwMCIgZmlsbD0iI2ZmZWRkNSIvPjx0ZXh0IHg9IjUwJSIgeT0iNTAlIiBkb21pbmFudC1iYXNlbGluZT0ibWlkZGxlIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0ic2Fucy1zZXJpZiIgZm9udC1zaXplPSIyNCIgZm9udC13ZWlnaHQ9ImJvbGQiIGZpbGw9IiNmOTczMTYiPkNhZmU8L3RleHQ+PC9zdmc+";
    const DEMO_LOGO_IMAGE = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MDAiIGhlaWdodD0iNDAwIj48cmVjdCB3aWR0aD0iNDAwIiBoZWlnaHQ9IjQwMCIgZmlsbD0iI2Y5NzMxNiIgcng9IjEwMCIvPjx0ZXh0IHg9IjUwJSIgeT0iNTAlIiBkb21pbmFudC1iYXNlbGluZT0ibWlkZGxlIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0ic2Fucy1zZXJpZiIgZm9udC1zaXplPSIxMjAiIGZvbnQtd2VpZ2h0PSJib2xkIiBmaWxsPSIjZmZmZmZmIj5TPC90ZXh0Pjwvc3ZnPg==";
    
    const hashedPassword = await bcrypt.hash('demo_password_123', 10);
    
    try {
        await (prisma as any).plan.create({
          data: {
            id: "EXCLUSIVE", name: "Exclusive Pack", slug: "exclusive", status: "ACTIVE",
            priceMonthly: 16.99, priceYearly: 169, maxProducts: 9999, maxCategories: 9999, maxBanners: 10,
            featPos: true, featCampaign: true, featOrderFromTable: true, featAlertBarista: true
          }
        }).catch(() => {});
    } catch(e) {}

    const expirationTime = new Date(Date.now() + DEMO_LIFETIME_MS);

    const shop = await prisma.shop.create({
      data: { 
        name: "Scandine Demo Shop", 
        slug: slug, 
        plan: "EXCLUSIVE" as any, 
        status: "ACTIVE" as any,
        isDemo: true,
        expiresAt: expirationTime
      }
    });
    const shopId = shop.id;
    
    // User and membership in one step, so the cleanup never sees a demo user without a shop.
    await prisma.user.create({
      data: {
        email: demoEmail,
        password: hashedPassword,
        shopUsers: { create: { shopId, role: "OWNER" } },
      }
    });
    
    await prisma.shopSettings.create({
      data: { shopId: shopId, name: "Scandine Demo Shop", themeColor: "#f97316", headerDesign: "design1", socials: "[]", logo: DEMO_LOGO_IMAGE }
    });

    const cat1 = await prisma.category.create({ data: { shopId, name: "Popular 🔥", sortOrder: 1, isDrink: true } });
    const cat2 = await prisma.category.create({ data: { shopId, name: "Coffee ☕", sortOrder: 2, isDrink: true } });
    const cat3 = await prisma.category.create({ data: { shopId, name: "Tea & Refreshers 🍹", sortOrder: 3, isDrink: true } });
    const cat4 = await prisma.category.create({ data: { shopId, name: "Food & Pastries 🥐", sortOrder: 4, isDrink: false } });

    const products = [
        { shopId, categoryId: cat1.id, name: "Signature Matcha Latte", price: 4.00, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: true, description: "[COFFEE]" },
        { shopId, categoryId: cat1.id, name: "Iced Caramel Macchiato", price: 4.50, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: true, description: "[COFFEE]" },
        { shopId, categoryId: cat1.id, name: "Classic Avocado Toast", price: 6.50, time: "10min", image: DEMO_PRODUCT_IMAGE, isPopular: true, description: "[COFFEE]" },
        { shopId, categoryId: cat1.id, name: "Strawberry Hibiscus Tea", price: 4.50, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: true, description: "[COFFEE]" },
        { shopId, categoryId: cat2.id, name: "Hot Cafe Latte", price: 3.50, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat2.id, name: "Cold Brew Coffee", price: 4.00, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat2.id, name: "Americano", price: 3.00, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat2.id, name: "Iced Mocha", price: 4.50, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat2.id, name: "Vanilla Sweet Cream Cold Brew", price: 4.80, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat2.id, name: "Espresso Macchiato", price: 2.80, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat3.id, name: "Peach Iced Tea", price: 4.00, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat3.id, name: "Lemon Passionfruit Tea", price: 4.20, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat3.id, name: "Thai Iced Tea", price: 4.50, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat3.id, name: "Lychee Soda", price: 3.80, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat4.id, name: "Butter Croissant", price: 3.00, time: "2min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat4.id, name: "Chocolate Chip Cookie", price: 2.50, time: "2min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat4.id, name: "Blueberry Muffin", price: 3.50, time: "2min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat4.id, name: "Almond Danish", price: 3.80, time: "2min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat4.id, name: "Spicy Basil Chicken Pasta", price: 7.50, time: "15min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" },
        { shopId, categoryId: cat4.id, name: "Tiramisu Slice", price: 5.50, time: "5min", image: DEMO_PRODUCT_IMAGE, isPopular: false, description: "[COFFEE]" }
    ];

    for (const p of products) {
        await prisma.product.create({
            data: {
               ...p,
               variants: { create: [{ name: 'Default', price: p.price }] }
            }
        });
    }

    const p1 = await prisma.product.findFirst({ where: { shopId, name: "Signature Matcha Latte" }});
    const p2 = await prisma.product.findFirst({ where: { shopId, name: "Butter Croissant" }});
    const p3 = await prisma.product.findFirst({ where: { shopId, name: "Iced Caramel Macchiato" }});

    if (p1 && p2 && p3) {
      await prisma.order.create({
        data: {
          shopId, orderNumber: '# ORD-0001', orderType: 'TABLE' as any, tableNumber: 'Table 4', subtotal: 7.00, discount: 0, tax: 0.70, total: 7.70, status: 'COMPLETED' as any, isPaid: true, paymentMethod: 'CASH' as any,
          items: { create: [ { productId: p1.id, name: p1.name, price: 4.00, quantity: 1 }, { productId: p2.id, name: p2.name, price: 3.00, quantity: 1 } ] }
        }
      });
      await prisma.order.create({
        data: {
          shopId, orderNumber: '# ORD-0002', orderType: 'TAKEAWAY' as any, subtotal: 4.50, discount: 0, tax: 0.45, total: 4.95, status: 'PENDING' as any, isPaid: true, paymentMethod: 'KHQR' as any,
          items: { create: [ { productId: p3.id, name: p3.name, price: 4.50, quantity: 1 } ] }
        }
      });
    }

    return { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
}

// ==========================================
// TOPPING MANAGEMENT ACTIONS
// ==========================================
