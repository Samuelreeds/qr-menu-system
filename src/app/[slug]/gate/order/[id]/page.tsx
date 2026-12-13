// src/app/[slug]/gate/order/[id]/page.tsx
// The customer's order status after sending a gate order. The link carries the order's private
// token (?t=...); without the right token nothing about the order is shown.
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { readGateOrderStatus } from '@/lib/gate-orders';
import GateOrderStatusClient from './GateOrderStatusClient';

export const revalidate = 0;

export default async function GateOrderStatusPage({ params, searchParams }: {
  params: Promise<{ slug: string; id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { slug, id } = await params;
  const sp = searchParams ? await searchParams : {};
  const token = Array.isArray(sp.t) ? sp.t[0] : sp.t;

  const [status, shop] = await Promise.all([
    readGateOrderStatus(prisma, id, token),
    prisma.shop.findFirst({ where: { OR: [{ slug }, { id: slug }] }, select: { id: true, slug: true, name: true, settings: { select: { name: true, logo: true, themeColor: true } } } }),
  ]);
  if (!status || !shop) notFound();

  // a table order goes back to that table's menu; a gate order to the gate page
  let menuHref = `/${shop.slug}/gate`;
  if (status.source === 'TABLE' && status.tableLabel) {
    const table = await prisma.table.findFirst({ where: { shopId: shop.id, label: status.tableLabel }, select: { id: true } });
    menuHref = table ? `/${shop.slug}?tableId=${encodeURIComponent(table.id)}` : `/${shop.slug}`;
  }

  return (
    <GateOrderStatusClient
      orderId={id}
      token={token!}
      initial={status}
      menuHref={menuHref}
      shop={{ slug: shop.slug, name: shop.settings?.name || shop.name, logo: shop.settings?.logo || null, themeColor: shop.settings?.themeColor || '#111827' }}
    />
  );
}
