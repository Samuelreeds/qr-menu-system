// src/app/[slug]/gate/page.tsx
// Ordering from the gate: the QR at the shop's gate opens this page. The customer orders on their
// phone and pays at the pickup window. Open only when the plan allows it and the owner turned it on.
import { notFound } from 'next/navigation';
import Link from 'next/link';
import MenuClient from '@/components/shared/MenuClient';
import { loadShopMenu } from '../load-menu';

export const revalidate = 0;

const noTable = { isValid: false, tableId: null, tableLabel: null };

export default async function GateOrderPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const menu = await loadShopMenu(slug);
  if (!menu) notFound();

  if (!menu.gateOrderingOpen) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6 font-sans">
        <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-8 max-w-sm w-full text-center">
          {menu.settings.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={menu.settings.logo} alt="" className="w-20 h-20 object-contain mx-auto mb-4 rounded-2xl" />
          ) : null}
          <h1 className="text-xl font-extrabold text-gray-900 mb-2">{menu.settings.name}</h1>
          <p className="text-gray-600 mb-6">Ordering from the gate is not available right now. Please order at the window.</p>
          <Link href={`/${menu.shop.slug}`} className="inline-block bg-gray-900 text-white font-bold px-6 py-3 rounded-2xl">See the menu</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="relative min-h-screen">
      <MenuClient
        initialProducts={menu.products}
        categories={menu.categories}
        shopSettings={menu.settings}
        banners={menu.banners}
        multiLanguageEnabled={menu.multiLanguageEnabled}
        featCampaign={menu.canUseCampaign}
        promotions={menu.promotions}
        pairings={menu.pairings}
        isStaffCallActive={false}
        tableContext={noTable}
        shopId={menu.shop.id}
        shopSlug={menu.shop.slug}
        gateOrdering={{ slug: menu.shop.slug }}
      />
    </main>
  );
}
