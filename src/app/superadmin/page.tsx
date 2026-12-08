
import { prisma } from '@/lib/prisma';
import SuperAdminClient from './SuperAdminClient';
import { getPlanCatalog, matchPlanId } from '@/lib/plans';
import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { verifySuperAdmin } from '@/lib/actions';
import Link from 'next/link';

// Force dynamic rendering to ensure stats are always up to date
export const revalidate = 0; 

export default async function SuperAdminPage(props: { searchParams?: Promise<{ [key: string]: string | undefined }> }) {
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
           <p className="text-gray-500 mb-6">You do not have permission to view the SuperAdmin dashboard.</p>
           <Link href="/" className="inline-block bg-gray-900 text-white font-bold px-6 py-2.5 rounded-xl hover:bg-gray-800 transition shadow-sm">
             Return Home
           </Link>
         </div>
      </div>
    );
  }

  // OPTIMIZATION: Pagination Logic
  const searchParams = await props.searchParams;
  const pageParam = parseInt(searchParams?.page || '1', 10);
  const page = isNaN(pageParam) ? 1 : Math.max(1, pageParam);
  const limit = 25;
  const skip = (page - 1) * limit;

  // OPTIMIZATION: Query only necessary fields and use DB count for stats to drastically reduce memory footprint
  const [
    shops, 
    totalShops,
    activeShops,
    paidShops,
    invites, 
    users
  ] = await Promise.all([
    prisma.shop.findMany({
      select: {
        id: true,
        name: true,
        slug: true,
        plan: true,
        status: true,
        deletedAt: true,
        createdAt: true
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit
    }),
    prisma.shop.count(),
    prisma.shop.count({ where: { status: 'ACTIVE', deletedAt: null } }),
    prisma.shop.count({ where: { plan: { not: 'FREE' } } }),
    prisma.invite.findMany({ 
      select: {
        id: true,
        token: true,
        shopName: true,
        isUsed: true,
        expiresAt: true,
        createdAt: true
      },
      orderBy: { createdAt: 'desc' } 
    }),
    prisma.user.findMany({ 
      select: {
        id: true,
        email: true,
        role: true,
        isSuperAdmin: true
      },
      orderBy: { id: 'desc' } 
    })
  ]);

  const shopStats = {
    total: totalShops,
    active: activeShops,
    paid: paidShops,
    currentPage: page,
    totalPages: Math.ceil(totalShops / limit)
  };

  const finalPlans = await getPlanCatalog();

  // Which plan in the list each shop is on (sign-up stores e.g. "BASIC" for the plan with slug "basic").
  const shopsWithPlan = shops.map((shop) => ({ ...shop, planOptionId: matchPlanId(finalPlans, shop.plan) }));

  return <SuperAdminClient shops={shopsWithPlan} invites={invites} users={users} plans={finalPlans} shopStats={shopStats} />;
}