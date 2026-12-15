// src/app/admin/page.tsx
import { prisma } from '@/lib/prisma';
import { getServerSession } from 'next-auth';
import AdminDashboard from '@/features/admin/AdminDashboard';
import { getShopPlanState, getShopLimitsAndFeatures } from '@/lib/shop-guard';
import { redirect } from 'next/navigation';
import { ShiftProvider } from '@/context/ShiftContext'; // <--- ADDED IMPORT
import { isExpiredDemo } from '@/lib/demo';

export const revalidate = 0;

export default async function AdminPage() {
  const session = await getServerSession();
  if (!session?.user?.email) redirect('/login');

  const user = await prisma.user.findUnique({
    where: { email: session.user.email },
    include: { shopUsers: { include: { shop: true } } }
  });

  if (!user || user.shopUsers.length === 0) redirect('/register');

  const shopUser = user.shopUsers[0];
  const shop = shopUser.shop;
  const shopId = shop.id;

  if (isExpiredDemo(shop)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F9FAFB] p-4 font-sans text-center">
        <div className="bg-white p-8 rounded-3xl shadow-sm border border-gray-200 max-w-md w-full">
          <h1 className="text-2xl font-black text-gray-900 mb-2">Demo Ended</h1>
          <p className="text-gray-500 text-sm mb-8 leading-relaxed">
            Demo accounts last 24 hours, and this one has ended. Its data is being deleted. You can start a new demo from the homepage.
          </p>
          <a href="/" className="inline-flex w-full justify-center bg-gray-900 text-white px-6 py-3.5 rounded-xl font-bold shadow-md hover:bg-gray-800 transition-all active:scale-[0.98]">
            Back to Homepage
          </a>
        </div>
      </div>
    );
  }

  if (shop.status === 'LOCKED' || (shop as any).deletedAt) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F9FAFB] p-4 font-sans text-center">
        <div className="bg-white p-8 rounded-3xl shadow-sm border border-gray-200 max-w-md w-full">
          <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
            </svg>
          </div>
          <h1 className="text-2xl font-black text-gray-900 mb-2">Shop Suspended</h1>
          <p className="text-gray-500 text-sm mb-8 leading-relaxed">
            This shop has been locked or deactivated by the administrator. Please contact support if you believe this is an error.
          </p>
          <a href="/login" className="inline-flex w-full justify-center bg-gray-900 text-white px-6 py-3.5 rounded-xl font-bold shadow-md hover:bg-gray-800 transition-all active:scale-[0.98]">
            Return to Login
          </a>
        </div>
      </div>
    );
  }

  const twoDaysAgo = new Date();
  twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);
  twoDaysAgo.setHours(0, 0, 0, 0);

  const [
    planState,
    planLimits,
    categories,
    rawProducts,
    banners,
    dbSettings,
    dbPlan,
    orders,
    ingredients,
    toppings,
    promotions
  ] = await Promise.all([
    getShopPlanState(shopId),
    getShopLimitsAndFeatures(shopId),
    prisma.category.findMany({
      where: { shopId },
      orderBy: { sortOrder: 'asc' }
    }),
    prisma.product.findMany({
      where: { shopId, deletedAt: null },
      include: { variants: true, ingredients: true },
      orderBy: { createdAt: 'desc' }
    }),
    prisma.banner.findMany({
      where: { shopId, deletedAt: null },
      orderBy: { sortOrder: 'asc' }
    }),
    prisma.shopSettings.findUnique({
      where: { shopId }
    }),
    shop.plan
      ? (prisma as any).plan.findFirst({
          where: { OR: [{ id: shop.plan }, { slug: shop.plan.toLowerCase() }] }
        }).catch(() => null)
      : Promise.resolve(null),
    prisma.order.findMany({
      where: { 
        shopId,
        createdAt: { gte: twoDaysAgo } 
      },
      orderBy: { createdAt: 'desc' },
      include: { items: true }
    }),
    prisma.ingredient.findMany({
      where: { shopId },
      orderBy: { name: 'asc' }
    }),
    (prisma as any).topping.findMany({
      where: { shopId },
      orderBy: { name: 'asc' }
    }),
    // Campaign deals (Admin → Campaigns). [] before the Promotion table exists.
    (prisma as any).promotion.findMany({ where: { shopId }, orderBy: { createdAt: 'desc' } }).catch(() => [])
  ]);

  const rawPlanId = planState?.plan as string;
  const currentPlanName = dbPlan?.name || (rawPlanId && rawPlanId.length > 15 ? 'PRO' : rawPlanId) || 'FREE';

  const canUseCampaign = !!(planLimits as any)?.featCampaign;
  const canUsePos = !!(planLimits as any)?.featPos;

  const formattedCategories = categories.map((c) => ({
    id: c.id,
    name: c.name,
    name_kh: c.name_kh,
    name_zh: c.name_zh,
    sortOrder: c.sortOrder,
    discount: canUseCampaign ? c.discount : 0,
    isDrink: (c as any).isDrink || false 
  }));

  // Products' categories come from the shop's own category list, already loaded above.
  const categoryById = new Map(categories.map((c) => [c.id, c]));

  const formattedProducts = rawProducts.map((p) => ({
    id: p.id,
    name: p.name,
    name_kh: p.name_kh,
    name_zh: p.name_zh,
    price: p.price,
    variants: p.variants, 
    ingredients: p.ingredients, 
    image: p.image,
    category: {
      id: p.categoryId,
      name: categoryById.get(p.categoryId)?.name ?? 'Uncategorized',
      discount: canUseCampaign ? (categoryById.get(p.categoryId)?.discount ?? 0) : 0
    },
    time: p.time || '15min',
    isPopular: p.isPopular,
    isSoldOut: p.isSoldOut,
    discount: canUseCampaign ? p.discount : 0,
    description: p.description || ''
  }));

  const settings = dbSettings || {
    id: 'default',
    name: shop.name || 'My Shop',
    name_kh: '',
    nameDisplay: 'EN',
    address: '',
    phone: '',
    openingHours: '',
    themeColor: '#000000',
    headerDesign: 'design1',
    logo: '',
    socials: '[]',
    shopId: shopId
  };

  return (
    // <--- ADDED SHIFT PROVIDER WRAPPER
    <ShiftProvider>
      <AdminDashboard
        shopId={shopId}
        categories={formattedCategories}
        products={formattedProducts}
        settings={settings as any}
        shopSlug={shop.slug || shop.id}
        banners={banners}
        shopPlan={currentPlanName}
        planLimits={planLimits}
        callStaffEnabled={(shop as any).callStaffEnabled ?? true}
        telegramChatId={(shop as any).telegramChatId ?? null}
        staffCallTopicId={(shop as any).staffCallTopicId ?? null}
        newOrderTopicId={(shop as any).newOrderTopicId ?? null}
        telegramNotificationsEnabled={(shop as any).telegramNotificationsEnabled ?? false}
        featCampaign={canUseCampaign}
        featPos={canUsePos}
        userEmail={user.email}
        userRole={shopUser.role}
        orders={orders}
        ingredients={ingredients}
        toppings={toppings} 
        promotions={(promotions as any[]).map((p) => ({ ...p, startsAt: p.startsAt ? new Date(p.startsAt).toISOString() : null, endsAt: p.endsAt ? new Date(p.endsAt).toISOString() : null, createdAt: undefined, updatedAt: undefined }))}
      />
    </ShiftProvider>
  );
}