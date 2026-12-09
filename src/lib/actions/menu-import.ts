// src/lib/actions/menu-import.ts
// Importing a menu from an image or file.
'use server'

import { prisma } from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { supabase, PRODUCT_PLACEHOLDER_IMAGE } from './_shared';
import { verifySuperAdmin } from './auth';

// Column 11 of the template, "Variants": options the customer chooses between, each with its own
// price, e.g. "Hot:2.50|Iced:2.75|Frappe:3.25". Options are separated by | or ; and a name from
// its price by : or =. An option without a price uses the row's Price.
const VARIANTS_COLUMN = 10;

function parseVariants(raw: string | undefined, basePrice: number) {
  const text = (raw || '').trim();
  if (!text) return { variants: [] as { name: string; price: number }[], error: null as string | null };

  const variants: { name: string; price: number }[] = [];
  for (const part of text.split(/[|;]/)) {
    const piece = part.trim();
    if (!piece) continue;
    const sep = piece.search(/[:=]/);
    const name = (sep === -1 ? piece : piece.slice(0, sep)).trim();
    const priceText = sep === -1 ? '' : piece.slice(sep + 1).trim().replace(/^\$/, '');
    if (!name) return { variants: [], error: `variant "${piece}" has no name` };
    let price = basePrice;
    if (priceText) {
      price = parseFloat(priceText);
      if (isNaN(price) || price < 0) return { variants: [], error: `variant "${name}" has an invalid price "${priceText}"` };
    } else if (isNaN(basePrice)) {
      return { variants: [], error: `variant "${name}" has no price and the row has no Price` };
    }
    if (variants.some((v) => v.name.toLowerCase() === name.toLowerCase())) {
      return { variants: [], error: `variant "${name}" is listed twice` };
    }
    variants.push({ name, price });
  }
  return { variants, error: null };
}

export async function importMenuData(formData: FormData) {
  if (!await verifySuperAdmin()) return { success: false, error: "Unauthorized" };
  
  const shopId = formData.get('shopId') as string;
  const importMode = formData.get('importMode') as string || 'skip';
  const file = formData.get('excelFile') as File | null;

  if (!shopId) {
    return { success: false, error: "Shop ID is required for import." };
  }
  
  if (!file || file.size === 0 || file.name === 'undefined') {
    return { success: false, error: "Please provide a valid CSV file." };
  }

  if (!file.name.toLowerCase().endsWith('.csv')) {
    return { success: false, error: "For safety, only .csv files are supported in this version." };
  }

  try {
    const arrayBuffer = await file.arrayBuffer();
    const text = Buffer.from(arrayBuffer).toString('utf8').replace(/^\uFEFF/, '');
    
    // The confirm step reads the file back from storage, so a failed upload must stop here.
    const { error: uploadError } = await supabase.storage.from('uploads').upload(`imports/${shopId}.txt`, Buffer.from(text, 'utf8'), {
      contentType: 'text/plain;charset=UTF-8',
      upsert: true
    });
    if (uploadError) {
      console.error('Menu import: could not store the uploaded file', uploadError);
      return { success: false, error: "Could not store the uploaded file. Please try again." };
    }

    const rows = text.split(/\r?\n/).filter(row => row.trim().length > 0);

    if (rows.length < 2) {
      return { success: false, error: "The file appears to be empty or missing data rows." };
    }

    const parseCSVRow = (row: string) => {
      const result = [];
      let insideQuotes = false;
      let currentVal = '';
      for (let i = 0; i < row.length; i++) {
        const char = row[i];
        if (char === '"' && row[i+1] === '"') {
           currentVal += '"';
           i++;
        } else if (char === '"') {
          insideQuotes = !insideQuotes;
        } else if (char === ',' && !insideQuotes) {
          result.push(currentVal.trim());
          currentVal = '';
        } else {
          currentVal += char;
        }
      }
      result.push(currentVal.trim());
      return result;
    };

    const headers = parseCSVRow(rows[0]).map(h => h.toLowerCase());
    
    if (!headers[0].includes('category') || !headers[1].includes('product')) {
       return { success: false, error: "Invalid template format. Please download and use the provided CSV template." };
    }

    let validCount = 0;
    let invalidCount = 0;
    const missingFields: string[] = [];
    let variantRows = 0;
    const duplicates: string[] = [];
    const seenProducts = new Set<string>();

    const existingProducts = await prisma.product.findMany({
      where: { shopId, deletedAt: null },
      include: { category: true }
    });
    existingProducts.forEach(p => {
      seenProducts.add(`${p.category.name}-${p.name}`.toLowerCase());
    });

    for (let i = 1; i < rows.length; i++) {
      const cols = parseCSVRow(rows[i]);
      if (cols.length < 2 || (!cols[0] && !cols[1])) continue; 

      const categoryName = cols[0]?.trim();
      const productName = cols[1]?.trim();
      const priceStr = cols[4]?.trim();

      let isValid = true;
      const missing = [];

      const { variants, error: variantError } = parseVariants(cols[VARIANTS_COLUMN], parseFloat(priceStr || ''));

      if (!categoryName) missing.push("Category Name");
      if (!productName) missing.push("Product Name");
      // Price may be left blank when the row lists its variants with their own prices.
      if ((!priceStr || isNaN(parseFloat(priceStr))) && variants.length === 0) missing.push("Price");
      if (variantError) missing.push(`valid Variants (${variantError})`);

      if (missing.length > 0) {
        isValid = false;
        if (missingFields.length < 5) {
           missingFields.push(`Row ${i + 1}: Missing ${missing.join(', ')}`);
        }
      }

      if (isValid) {
        validCount++;
        if (variants.length > 0) variantRows++;
        const prodKey = `${categoryName}-${productName}`.toLowerCase();
        
        if (seenProducts.has(prodKey)) {
          if (importMode === 'skip') {
            if (duplicates.length < 5) duplicates.push(`Will skip: ${productName} in ${categoryName}`);
          } else {
            if (duplicates.length < 5) duplicates.push(`Will duplicate: ${productName} in ${categoryName}`);
          }
        }
        seenProducts.add(prodKey);
      } else {
        invalidCount++;
      }
    }

    if (missingFields.length >= 5) missingFields.push("...and more missing fields");
    if (duplicates.length >= 5) duplicates.push("...and more duplicate warnings");

    return { 
      success: true, 
      previewSummary: {
        total: validCount + invalidCount,
        valid: validCount,
        invalid: invalidCount,
        missing: missingFields,
        duplicates: duplicates,
        variantRows,
        importMode
      }
    };
  } catch (error: any) {
    return { success: false, error: "Failed to parse the file. Please ensure it is a valid CSV." };
  }
}

// Imports the stored CSV. With `offset` and `limit` it imports only that slice of rows, so the
// page can call it batch by batch and show progress; the stored file is removed after the last batch.
export async function executeMenuImport(formData: FormData) {
  if (!await verifySuperAdmin()) return { success: false, error: "Unauthorized" };
  
  const shopId = formData.get('shopId') as string;
  const importMode = formData.get('importMode') as string || 'skip';
  const offset = Math.max(0, parseInt(String(formData.get('offset') ?? '0'), 10) || 0);
  const limitRaw = parseInt(String(formData.get('limit') ?? ''), 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : Infinity;
  
  if (!shopId) return { success: false, error: "Shop ID is required." };

  try {
    const { data, error } = await supabase.storage.from('uploads').download(`imports/${shopId}.txt`);
    if (error || !data) {
      return { success: false, error: "Import session expired or file missing. Please upload the CSV again." };
    }

    const arrayBuffer = await data.arrayBuffer();
    const text = Buffer.from(arrayBuffer).toString('utf8').replace(/^\uFEFF/, '');
    const rows = text.split(/\r?\n/).filter(row => row.trim().length > 0);
    
    if (rows.length < 2) return { success: false, error: "No data rows found." };

    const parseCSVRow = (row: string) => {
      const result = [];
      let insideQuotes = false;
      let currentVal = '';
      for (let i = 0; i < row.length; i++) {
        const char = row[i];
        if (char === '"' && row[i+1] === '"') {
           currentVal += '"';
           i++;
        } else if (char === '"') {
          insideQuotes = !insideQuotes;
        } else if (char === ',' && !insideQuotes) {
          result.push(currentVal.trim());
          currentVal = '';
        } else {
          currentVal += char;
        }
      }
      result.push(currentVal.trim());
      return result;
    };

    const parsedItems = [];
    for (let i = 1; i < rows.length; i++) {
      const cols = parseCSVRow(rows[i]);
      if (cols.length < 2 || (!cols[0] && !cols[1])) continue;

      const basePrice = parseFloat(cols[4]);
      const { variants, error: variantError } = parseVariants(cols[VARIANTS_COLUMN], basePrice);
      parsedItems.push({
        _row: i,
        variants,
        variantError,
        categoryName: cols[0]?.trim() || 'Uncategorized',
        productName: cols[1]?.trim() || 'Unnamed Product',
        nameKh: cols[2]?.trim() || null,
        nameZh: cols[3]?.trim() || null,
        // With variants and no Price, the product's base price is its cheapest variant.
        price: !isNaN(basePrice) ? basePrice : variants.length > 0 ? Math.min(...variants.map((v) => v.price)) : NaN,
        discount: parseFloat(cols[5]) || 0,
        preparationTime: cols[6]?.trim() || '15min',
        imageUrl: cols[7]?.trim() || null,
        isPopular: (cols[8] || '').toLowerCase() === 'true',
        description: cols[9]?.trim() || null
      });
    }

    const existingCategories = await prisma.category.findMany({ where: { shopId } });
    const categoryMap = new Map(existingCategories.map(c => [c.name.toLowerCase(), c.id]));
    let maxCatSortOrder = existingCategories.reduce((max, c) => Math.max(max, c.sortOrder), 0);

    const existingProducts = await prisma.product.findMany({ where: { shopId, deletedAt: null }, include: { category: true } });
    const existingProductKeys = new Set(existingProducts.map(p => `${p.category?.name || 'Uncategorized'}-${p.name}`.toLowerCase()));

    let importedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const skipDetails: string[] = [];
    const failDetails: string[] = [];

    const totalRows = parsedItems.length;
    const batch = parsedItems.slice(offset, limit === Infinity ? undefined : offset + limit);
    const processedUpTo = offset + batch.length;
    const done = processedUpTo >= totalRows;

    for (const item of batch) {
       if (!item.categoryName || !item.productName || isNaN(item.price) || item.variantError) {
          failedCount++;
          if (failDetails.length < 5) {
            failDetails.push(item.variantError
              ? `Row ${item._row + 1}: ${item.productName} – ${item.variantError}`
              : `Row ${item._row + 1}: Missing fields for ${item.productName || 'unknown product'}`);
          }
          continue;
       }

       const catKey = item.categoryName.toLowerCase();
       let categoryId = categoryMap.get(catKey);
       
       if (!categoryId) {
          maxCatSortOrder++;
          const newCat = await prisma.category.create({
             data: {
                name: item.categoryName,
                sortOrder: maxCatSortOrder,
                discount: 0,
                isDrink: false,
                shopId
             }
          });
          categoryId = newCat.id;
          categoryMap.set(catKey, categoryId);
       }

       const prodKey = `${item.categoryName}-${item.productName}`.toLowerCase();
       
       if (importMode === 'skip' && existingProductKeys.has(prodKey)) {
          skippedCount++;
          if (skipDetails.length < 5) skipDetails.push(`Duplicate skipped: ${item.productName} in ${item.categoryName}`);
       } else {
          try {
          await prisma.product.create({
             data: {
                name: item.productName,
                name_kh: item.nameKh,
                name_zh: item.nameZh,
                price: item.price,
                discount: item.discount,
                categoryId: categoryId,
                time: item.preparationTime || '15min',
                image: item.imageUrl || PRODUCT_PLACEHOLDER_IMAGE,
                rating: 5.0, 
                description: '[COFFEE]', // Default hidden tag for imported items
                isPopular: item.isPopular,
                shopId: shopId,
                variants: {
                  create: item.variants.length > 0 ? item.variants : [{ name: 'Default', price: item.price }]
                }
             }
          });
          existingProductKeys.add(prodKey);
          importedCount++;
          } catch (rowError) {
            console.error(`Menu import: row ${item._row + 1} failed`, rowError);
            failedCount++;
            if (failDetails.length < 5) failDetails.push(`Row ${item._row + 1}: Could not save ${item.productName}`);
          }
       }
    }

    if (done) {
      await supabase.storage.from('uploads').remove([`imports/${shopId}.txt`]);
      const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { slug: true } });
      revalidatePath(`/superadmin/shop/${shopId}`);
      revalidatePath('/admin');
      if (shop?.slug) revalidatePath(`/${shop.slug}`);
    }

    return { 
       success: true,
       totalRows,
       processed: processedUpTo,
       done,
       summary: {
          imported: importedCount,
          skipped: skippedCount,
          failed: failedCount,
          skipReasons: skipDetails,
          failReasons: failDetails
       }
    };
  } catch (error) {
    console.error('Menu import failed', error);
    return { success: false, error: "Failed to process import into database." };
  }
}
