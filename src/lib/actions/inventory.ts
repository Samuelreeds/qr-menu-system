// src/lib/actions/inventory.ts
// Ingredients and stock.
'use server'

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { getActiveShopId } from './_shared';
import { checkIsAdmin } from './auth';

export async function getInventory() {
  const shopId = await getActiveShopId();
  if (!shopId) return { ingredients: [], logs: [] };

  const ingredients = await prisma.ingredient.findMany({
    where: { shopId },
    orderBy: { name: 'asc' }
  });

  const logs = await prisma.stockLog.findMany({
    where: { shopId },
    orderBy: { timestamp: 'desc' },
    take: 100
  });

  return { ingredients, logs };
}

export async function adjustStockAction(ingredientId: string, change: number, reason: string, staffName: string) {
  if (!(await checkIsAdmin())) return { success: false, error: "Unauthorized" };

  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "Unauthorized" };

  try {
    await prisma.$transaction(async (tx) => {
      const ingredient = await tx.ingredient.findUnique({ where: { id: ingredientId } });
      if (!ingredient) throw new Error("Ingredient not found");

      const newStock = Math.max(0, ingredient.current + change);

      await tx.ingredient.update({
        where: { id: ingredientId },
        data: { current: newStock }
      });

      await tx.stockLog.create({
        data: {
          shopId,
          ingredientId,
          change,
          reason,
          staffName,
          previousStock: ingredient.current,
          newStock
        }
      });
    });

    revalidatePath('/admin');
    return { success: true };
  } catch (error) {
    return { success: false, error: "Failed to adjust stock" };
  }
}

export async function createIngredient(data: { name: string, unit: string, max: number, lowThreshold: number }) {
  if (!(await checkIsAdmin())) return { success: false, error: "Unauthorized" };

  const shopId = await getActiveShopId();
  if (!shopId) return { error: "Unauthorized" };

  try {
    const ingredient = await prisma.ingredient.create({
      data: {
        shopId,
        name: data.name,
        unit: data.unit,
        current: data.max,
        max: data.max,
        lowThreshold: data.lowThreshold
      }
    });
    revalidatePath('/admin');
    return { success: true, ingredient };
  } catch (e) {
    return { success: false, error: "Failed to create ingredient" };
  }
}

export async function deleteInventoryItem(id: string) {
  if (!(await checkIsAdmin())) return { success: false, error: "Unauthorized" };

  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "Unauthorized" };

  try {
    const item = await prisma.ingredient.findUnique({ where: { id } });
    if (!item || item.shopId !== shopId) {
      return { success: false, error: "Item not found or unauthorized" };
    }
    
    await prisma.ingredient.delete({
      where: { id }
    });
    
    revalidatePath('/admin');
    return { success: true };
  } catch (error) {
    return { success: false, error: "Failed to delete item" };
  }
}

// --- TEAM MANAGEMENT ACTIONS ---

export async function executeInventoryImport(items: { 
  id?: string, name: string, unit: string, current: number, max: number, lowThreshold: number 
}[]) {
  if (!(await checkIsAdmin())) return { success: false, error: "Unauthorized" };
  
  const shopId = await getActiveShopId();
  if (!shopId) return { success: false, error: "No active shop" };

  const session = await getServerSession(authOptions);
  const staffName = session?.user?.email?.split('@')[0] || "System Import";

  try {
    await prisma.$transaction(async (tx) => {
      for (const item of items) {
        if (item.id) {
          // UPDATE EXISTING ITEM
          const existing = await tx.ingredient.findUnique({ where: { id: item.id } });
          
          if (existing && existing.shopId === shopId) {
            const stockDiff = item.current - existing.current;

            await tx.ingredient.update({
              where: { id: item.id },
              data: {
                name: item.name,
                unit: item.unit,
                max: item.max,
                lowThreshold: item.lowThreshold,
                current: item.current
              }
            });

            // Log adjustment only if stock actually changed
            if (stockDiff !== 0) {
              await tx.stockLog.create({
                data: {
                  shopId,
                  ingredientId: item.id,
                  change: stockDiff,
                  reason: stockDiff > 0 ? "Restock" : "Manual",
                  staffName,
                  previousStock: existing.current,
                  newStock: item.current
                }
              });
            }
          }
        } else {
          // CREATE NEW ITEM
          const newItem = await tx.ingredient.create({
            data: {
              shopId,
              name: item.name,
              unit: item.unit,
              current: item.current,
              max: item.max,
              lowThreshold: item.lowThreshold
            }
          });

          // Log initial stock creation
          if (item.current > 0) {
            await tx.stockLog.create({
              data: {
                shopId,
                ingredientId: newItem.id,
                change: item.current,
                reason: "Restock",
                staffName,
                previousStock: 0,
                newStock: item.current
              }
            });
          }
        }
      }
    });
    
    revalidatePath('/admin');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: "Transaction failed: " + error.message };
  }
}
