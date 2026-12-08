// src/lib/actions/shop-settings.ts
// Shop identity, branding and social links.
'use server'

import { prisma } from '@/lib/prisma';
import { canUseFeature } from '@/lib/shop-guard';
import { getActiveShopId, revalidateActiveShop, uploadToSupabase, deleteFromSupabase } from './_shared';
import { checkIsAdmin } from './auth';

export async function getShopSettings() {
  const shopId = await getActiveShopId();
  if (!shopId) return null;
  let settings = await prisma.shopSettings.findUnique({ where: { shopId } });
  
  if (!settings) {
    return {
      id: "default", 
      name: "Scandine", 
      name_kh: null,
      nameDisplay: "EN",
      address: "", 
      phone: "", 
      openingHours: null,
      themeColor: "#000000",
      headerDesign: "design1",
      logo: null, 
      logoType: "withBackground",
      socials: "[]",
      printMode: "legacy",
      printServerLastSeen: null,
      printerStatus: "DISCONNECTED"
    };
  }
  return settings;
}

export async function updateShopIdentity(formData: FormData) {
  if (!(await checkIsAdmin())) return { error: "Unauthorized" };

  const name = formData.get('name') as string;
  const name_kh = formData.get('name_kh') as string || null;
  const nameDisplay = formData.get('nameDisplay') as string || 'EN';
  const address = formData.get('address') as string || null;
  const phone = formData.get('phone') as string || null;
  const openingHours = formData.get('openingHours') as string || null;
  const printerUrl = formData.get('printerUrl') as string || null;
  const is24Hours = formData.get('is24Hours') === 'true';
  const sortByPriceDesc = formData.get('sortByPriceDesc') === 'true';
  const removeQr = formData.get('removeQr') === 'true'; // Allow deleting the QR
  const printMode = formData.get('printMode') as string || 'legacy';
  
  const qrFile = formData.get('qrImage') as File | null;

  const shopId = await getActiveShopId();
  if (!shopId) return;

  const newSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  try {
    await prisma.shop.update({
      where: { id: shopId },
      data: { name, slug: newSlug }
    });
  } catch (error) {}

  // Handle QR Image Upload
  let newQrPath: string | undefined;
  if (qrFile && qrFile.size > 0 && qrFile.name !== 'undefined') {
    newQrPath = await uploadToSupabase(qrFile, 'branding'); // Using branding folder for shop assets
  }

  const dataToUpdate: any = { 
    name, name_kh, nameDisplay, address, phone, openingHours, is24Hours, printerUrl, sortByPriceDesc, printMode
  };

  if (newQrPath) {
    const currentSettings = await prisma.shopSettings.findUnique({ where: { shopId }, select: { qrImage: true } });
    if (currentSettings?.qrImage) await deleteFromSupabase(currentSettings.qrImage);
    dataToUpdate.qrImage = newQrPath;
  } else if (removeQr) {
    const currentSettings = await prisma.shopSettings.findUnique({ where: { shopId }, select: { qrImage: true } });
    if (currentSettings?.qrImage) await deleteFromSupabase(currentSettings.qrImage);
    dataToUpdate.qrImage = null;
  }

  await prisma.shopSettings.upsert({
    where: { shopId },
    update: dataToUpdate,
    create: { 
      shopId, name, name_kh, nameDisplay, address, phone, openingHours, is24Hours, printerUrl,
      sortByPriceDesc, printMode,
      themeColor: '#000000',
      headerDesign: 'design1',
      qrImage: newQrPath || null
    }
  });
  await revalidateActiveShop();
}

export async function updateShopBranding(formData: FormData) {
  if (!(await checkIsAdmin())) return { error: "Unauthorized" };

  const shopId = await getActiveShopId();
  if (!shopId) return;
  
  const logoFile = formData.get('logo') as File;
  const logoType = formData.get('logoType') as string || 'withBackground';
  const newLogoPath = await uploadToSupabase(logoFile, 'branding');

  const dataToUpdate: any = {};
  
  const headerDesign = formData.get('headerDesign') as string;
  if (headerDesign) dataToUpdate.headerDesign = headerDesign;
  
  const themeColor = formData.get('themeColor') as string;
  if (themeColor) dataToUpdate.themeColor = themeColor;
  
  dataToUpdate.logoType = logoType;

  if (newLogoPath) {
    const currentSettings = await prisma.shopSettings.findUnique({ where: { shopId }, select: { logo: true } });
    if (currentSettings?.logo) await deleteFromSupabase(currentSettings.logo);
    dataToUpdate.logo = newLogoPath;
  }

  await prisma.shopSettings.upsert({
    where: { shopId },
    update: dataToUpdate,
    create: { 
      shopId, 
      name: 'Scandine', 
      logo: newLogoPath || null,
      logoType,
      themeColor: themeColor || '#000000',
      headerDesign: headerDesign || 'design1'
    }
  });
  await revalidateActiveShop();
}

export async function updateShopSocials(formData: FormData) {
  if (!(await checkIsAdmin())) return { error: "Unauthorized" };

  const shopId = await getActiveShopId();
  if (!shopId) return;
  
  const canUseSocials = await canUseFeature(shopId, 'customSocials');
  if (!canUseSocials) return { error: "Custom socials require an upgraded plan." };

  const socials = formData.get('socials') as string;
  
  await prisma.shopSettings.upsert({
    where: { shopId },
    update: { socials },
    create: {
      shopId,
      name: 'Scandine',
      socials
    }
  });
  await revalidateActiveShop();
}

export async function forceRevalidateAction() {
  await revalidateActiveShop();
}
