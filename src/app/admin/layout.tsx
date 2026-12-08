import { getServerSession } from 'next-auth';
import { checkShopAccess } from '@/lib/shop-guard';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
// Admin pages read the database for the current shop on every request; never prerender them at build time.
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // The signed-in user's shop, carried in the JWT (set at login), so no extra lookup is needed.
  const session = await getServerSession(authOptions);
  const shopId = (session as { user?: { shopId?: string | null } } | null)?.user?.shopId;

  if (shopId) {
    const access = await checkShopAccess(shopId);

    // ENFORCE THE KILL SWITCH
    if (!access.allowed && access.reason === 'LOCKED') {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F9FAFB] p-4 font-sans">
           <div className="bg-white p-8 rounded-3xl shadow-lg border border-red-100 text-center max-w-md w-full">
              <div className="w-16 h-16 bg-red-50 text-red-500 rounded-2xl flex items-center justify-center mx-auto mb-6">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
              </div>
              <h1 className="text-2xl font-extrabold text-gray-900 mb-2">Account Locked</h1>
              <p className="text-gray-500 text-sm font-medium">Your restaurant's account has been temporarily locked. Please contact the system administrator to settle your subscription and restore access.</p>
           </div>
        </div>
      );
    }
  }

  return <>{children}</>;
}
