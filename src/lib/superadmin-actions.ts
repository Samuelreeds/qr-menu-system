"use server";

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { verifySuperAdmin } from "@/lib/actions/auth";

// Turns a shop's Telegram notifications (staff calls and new-order alerts) on or off.
// Superadmin only: this is a public server action, so it must check the caller itself.
export async function toggleShopTelegramNotifications(shopId: string, enabled: boolean) {
  if (!(await verifySuperAdmin())) {
    return { success: false, message: "Unauthorized" };
  }

  try {
    const shop = await prisma.shop.update({
      where: { id: shopId },
      data: { telegramNotificationsEnabled: enabled },
      select: { id: true, slug: true },
    });

    revalidatePath(`/superadmin/shop/${shop.id}`);
    revalidatePath('/admin');
    if (shop.slug) revalidatePath(`/${shop.slug}`);

    return { success: true };
  } catch (error) {
    console.error("Failed to toggle Telegram notifications:", error);
    return { success: false, message: "Failed to update feature toggle." };
  }
}
