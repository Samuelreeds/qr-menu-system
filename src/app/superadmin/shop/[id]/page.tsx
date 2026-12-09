import { prisma } from '@/lib/prisma';
import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, ExternalLink, Power, PowerOff, RefreshCw, Upload, Download, AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { updateShopPlan, toggleShopStatus, softDeleteShop, restoreShop, updateShopLimits, verifySuperAdmin, deleteShop } from '@/lib/actions';
import { getPlanDefaultLimits } from '@/lib/shop-guard';
import { getPlanCatalog, matchPlanId } from '@/lib/plans';
import SuperAdminTelegramToggle from '@/components/SuperAdminTelegramToggle';
import { getServerSession } from 'next-auth';
import MenuModerationClient from './MenuModerationClient';
import MenuImportClient from './MenuImportClient';

export default async function SuperAdminShopDetail(props: { 
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | undefined }>;
}) {
  const session = await getServerSession();
  
  if (!session?.user?.email) {
    redirect('/auth/login');
  }

  const superAdminUser = await verifySuperAdmin();
  if (!superAdminUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F9FAFB] p-4 font-sans text-center">
         <div className="bg-white p-8 rounded-3xl shadow-sm border border-gray-200 max-w-md w-full">
           <h1 className="text-2xl font-bold text-red-600 mb-2">Access Denied</h1>
           <p className="text-gray-500 mb-6">You do not have permission to view this page.</p>
           <Link href="/" className="inline-block bg-gray-900 text-white font-bold px-6 py-2.5 rounded-xl hover:bg-gray-800 transition shadow-sm">
             Return Home
           </Link>
         </div>
      </div>
    );
  }

  const { id } = await props.params;

  const limit = 50;

  // Fetch the shop and initial paginated products chunk
  const shop = await prisma.shop.findUnique({
    where: { id },
    include: {
      products: { 
        where: { deletedAt: null },
        select: {
          id: true,
          name: true,
          image: true,
          createdAt: true,
          category: { select: { name: true } }
        },
        orderBy: { createdAt: 'desc' },
        take: limit + 1
      },
      shopUsers: { include: { user: true } },
      _count: { select: { products: { where: { deletedAt: null } } } }
    }
  });

  if (!shop) notFound();

  let initialNextCursor = null;
  let initialProducts = shop.products;
  if (initialProducts.length > limit) {
    const nextItem = initialProducts.pop();
    initialNextCursor = nextItem!.id;
  }

  const ownerEmail = shop.shopUsers[0]?.user?.email || 'No owner email attached';
  
  // The same plan list as the dashboard, and the limits the shop's plan really gives it.
  const [plans, defaults] = await Promise.all([
    getPlanCatalog(),
    getPlanDefaultLimits(shop.plan),
  ]);
  const currentPlanId = matchPlanId(plans, shop.plan);
  const currentPlanName = plans.find((p) => p.id === currentPlanId)?.name ?? shop.plan;

  // CSV Template Data (with UTF-8 BOM to preserve Khmer/Chinese in Excel)
  const csvTemplate = "data:text/csv;charset=utf-8,%EF%BB%BF" + encodeURIComponent(
    "Category Name,Product Name,Khmer Name,Chinese Name,Price,Discount,Preparation Time,Image URL,Popular,Description,Variants\n" +
    "Coffee,Latte,ឡាតេ,拿铁,3.50,0,5min,https://images.unsplash.com/photo-1546069901-ba9599a7e63c,TRUE,Delicious espresso with steamed milk,Hot:3.50|Iced:3.75|Frappe:4.25\n" +
    "Coffee,Americano,អាមេរិកាណូ,美式咖啡,2.50,0,5min,,FALSE,Espresso with water,Hot|Iced:2.75\n" +
    "Bakery,Croissant,,,2.00,0,3min,,FALSE,Butter croissant,"
  );

  return (
    <div className="min-h-screen bg-[#F9FAFB] p-4 md:p-8 font-sans text-gray-800">
      <div className="max-w-5xl mx-auto mt-10 space-y-8">
        
        {/* --- HEADER --- */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Link href="/superadmin" className="p-2 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition">
              <ArrowLeft size={20} className="text-gray-500" />
            </Link>
            <div>
              <h1 className="text-2xl font-extrabold text-gray-900 flex items-center gap-2">
                <span className={shop.deletedAt ? 'line-through text-gray-400' : ''}>{shop.name}</span>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wide ${shop.status === 'ACTIVE' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                  {shop.status}
                </span>
                {shop.deletedAt && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wide bg-gray-200 text-gray-600">
                    DELETED
                  </span>
                )}
              </h1>
              <p className="text-sm font-medium text-gray-500">{ownerEmail}</p>
            </div>
          </div>
          
          <a href={`/${shop.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 bg-white border border-gray-200 px-4 py-2 rounded-xl text-sm font-bold text-gray-700 hover:text-blue-600 transition shadow-sm">
            <ExternalLink size={16} /> <span className="truncate max-w-[120px]">/{shop.id}</span>
          </a>
        </div>

        {/* --- SHOP DETAILS CARDS --- */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-6 rounded-3xl shadow-sm border border-gray-100 flex flex-col justify-center">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Current Plan</p>
            <form action={async (fd: FormData) => {
              'use server';
              await updateShopPlan(fd);
            }} className="flex items-center gap-2 mt-1">
               <input type="hidden" name="id" value={shop.id} />
               <select name="plan" defaultValue={currentPlanId ?? shop.plan} className="bg-gray-50 border border-gray-200 text-sm font-bold text-gray-900 rounded-xl px-3 py-2 outline-none w-full cursor-pointer">
                 {/* A plan value with no matching plan is shown as-is, so Save never changes it by accident. */}
                 {!currentPlanId && <option value={shop.plan}>{shop.plan} (not set up)</option>}
                 {plans.filter((p) => p.status === 'ACTIVE' || p.id === currentPlanId).map((p) => (
                   <option key={p.id} value={p.id}>{p.name}</option>
                 ))}
               </select>
               <button type="submit" className="bg-blue-600 text-white text-xs font-bold px-3 py-2.5 rounded-xl hover:bg-blue-700 transition">Save</button>
            </form>
          </div>
          
          <div className="bg-white p-6 rounded-3xl shadow-sm border border-gray-100 flex flex-col justify-center">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">Trial Status</p>
            <p className="text-lg font-bold text-gray-900">
              {shop.trialEndsAt && new Date() < shop.trialEndsAt ? (
                <span className="text-blue-600">Ends {shop.trialEndsAt.toLocaleDateString()}</span>
              ) : 'Expired / N/A'}
            </p>
          </div>

          <div className="bg-white p-6 rounded-3xl shadow-sm border border-gray-100 flex flex-col justify-between">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Access Control</p>
            <form action={async (fd: FormData) => {
              'use server';
              await toggleShopStatus(fd);
            }}>
              <input type="hidden" name="id" value={shop.id} />
              <input type="hidden" name="currentStatus" value={shop.status === 'ACTIVE' ? 'true' : 'false'} />
              <button type="submit" className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold transition-all ${shop.status === 'ACTIVE' ? 'bg-amber-50 text-amber-600 hover:bg-amber-100' : 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100'}`}>
                {shop.status === 'ACTIVE' ? <><PowerOff size={16} /> Lock Shop</> : <><Power size={16} /> Unlock Shop</>}
              </button>
            </form>
          </div>

          <div className="bg-white p-6 rounded-3xl shadow-sm border border-gray-100 flex flex-col justify-between h-full">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-4">Danger Zone</p>
            {shop.deletedAt ? (
              <div className="space-y-3">
                <form action={async (fd: FormData) => {
                  'use server';
                  await restoreShop(fd);
                }}>
                  <input type="hidden" name="id" value={shop.id} />
                  <button type="submit" className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-50 text-emerald-600 hover:bg-emerald-500 hover:text-white rounded-xl text-sm font-bold transition-all shadow-sm">
                    <RefreshCw size={16} /> Restore Shop
                  </button>
                </form>

                <form action={async (fd: FormData) => {
                  'use server';
                  if (fd.get('confirmDelete') === 'on') {
                    const res = await deleteShop(fd);
                    if (res?.warning) {
                      redirect(`/superadmin?msg=${encodeURIComponent(res.warning)}`);
                    }
                  }
                }} className="border border-red-100 bg-red-50 p-3 rounded-2xl space-y-3">
                  <input type="hidden" name="id" value={shop.id} />
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="checkbox" name="confirmDelete" required className="mt-0.5" />
                    <span className="text-[11px] font-bold text-red-800 leading-tight">
                      I understand this will permanently erase all data. This cannot be undone.
                    </span>
                  </label>
                  <button type="submit" className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-red-600 text-white hover:bg-red-700 rounded-xl text-sm font-bold transition-all shadow-sm">
                    <Trash2 size={16} /> Delete Permanently
                  </button>
                </form>
              </div>
            ) : (
              <form action={async (fd: FormData) => {
                'use server';
                await softDeleteShop(fd);
              }} className="mt-auto">
                <input type="hidden" name="id" value={shop.id} />
                <button type="submit" className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-red-50 text-red-600 hover:bg-red-500 hover:text-white rounded-xl text-sm font-bold transition-all shadow-sm">
                  <Trash2 size={16} /> Soft Delete Shop
                </button>
              </form>
            )}
          </div>
        </div>

        {/* --- TELEGRAM NOTIFICATIONS (staff calls & new-order alerts need this on) --- */}
        <SuperAdminTelegramToggle
          shopId={shop.id}
          initialStatus={shop.telegramNotificationsEnabled}
          shopName={shop.name}
        />

        {/* --- MENU IMPORT MODULE (UPGRADED UI) --- */}
        <div className="bg-white p-6 md:p-8 rounded-3xl shadow-sm border border-gray-100">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 border-b border-gray-100 pb-6">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-blue-50 text-blue-600 rounded-2xl">
                <Upload size={22} />
              </div>
              <div>
                <h2 className="text-xl font-extrabold text-gray-900">Import Menu Data</h2>
                <p className="text-sm text-gray-500 font-medium mt-0.5">Bulk add categories and products</p>
              </div>
            </div>
            <a 
              href={csvTemplate} 
              download="menu_import_template.csv"
              className="inline-flex items-center justify-center gap-2 text-sm font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 px-5 py-2.5 rounded-xl transition shadow-sm border border-blue-100 shrink-0"
            >
              <Download size={16} /> Download CSV Template
            </a>
          </div>

          <div className="flex items-start gap-3 bg-amber-50/50 border border-amber-100 p-4 rounded-2xl mb-8">
            <AlertTriangle size={20} className="text-amber-500 mt-0.5 shrink-0" />
            <div>
              <h4 className="text-sm font-bold text-amber-900">Targeting: {shop.name}</h4>
              <p className="text-xs font-medium text-amber-700 mt-1 leading-relaxed">
                This import is scoped strictly to the currently selected shop. External configurations and cross-tenant data will remain completely unaffected.
              </p>
            </div>
          </div>

          <MenuImportClient shopId={shop.id} />

          {(
            <div className="mt-10 pt-8 border-t border-gray-100">
               <h3 className="text-sm font-bold text-gray-900 mb-5">Template Formatting Rules</h3>
               <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                 <div>
                   <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                     <CheckCircle2 size={14} className="text-gray-400" /> Required Columns
                   </h4>
                   <div className="flex flex-wrap gap-2.5">
                     <span className="text-xs text-gray-800 font-bold bg-gray-100 px-3 py-1.5 rounded-lg border border-gray-200 shadow-sm">Category Name</span>
                     <span className="text-xs text-gray-800 font-bold bg-gray-100 px-3 py-1.5 rounded-lg border border-gray-200 shadow-sm">Product Name</span>
                     <span className="text-xs text-gray-800 font-bold bg-gray-100 px-3 py-1.5 rounded-lg border border-gray-200 shadow-sm">Price</span>
                   </div>
                   <p className="text-xs font-medium text-gray-500 mt-3 leading-relaxed">Rows missing any of these values will be immediately rejected during validation.</p>
                 </div>
                 
                 <div>
                   <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-4">Optional Fields</h4>
                   <div className="flex flex-wrap gap-2.5">
                     <span className="text-xs text-gray-600 font-medium bg-white px-3 py-1.5 rounded-lg border border-gray-200 border-dashed">Preparation Time</span>
                     <span className="text-xs text-gray-600 font-medium bg-white px-3 py-1.5 rounded-lg border border-gray-200 border-dashed">Khmer Name</span>
                     <span className="text-xs text-gray-600 font-medium bg-white px-3 py-1.5 rounded-lg border border-gray-200 border-dashed">Chinese Name</span>
                     <span className="text-xs text-gray-600 font-medium bg-white px-3 py-1.5 rounded-lg border border-gray-200 border-dashed">Discount</span>
                     <span className="text-xs text-gray-600 font-medium bg-white px-3 py-1.5 rounded-lg border border-gray-200 border-dashed">Image URL</span>
                     <span className="text-xs text-gray-600 font-medium bg-white px-3 py-1.5 rounded-lg border border-gray-200 border-dashed">Popular</span>
                     <span className="text-xs text-gray-600 font-medium bg-white px-3 py-1.5 rounded-lg border border-gray-200 border-dashed">Description</span>
                     <span className="text-xs text-blue-700 font-bold bg-blue-50 px-3 py-1.5 rounded-lg border border-blue-200 border-dashed">Variants</span>
                   </div>
                   <p className="text-xs font-medium text-gray-500 mt-3 leading-relaxed">
                     <span className="font-bold text-gray-700">Variants</span> lets one drink have several types, each with its own price, e.g.{' '}
                     <code className="font-mono text-[11px] bg-gray-100 px-1.5 py-0.5 rounded">Hot:2.50|Iced:2.75|Frappe:3.25</code>.
                     Separate types with <code className="font-mono text-[11px] bg-gray-100 px-1 rounded">|</code>. A type with no price (e.g. <code className="font-mono text-[11px] bg-gray-100 px-1 rounded">Hot</code>) uses the row&apos;s Price. Leave it empty for a single-price item.
                   </p>
                 </div>
               </div>
            </div>
          )}
        </div>

        {/* --- PER-SHOP OVERRIDES --- */}
        <div className="bg-white p-6 rounded-3xl shadow-sm border border-gray-100">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 mb-4">
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-wider">Plan Limit Overrides</p>
              <p className="text-[10px] text-gray-500 mt-0.5">Leave blank to use default plan limits</p>
            </div>
            <span className="text-[10px] font-bold bg-gray-100 text-gray-600 px-3 py-1 rounded-full uppercase tracking-wider">
              {currentPlanName} Defaults
            </span>
          </div>
          
          <form action={async (fd: FormData) => {
            'use server';
            await updateShopLimits(fd);
          }} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <input type="hidden" name="id" value={shop.id} />

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">Max Products (Def: {defaults.maxProducts})</label>
              <input type="number" name="overrideMaxProducts" defaultValue={shop.overrideMaxProducts ?? ''} placeholder={`Default: ${defaults.maxProducts}`} className="w-full bg-gray-50 border border-gray-200 text-sm font-bold text-gray-900 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-gray-900 transition-all" />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">Max Categories (Def: {defaults.maxCategories})</label>
              <input type="number" name="overrideMaxCategories" defaultValue={shop.overrideMaxCategories ?? ''} placeholder={`Default: ${defaults.maxCategories}`} className="w-full bg-gray-50 border border-gray-200 text-sm font-bold text-gray-900 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-gray-900 transition-all" />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">Max Banners (Def: {defaults.maxBanners})</label>
              <input type="number" name="overrideMaxBanners" defaultValue={shop.overrideMaxBanners ?? ''} placeholder={`Default: ${defaults.maxBanners}`} className="w-full bg-gray-50 border border-gray-200 text-sm font-bold text-gray-900 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-gray-900 transition-all" />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">Header Style Override</label>
              <select name="overrideHeaderStyle" defaultValue={shop.overrideHeaderStyle ?? ''} className="w-full bg-gray-50 border border-gray-200 text-sm font-bold text-gray-900 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-gray-900 transition-all cursor-pointer">
                 <option value="">No Override</option>
                 <option value="design1">Design 1</option>
                 <option value="design2">Design 2</option>
                 <option value="design3">Design 3</option>
                 <option value="design4">Design 4</option>
                 <option value="design5">Design 5 (PRO)</option>
                 <option value="design6">Design 6 (PRO)</option>
                 <option value="design7">Design 7 (PRO)</option>
              </select>
            </div>

            <div className="col-span-1 sm:col-span-2 lg:col-span-4 flex justify-end mt-2">
              <button type="submit" className="bg-gray-900 text-white text-xs font-bold px-5 py-2.5 rounded-xl hover:bg-gray-800 transition-colors shadow-sm">
                Save Overrides
              </button>
            </div>
          </form>
        </div>

        {/* --- INVENTORY MODERATION (DELETE) --- */}
        <MenuModerationClient 
          shopId={shop.id} 
          initialProducts={initialProducts as any} 
          initialNextCursor={initialNextCursor} 
          totalProducts={shop._count.products} 
          isDeleted={!!shop.deletedAt} 
        />

      </div>
    </div>
  );
}