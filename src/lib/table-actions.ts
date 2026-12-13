"use server";

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getActiveShopId } from "@/lib/actions/_shared";
import { checkIsAdmin } from "@/lib/actions/auth";
import { applyTableAction, cleanArea, cleanSeats, loadTableBoard, type TableAction } from "@/lib/table-board";

// Every action re-checks the caller: a shopId from the browser is only honoured if it is the
// signed-in user's active shop. Reading tables, the Table List and reserving/clearing: any member
// (cashiers use them). Creating/editing/deleting tables: OWNER/ADMIN.
const refuse = (message: string) => ({ success: false as const, message });

async function memberShop(shopId?: string) {
  const active = await getActiveShopId();
  if (!active || (shopId && shopId !== active)) return null;
  return active as string;
}
async function adminShop(shopId?: string) {
  const id = await memberShop(shopId);
  if (!id || !(await checkIsAdmin())) return null;
  return id;
}
const cleanLabel = (label: unknown) => (typeof label === "string" ? label.trim().toUpperCase().slice(0, 20) : "");

export async function getShopTables(shopId: string) {
  const id = await memberShop(shopId);
  if (!id) return refuse("Unauthorized");
  try {
    const tables = await prisma.table.findMany({ where: { shopId: id }, orderBy: { label: "asc" } });
    return { success: true as const, data: tables };
  } catch (error) {
    return refuse("Failed to fetch tables.");
  }
}

export async function createTable(shopId: string, label: string, opts: { area?: string; seats?: number } = {}) {
  const id = await adminShop(shopId);
  if (!id) return refuse("Only the shop owner or an admin can add tables.");
  const clean = cleanLabel(label);
  if (!clean) return refuse("Table label is required.");
  try {
    const existing = await prisma.table.findUnique({ where: { shopId_label: { shopId: id, label: clean } } });
    if (existing) return refuse("Table label already exists.");
    const table = await prisma.table.create({ data: { shopId: id, label: clean, area: cleanArea(opts.area), seats: cleanSeats(opts.seats) } });
    revalidatePath("/admin");
    return { success: true as const, data: table };
  } catch (error) {
    return refuse("Failed to create table.");
  }
}

export async function toggleTableStatus(tableId: string, shopId: string, isActive: boolean) {
  const id = await adminShop(shopId);
  if (!id) return refuse("Only the shop owner or an admin can change tables.");
  try {
    const table = await prisma.table.update({ where: { id: String(tableId), shopId: id }, data: { isActive: !!isActive } });
    revalidatePath("/admin");
    return { success: true as const, data: table };
  } catch (error) {
    return refuse("Failed to update table status.");
  }
}

export async function updateTable(tableId: string, shopId: string, label: string, opts: { area?: string; seats?: number } = {}) {
  const id = await adminShop(shopId);
  if (!id) return refuse("Only the shop owner or an admin can change tables.");
  const clean = cleanLabel(label);
  if (!clean) return refuse("Table label is required.");
  try {
    const existing = await prisma.table.findUnique({ where: { shopId_label: { shopId: id, label: clean } } });
    if (existing && existing.id !== tableId) return refuse("Table label already exists.");
    const data: { label: string; area?: string; seats?: number } = { label: clean };
    if (opts.area !== undefined) data.area = cleanArea(opts.area);
    if (opts.seats !== undefined) data.seats = cleanSeats(opts.seats);
    const table = await prisma.table.update({ where: { id: String(tableId), shopId: id }, data });
    revalidatePath("/admin");
    return { success: true as const, data: table };
  } catch (error) {
    return refuse("Failed to update table.");
  }
}

export async function deleteTable(tableId: string, shopId: string) {
  const id = await adminShop(shopId);
  if (!id) return refuse("Only the shop owner or an admin can delete tables.");
  try {
    await prisma.table.delete({ where: { id: String(tableId), shopId: id } });
    revalidatePath("/admin");
    return { success: true as const };
  } catch (error) {
    return refuse("Failed to delete table.");
  }
}

// ---------------------------------------------------------------- Table List (floor plan)

/** The live Table List of the signed-in user's shop. */
export async function getTableBoard() {
  const id = await memberShop();
  if (!id) return refuse("Unauthorized");
  try {
    return { success: true as const, board: await loadTableBoard(prisma, id) };
  } catch (error) {
    console.error("Table board failed", error);
    return refuse("Could not load the table list.");
  }
}

/** Reserve, unreserve or clear a table. Any shop member (cashiers do this). */
export async function tableBoardAction(input: TableAction) {
  const id = await memberShop();
  if (!id) return refuse("Unauthorized");
  try {
    const r = await applyTableAction(prisma, id, input);
    if (!r.ok) return refuse(r.error || "Could not update the table.");
    return { success: true as const, board: await loadTableBoard(prisma, id) };
  } catch (error) {
    console.error("Table action failed", error);
    return refuse("Could not update the table.");
  }
}
