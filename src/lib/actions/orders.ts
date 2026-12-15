// src/lib/actions/orders.ts
// POS orders, payments and print jobs.
'use server'

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { getActiveShopId } from './_shared';
import { checkIsAdmin } from './auth';
import { applyPromotions } from '@/lib/promotions';
import { loadShopPromotions } from '@/lib/promotions-server';

export async function createPosOrder(data: {
  shopId: string;
  orderType: string;
  tableNumber?: string;
  deliveryAgent?: string;
  discount: number; 
  promoCode?: string;
  paymentMethod: string;
  currency?: string;
  amountReceived?: number;
  changeAmount?: number;
  isTaxEnabled: boolean; 
  items: any[];
}) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return { error: "Unauthorized" };

    const activeShopId = await getActiveShopId();
    if (activeShopId !== data.shopId && !(session as any)?.user?.isSuperAdmin) {
       return { error: "Unauthorized for this shop" };
    }

    const currentUser = await prisma.user.findUnique({ where: { email: session!.user!.email! } });

    // Determine if this is an "Owed" order (Amount received is 0)
    const isOwed = data.amountReceived === 0;

    const productIds = data.items.map(i => i.productId);
    const realProducts = await prisma.product.findMany({
      where: { id: { in: productIds }, deletedAt: null },
      include: {
        category: { select: { discount: true } },
        ingredients: true 
      }
    });

    let secureSubtotal = 0;
    const promoLines: { key: string; productId: string; categoryId: string | null; unitPrice: number; fullPrice: number; qty: number }[] = [];
    const orderItemsData = data.items.map(clientItem => {
      const realProd = realProducts.find(p => p.id === clientItem.productId);
      if (!realProd) throw new Error(`Product ${clientItem.name} not found.`);

      let itemPrice = realProd.price;
      const effectiveDiscount = realProd.discount > 0 ? realProd.discount : (realProd.category?.discount || 0);
      if (effectiveDiscount > 0) {
        itemPrice = itemPrice * (1 - effectiveDiscount / 100);
      }
      secureSubtotal += (itemPrice * clientItem.qty);
      promoLines.push({ key: String(promoLines.length), productId: realProd.id, categoryId: realProd.categoryId ?? null, unitPrice: itemPrice, fullPrice: realProd.price, qty: clientItem.qty });

      return {
        productId: realProd.id,
        name: clientItem.name,
        price: itemPrice,     
        quantity: clientItem.qty,
        notes: clientItem.notes,
        customization: clientItem.customization,
      };
    });

    // campaign deals (automatic, best deal only) + the cashier's own discount on what is left
    const deals = applyPromotions(promoLines, await loadShopPromotions(data.shopId));
    const manualDiscount = Number.isFinite(data.discount) && data.discount > 0 ? data.discount : 0;
    const secureDiscount = Math.min(deals.discount + manualDiscount, secureSubtotal);
    const afterDiscount = secureSubtotal - secureDiscount;
    const secureTax = data.isTaxEnabled ? (afterDiscount * 0.1) : 0; 
    const secureTotal = afterDiscount + secureTax;

    const mappedOrderType = data.orderType.toUpperCase() === 'WALK-IN' ? 'TAKEAWAY' : data.orderType.toUpperCase();
    const currentOrderCount = await prisma.order.count({ where: { shopId: data.shopId } });
    const generatedOrderNumber = `# ORD-${String(currentOrderCount + 1).padStart(4, '0')}`;

    const order = await prisma.$transaction(async (tx) => {
       const createdOrder = await tx.order.create({
         data: {
           shopId: data.shopId,
           userId: currentUser?.id, 
           orderNumber: generatedOrderNumber,
           orderType: mappedOrderType as any,
           tableNumber: data.tableNumber,
           deliveryAgent: data.deliveryAgent,
           subtotal: secureSubtotal,
           discount: secureDiscount,
           promoCode: deals.discount > 0 ? deals.label : data.promoCode,
           tax: secureTax,
           total: secureTotal,
           currency: data.currency || "USD",
           amountReceived: data.amountReceived ?? secureTotal,
           changeAmount: data.changeAmount ?? 0,
           paymentMethod: data.paymentMethod as any,
           // SET STATUS BASED ON PAYMENT
           status: isOwed ? 'PENDING' : 'COMPLETED',
           isPaid: !isOwed,
           items: { create: orderItemsData },
         },
         include: { items: true } 
       });

       // Inventory deduction logic stays the same
       const staffName = (session as any)?.user?.email?.split('@')[0] || "POS System";
       for (const clientItem of data.items) {
          const realProd = realProducts.find(p => p.id === clientItem.productId);
          if (realProd?.ingredients) {
             for (const recipeItem of realProd.ingredients) {
                const amountToDeduct = recipeItem.quantityUsed * clientItem.qty;
                const ingredient = await tx.ingredient.findUnique({ where: { id: recipeItem.ingredientId } });
                if (ingredient) {
                   const newStock = Math.max(0, ingredient.current - amountToDeduct);
                   await tx.ingredient.update({ where: { id: recipeItem.ingredientId }, data: { current: newStock } });
                   await tx.stockLog.create({
                      data: { shopId: data.shopId, ingredientId: recipeItem.ingredientId, change: -amountToDeduct, reason: "Sold", staffName, previousStock: ingredient.current, newStock }
                   });
                }
             }
          }
       }
       return createdOrder;
    });

    revalidatePath('/admin');
    return { success: true, order };
  } catch (error: any) {
    return { error: error.message || "Failed to save order to database." };
  }
}

export async function updateOrderStatus(orderId: string, status: string) {
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "Unauthorized" };

  try {
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.shopId !== shopId) return { success: false, error: "Order not found" };

    await prisma.order.update({
      where: { id: orderId },
      data: { status: status as any }
    });
    
    revalidatePath('/admin');
    return { success: true };
  } catch (error) {
    return { success: false, error: "Failed to update order" };
  }
}

export async function deleteOrder(orderId: string) {
  if (!(await checkIsAdmin())) return { success: false, error: "Unauthorized" };

  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "Unauthorized" };

  try {
    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.shopId !== shopId) return { success: false, error: "Order not found" };

    await prisma.order.delete({
      where: { id: orderId }
    });
    
    revalidatePath('/admin');
    return { success: true };
  } catch (error) {
    return { success: false, error: "Failed to delete order" };
  }
}

export async function createPrintJob(receiptText: string) {
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "Unauthorized" };

  try {
    const job = await (prisma as any).printJob.create({
      data: {
        shopId: shopId,
        receipt_text: receiptText,
        status: 'pending'
      }
    });
    return { success: true, job };
  } catch (error: any) {
    console.error("Failed to send print job to queue:", error);
    return { success: false, error: error.message };
  }
}

// This export is what your AdminPosSection is now looking for
export async function completeTableOrder(orderId: string) {
  try {
    await prisma.order.update({
      where: { id: orderId },
      data: { status: "COMPLETED" }
    });
    revalidatePath("/admin");
    return { success: true };
  } catch (error) {
    return { success: false };
  }
}

export async function settleUnpaidOrder(orderId: string, paymentMethod: string, amountReceived: number) {
  // Only an order of the signed-in user's shop, and only a real payment method.
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "Unauthorized" };
  if (paymentMethod !== 'CASH' && paymentMethod !== 'KHQR') return { success: false, error: "Invalid payment method." };
  try {
    const n = await prisma.order.updateMany({
      where: { id: String(orderId || ''), shopId, status: { not: 'CANCELLED' } },
      data: {
        status: 'COMPLETED',
        isPaid: true,
        paymentMethod: paymentMethod as any,
        amountReceived: Number(amountReceived) || 0
      }
    });
    if (!n.count) return { success: false, error: "Order not found." };
    revalidatePath('/admin');
    return { success: true };
  } catch (error) {
    return { success: false, error: "Failed to settle payment" };
  }
}

export async function createTestPrintJob() {
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "Unauthorized" };

  const testText = `\n================================\n        TEST PRINT SUCCESS      \n================================\nTime: ${new Date().toLocaleString()}\nShop ID: ${shopId}\nConnection: CLOUD\n================================\nIf you are reading this, your\ncloud printing architecture is\nworking perfectly!\n================================\n\n\n\n`;

  try {
    const job = await (prisma as any).printJob.create({
      data: {
        shopId: shopId,
        receipt_text: testText,
        status: 'pending'
      }
    });
    return { success: true, job };
  } catch (error: any) {
    console.error("Test print failed:", error);
    return { success: false, error: error.message };
  }
}
