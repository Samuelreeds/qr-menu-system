// src/app/[slug]/page.tsx
import { notFound } from 'next/navigation';
import MenuClient from '@/components/shared/MenuClient';
import CustomerEntryGate from '@/components/shared/CustomerEntryGate';
import { loadShopMenu } from './load-menu';

export const revalidate = 0;

export default async function ShopMenuPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const resolvedParams = await params;
  const resolvedSearchParams = searchParams ? await searchParams : {};

  const rawTableId = resolvedSearchParams.tableId;
  const tableId = Array.isArray(rawTableId) ? rawTableId[0] : rawTableId;

  const menu = await loadShopMenu(resolvedParams.slug, tableId);
  if (!menu) notFound();

  return (
    <main className="relative min-h-screen">
      <CustomerEntryGate
        shopId={menu.shop.id}
        shopSlug={menu.shop.slug}
        shopName={menu.settings.name}
        tableContext={menu.tableContext}
        isStaffCallActive={menu.isStaffCallActive}
      />
      <MenuClient
        initialProducts={menu.products}
        categories={menu.categories}
        shopSettings={menu.settings}
        banners={menu.banners}
        multiLanguageEnabled={menu.multiLanguageEnabled}
        featCampaign={menu.canUseCampaign}
        promotions={menu.promotions}
        pairings={menu.pairings}
        isStaffCallActive={menu.isStaffCallActive}
        tableContext={menu.tableContext}
        shopId={menu.shop.id}
        shopSlug={menu.shop.slug}
        gateOrdering={menu.tableOrderingOpen && menu.tableContext.tableId
          ? { slug: menu.shop.slug, tableId: menu.tableContext.tableId, tableLabel: menu.tableContext.tableLabel }
          : null}
      />
    </main>
  );
}
