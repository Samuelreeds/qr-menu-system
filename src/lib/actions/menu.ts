// src/lib/actions/menu.ts
// The shop's menu: categories, products and banners.
'use server'

import { prisma } from '@/lib/prisma';
import { getLimit } from '@/lib/shop-guard';
import { PRODUCT_PLACEHOLDER_IMAGE, getActiveShopId, revalidateActiveShop, uploadToSupabase, deleteFromSupabase } from './_shared';
import { checkIsAdmin } from './auth';

export async function getCategories() {
  const shopId = await getActiveShopId();
  if (!shopId) return [];
  return await prisma.category.findMany({ 
    where: { shopId },
    orderBy: { sortOrder: 'asc' } 
  });
}

export async function getProducts() {
  const shopId = await getActiveShopId();
  if (!shopId) return [];
  return await prisma.product.findMany({
    where: { shopId, deletedAt: null },
    include: { category: true, variants: true, ingredients: true }, 
    orderBy: { createdAt: 'desc' }
  });
}

export async function getBanners() {
  const shopId = await getActiveShopId();
  if (!shopId) return [];
  const prismaAny = prisma as any;
  return await prismaAny.banner.findMany({ 
    where: { shopId, deletedAt: null },
    orderBy: { sortOrder: 'asc' } 
  });
}

export async function addBanner(formData: FormData) {
  if (!(await checkIsAdmin())) return { error: "Unauthorized" };

  const shopId = await getActiveShopId();
  if (!shopId) return;

  const limit = await getLimit(shopId, 'maxBanners');
  const prismaAny = prisma as any;
  const currentCount = await prismaAny.banner.count({ where: { shopId, deletedAt: null } });
  if (currentCount >= limit) return { error: "Banner limit reached." };

  const imageFile = formData.get('image') as File;
  const imagePath = await uploadToSupabase(imageFile, 'banners');
  if (imagePath) {
    const lastBanner = await prismaAny.banner.findFirst({
      where: { shopId },
      orderBy: { sortOrder: 'desc' }
    });
    const nextOrder = (lastBanner?.sortOrder || 0) + 1;

    await prismaAny.banner.create({
      data: { image: imagePath, sortOrder: nextOrder, shopId }
    });
    await revalidateActiveShop();
  }
}

export async function deleteBanner(formData: FormData) {
  if (!(await checkIsAdmin())) return;

  const id = formData.get('id') as string;
  try {
    const prismaAny = prisma as any;
    const banner = await prismaAny.banner.findUnique({ where: { id }, select: { image: true } });
    if (banner) {
      await prismaAny.banner.delete({ where: { id } });
      await deleteFromSupabase(banner.image);
      await revalidateActiveShop();
    }
  } catch (e) {}
}

export async function softDeleteBanner(formData: FormData) {
  if (!(await checkIsAdmin())) return;

  const id = formData.get('id') as string;
  try {
    const prismaAny = prisma as any;
    await prismaAny.banner.update({
      where: { id },
      data: { deletedAt: new Date() }
    });
    await revalidateActiveShop();
  } catch (e) {}
}

export async function undoDeleteBanner(formData: FormData) {
  if (!(await checkIsAdmin())) return;

  const id = formData.get('id') as string;
  try {
    const prismaAny = prisma as any;
    await prismaAny.banner.update({
      where: { id },
      data: { deletedAt: null }
    });
    await revalidateActiveShop();
  } catch (e) {}
}

export async function reorderBanners(banners: {id: string, sortOrder: number}[]) {
  if (!(await checkIsAdmin())) return;

  const shopId = await getActiveShopId();
  if (!shopId) return;
  
  try {
    const prismaAny = prisma as any;
    for (const banner of banners) {
      await prismaAny.banner.update({
        where: { id: banner.id },
        data: { sortOrder: banner.sortOrder }
      });
    }
    await revalidateActiveShop();
  } catch (error) {
    console.error("Failed to reorder banners", error);
  }
}

export async function createCategory(formData: FormData) {
  if (!(await checkIsAdmin())) return { error: "Unauthorized" };

  const shopId = await getActiveShopId();
  if (!shopId) return;

  const limit = await getLimit(shopId, 'maxCategories');
  const currentCount = await prisma.category.count({ where: { shopId } });
  if (currentCount >= limit) return { error: "Category limit reached." };

  const name = formData.get('name') as string;
  const name_kh = formData.get('name_kh') as string || null;
  const name_zh = formData.get('name_zh') as string || null;
  const discount = parseFloat(formData.get('discount') as string) || 0;
  const isDrink = formData.get('isDrink') === 'true'; 

  const lastCategory = await prisma.category.findFirst({ 
    where: { shopId },
    orderBy: { sortOrder: 'desc' } 
  });
  const nextOrder = (lastCategory?.sortOrder || 0) + 1;
  
  await prisma.category.create({ 
    data: { name, name_kh, name_zh, sortOrder: nextOrder, discount, isDrink, shopId } 
  });
  await revalidateActiveShop();
}

export async function updateCategory(formData: FormData) {
  if (!(await checkIsAdmin())) return;

  const id = formData.get('id') as string;
  const name = formData.get('name') as string;
  const name_kh = formData.get('name_kh') as string || null;
  const name_zh = formData.get('name_zh') as string || null;
  const sortOrder = parseInt(formData.get('sortOrder') as string);
  const discount = parseFloat(formData.get('discount') as string) || 0;
  const isDrink = formData.get('isDrink') === 'true'; 
  
  await prisma.category.update({ 
    where: { id }, 
    data: { name, name_kh, name_zh, sortOrder, discount, isDrink } 
  });
  await revalidateActiveShop();
}

export async function deleteCategory(formData: FormData) {
  if (!(await checkIsAdmin())) return;

  const id = formData.get('id') as string;
  try { await prisma.category.delete({ where: { id } }); } catch (e) {}
  await revalidateActiveShop();
}

export async function createProduct(formData: FormData) {
  if (!(await checkIsAdmin())) return { error: "Unauthorized" };

  const shopId = await getActiveShopId();
  if (!shopId) return;

  const limit = await getLimit(shopId, 'maxProducts');
  const currentCount = await prisma.product.count({ where: { shopId, deletedAt: null } });
  if (currentCount >= limit) return { error: "Product limit reached." };

  const payloadStr = formData.get('payload') as string;
  if (!payloadStr) return { error: "Invalid payload" };

  const data = JSON.parse(payloadStr);
  const imageFile = formData.get('image') as File | null;

  const name = data.name;
  const name_kh = data.name_kh || null;
  const name_zh = data.name_zh || null;
  const discount = data.discount || 0;
  const categoryId = data.categoryId;
  const time = data.time || '15min';
  const isSoldOut = !!data.isSoldOut;

  const variants = data.variants && data.variants.length > 0 ? data.variants : [{ name: 'Default', price: data.price || 0 }];
  const price = variants[0]?.price || data.price || 0;

  let imagePath: string | undefined;
  if (imageFile && imageFile.name && imageFile.name !== 'undefined') {
    imagePath = await uploadToSupabase(imageFile, 'products');
  } else if (typeof data.image === 'string' && data.image) {
    imagePath = data.image;
  }
  if (!imagePath) imagePath = PRODUCT_PLACEHOLDER_IMAGE;

  const hiddenDeptTag = data.department === 'pub' ? '[PUB]' : '[COFFEE]';

  await prisma.product.create({
    data: { 
      name, 
      name_kh, 
      name_zh, 
      price, 
      discount, 
      categoryId, 
      image: imagePath, 
      time, 
      rating: 4.5, 
      description: hiddenDeptTag, 
      isPopular: !!data.isPopular, 
      isSoldOut, 
      shopId,
      variants: {
        create: variants.map((v: any) => ({
          name: v.name,
          price: v.price
        }))
      },
      ingredients: {
        create: data.ingredients?.map((ing: any) => ({
          ingredientId: ing.ingredientId,
          quantityUsed: ing.quantityUsed
        })) || []
      }
    }
  });
  await revalidateActiveShop();
}

export async function updateProduct(formData: FormData) {
  if (!(await checkIsAdmin())) return { error: "Unauthorized" };

  const payloadStr = formData.get('payload') as string;
  if (!payloadStr) return { error: "Invalid payload" };

  const data = JSON.parse(payloadStr);
  const imageFile = formData.get('image') as File | null;

  const id = data.id;
  const name = data.name;
  const name_kh = data.name_kh || null;
  const name_zh = data.name_zh || null;
  const discount = data.discount || 0;
  const categoryId = data.categoryId;
  const time = data.time || '15min';
  const isSoldOut = !!data.isSoldOut;
  
  const variants = data.variants && data.variants.length > 0 ? data.variants : [{ name: 'Default', price: data.price || 0 }];
  const price = variants[0]?.price || data.price || 0;

  let newImagePath: string | undefined;
  if (imageFile && imageFile.name && imageFile.name !== 'undefined') {
    newImagePath = await uploadToSupabase(imageFile, 'products');
  }

  if (newImagePath) {
    const oldProduct = await prisma.product.findUnique({ where: { id }, select: { image: true } });
    await deleteFromSupabase(oldProduct?.image || null);
  }

  const hiddenDeptTag = data.department === 'pub' ? '[PUB]' : '[COFFEE]';

  await prisma.product.update({
    where: { id },
    data: { 
      name, 
      name_kh, 
      name_zh, 
      price, 
      discount, 
      categoryId, 
      time, 
      ...(newImagePath && { image: newImagePath }), 
      isPopular: !!data.isPopular, 
      isSoldOut,
      description: hiddenDeptTag, 
      variants: {
        deleteMany: {}, 
        create: variants.map((v: any) => ({
          name: v.name,
          price: v.price
        }))
      },
      ingredients: {
        deleteMany: {},
        create: data.ingredients?.map((ing: any) => ({
          ingredientId: ing.ingredientId,
          quantityUsed: ing.quantityUsed
        })) || []
      }
    }
  });
  await revalidateActiveShop();
}

export async function toggleProductSoldOut(formData: FormData) {
  if (!(await checkIsAdmin())) return;

  const id = formData.get('id') as string;
  const isSoldOut = formData.get('isSoldOut') === 'true';
  try {
    await prisma.product.update({ where: { id }, data: { isSoldOut } });
    await revalidateActiveShop();
  } catch (e) {}
}

export async function deleteProduct(formData: FormData) {
  if (!(await checkIsAdmin())) return { success: false, error: 'Unauthorized' };

  const id = formData.get('id') as string;
  try {
    await prisma.product.update({
      where: { id },
      data: { deletedAt: new Date(), isPopular: false }
    });
    await revalidateActiveShop();
    return { success: true };
  } catch (e) {
    console.error('Failed to delete product', e);
    return { success: false, error: 'Failed to delete product' };
  }
}
