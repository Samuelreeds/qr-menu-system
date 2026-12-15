'use client';
// The order bar and checkout sheet for customer ordering: from the gate (review items, give a
// phone number, send; pay at the pickup window) or from a table QR (no phone: the table is
// enough; pay at the counter later). No payment step here.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShoppingBag, ChevronRight, X, Minus, Plus, Loader2, Phone, Clock } from 'lucide-react';
import { submitGateOrder } from '@/lib/actions';
import { phoneKey, type GateCart } from './useGateCart';

export default function GateOrderPanel({ slug, cart, themeColor, tableId = null, tableLabel = null, deals = null }: {
  slug: string; cart: GateCart; themeColor: string; tableId?: string | null; tableLabel?: string | null;
  /** campaign deals preview; the server works out the real discount */
  deals?: { discount: number; applied: { id: string; name: string; amount: number }[] } | null;
}) {
  const dealOff = Math.min(deals?.discount || 0, cart.totals.total);
  const payTotal = Math.round((cart.totals.total - dealOff) * 100) / 100;
  const atTable = !!tableId;
  const router = useRouter();
  const [sheetOpen, setOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
     
    try { setPhone(localStorage.getItem(phoneKey) || ''); } catch { /* ignore */ }
  }, []);

  const open = sheetOpen && cart.totals.count > 0; // the sheet closes by itself when the last item is removed

  const send = async () => {
    setError(null);
    if (!atTable) {
      const digits = phone.replace(/[^\d]/g, '');
      if (digits.length < 8 || digits.length > 15) { setError('Please enter your phone number (8 to 15 digits).'); return; }
    }
    setSending(true);
    try {
      const res = await submitGateOrder({
        slug,
        ...(atTable ? { tableId } : { phone }),
        items: cart.items.map((i) => ({ productId: i.productId, variant: i.variant, qty: i.qty })),
      });
      if (!res.success) { setError(res.error); return; }
      if (!atTable) { try { localStorage.setItem(phoneKey, phone); } catch { /* ignore */ } }
      cart.setLastOrder({ id: res.orderId, token: res.token, orderNumber: res.orderNumber, at: Date.now() });
      cart.clear();
      router.push(`/${encodeURIComponent(res.shopSlug)}/gate/order/${encodeURIComponent(res.orderId)}?t=${encodeURIComponent(res.token)}`);
    } catch {
      setError('Could not send your order. Check your internet connection and try again.');
    } finally {
      setSending(false);
    }
  };

  const statusHref = cart.lastOrder
    ? `/${encodeURIComponent(slug)}/gate/order/${encodeURIComponent(cart.lastOrder.id)}?t=${encodeURIComponent(cart.lastOrder.token)}`
    : null;

  return (
    <>
      {/* Order in progress (shown when the cart is empty) */}
      {statusHref && cart.totals.count === 0 && (
        <div className="fixed bottom-6 left-0 w-full px-6 z-40">
          <a href={statusHref} className="max-w-md mx-auto bg-white border border-gray-200 text-gray-900 p-4 rounded-3xl shadow-2xl flex items-center justify-between">
            <span className="flex items-center gap-3 font-bold"><Clock size={20} style={{ color: themeColor }} /> Your order {cart.lastOrder!.orderNumber}</span>
            <span className="flex items-center gap-1 text-sm font-bold" style={{ color: themeColor }}>View status <ChevronRight size={18} /></span>
          </a>
        </div>
      )}

      {/* Order bar */}
      {cart.totals.count > 0 && !open && (
        <div className="fixed bottom-6 left-0 w-full px-6 z-40">
          <button type="button" onClick={() => setOpen(true)} className="w-full max-w-md mx-auto bg-gray-900 text-white p-4 rounded-3xl shadow-2xl flex items-center justify-between active:scale-[0.98] transition-transform">
            <span className="flex items-center gap-3">
              <span className="bg-white/10 p-2.5 rounded-full"><ShoppingBag size={20} /></span>
              <span className="flex flex-col items-start leading-none">
                <span className="font-bold text-lg">{cart.totals.count} item{cart.totals.count === 1 ? '' : 's'}</span>
                <span className="text-gray-400 text-xs mt-1">View order</span>
              </span>
            </span>
            <span className="flex items-center gap-3">
              <span className="font-bold text-xl">${payTotal.toFixed(2)}</span>
              <span className="text-white p-2 rounded-full" style={{ backgroundColor: themeColor }}><ChevronRight size={22} /></span>
            </span>
          </button>
        </div>
      )}

      {/* Checkout sheet */}
      {open && (
        <div className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center" onClick={() => !sending && setOpen(false)}>
          <div className="bg-white w-full max-w-md rounded-t-[32px] sm:rounded-[32px] max-h-[92vh] flex flex-col shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-gray-100">
              <h2 className="text-xl font-extrabold text-gray-900">{atTable ? `Your order · Table ${tableLabel || ''}` : 'Your order'}</h2>
              <button type="button" onClick={() => setOpen(false)} disabled={sending} className="p-2 rounded-full bg-gray-100 text-gray-600" aria-label="Close"><X size={18} /></button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
              {cart.items.map((i) => (
                <div key={i.key} className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-gray-900 truncate">{i.name}</p>
                    <p className="text-xs text-gray-500">{i.variant ? `${i.variant} · ` : ''}${i.unitPrice.toFixed(2)}</p>
                  </div>
                  <div className="flex items-center gap-2 bg-gray-100 rounded-full p-1">
                    <button type="button" onClick={() => cart.setQty(i.key, i.qty - 1)} disabled={sending} className="w-8 h-8 rounded-full bg-white flex items-center justify-center shadow-sm" aria-label="Less"><Minus size={14} /></button>
                    <span className="w-6 text-center font-bold">{i.qty}</span>
                    <button type="button" onClick={() => cart.setQty(i.key, i.qty + 1)} disabled={sending || i.qty >= 20} className="w-8 h-8 rounded-full bg-white flex items-center justify-center shadow-sm disabled:opacity-40" aria-label="More"><Plus size={14} /></button>
                  </div>
                  <span className="w-16 text-right font-bold">${(i.unitPrice * i.qty).toFixed(2)}</span>
                </div>
              ))}
            </div>

            <div className="px-6 pt-4 pb-6 border-t border-gray-100 space-y-4">
              {!atTable && <label className="block">
                <span className="block text-xs font-bold text-gray-500 uppercase tracking-widest mb-2">Phone number</span>
                <span className="flex items-center gap-2 border-2 border-gray-200 rounded-2xl px-4 focus-within:border-gray-900">
                  <Phone size={18} className="text-gray-400" />
                  <input
                    type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} disabled={sending}
                    placeholder="012 345 678" className="w-full py-3.5 outline-none text-base font-semibold bg-transparent"
                  />
                </span>
                <span className="block text-xs text-gray-500 mt-1.5">We only use it to reach you about this order.</span>
              </label>}

              {dealOff > 0 && <div className="space-y-1">
                {deals!.applied.map((d) => (
                  <div key={d.id} className="flex items-center justify-between text-sm font-bold text-emerald-700">
                    <span className="truncate pr-2">🎉 {d.name}</span><span className="shrink-0">-${d.amount.toFixed(2)}</span>
                  </div>
                ))}
              </div>}
              <div className="flex items-center justify-between">
                <span className="font-bold text-gray-700">Total</span>
                <span className="flex items-baseline gap-2">
                  {dealOff > 0 && <span className="text-sm font-bold text-gray-400 line-through">${cart.totals.total.toFixed(2)}</span>}
                  <span className="text-2xl font-extrabold" style={{ color: themeColor }}>${payTotal.toFixed(2)}</span>
                </span>
              </div>
              <p className="text-xs font-medium text-gray-500 -mt-2">{atTable ? 'We bring it to your table. Pay at the counter when you are done.' : 'Pay at the window when you collect your order.'}</p>

              {error && <p className="text-sm font-semibold text-red-700 bg-red-50 border border-red-100 rounded-xl p-3">{error}</p>}

              <button
                type="button" onClick={send} disabled={sending}
                className="w-full py-4 rounded-2xl text-white text-base font-extrabold flex items-center justify-center gap-2 shadow-lg disabled:opacity-70"
                style={{ backgroundColor: themeColor }}
              >
                {sending ? <><Loader2 size={20} className="animate-spin" /> Sending order...</> : 'Send order'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
