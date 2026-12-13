'use client';
// Live status of one gate order on the customer's phone: refreshes every 10 seconds until the
// order is finished or cancelled.
import { useEffect, useState } from 'react';
import { CheckCircle2, ChefHat, Clock, XCircle } from 'lucide-react';
import { getGateOrderStatus } from '@/lib/actions';
import type { GateOrderStatus } from '@/lib/gate-orders';

const POLL_MS = 10_000;

const STEPS = [
  { key: 'PENDING', label: 'Received', icon: Clock },
  { key: 'PREPARING', label: 'Preparing', icon: ChefHat },
  { key: 'COMPLETED', label: 'Done', icon: CheckCircle2 },
] as const;

export default function GateOrderStatusClient({ orderId, token, initial, shop, menuHref }: {
  orderId: string; token: string; initial: GateOrderStatus;
  shop: { slug: string; name: string; logo: string | null; themeColor: string };
  /** Where "Order again" / "Order more" goes: the gate page, or the table's menu. */
  menuHref: string;
}) {
  const [order, setOrder] = useState(initial);
  const atTable = order.source === 'TABLE';
  const finished = order.status === 'COMPLETED' || order.status === 'CANCELLED';

  useEffect(() => {
    if (finished) return;
    const id = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const next = await getGateOrderStatus(orderId, token).catch(() => null);
      if (next) setOrder(next);
    }, POLL_MS);
    return () => clearInterval(id);
  }, [orderId, token, finished]);

  const stepIndex = STEPS.findIndex((s) => s.key === order.status);
  const color = shop.themeColor;

  return (
    <main className="min-h-screen bg-gray-50 p-5 font-sans flex justify-center">
      <div className="w-full max-w-md space-y-5 pt-6">
        <div className="text-center">
          {shop.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shop.logo} alt="" className="w-16 h-16 object-contain mx-auto mb-3 rounded-2xl" />
          ) : null}
          <p className="font-bold text-gray-700">{shop.name}</p>
        </div>

        <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-6 text-center">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Your order number</p>
          <p className="text-6xl font-black tracking-tight my-2" style={{ color }}>{order.orderNumber}</p>
          <p className="text-sm text-gray-500">{atTable ? `Table ${order.tableLabel || ''} · we bring it to your table.` : 'Show this number at the window.'}</p>

          {order.status === 'CANCELLED' ? (
            <div className="mt-6 flex items-center justify-center gap-2 text-red-700 bg-red-50 rounded-2xl p-4 font-bold">
              <XCircle size={20} /> This order was cancelled. Please ask {atTable ? 'the staff' : 'at the window'}.
            </div>
          ) : (
            <div className="mt-6 flex items-center justify-between">
              {STEPS.map((s, i) => {
                const done = i <= stepIndex;
                const Icon = s.icon;
                return (
                  <div key={s.key} className="flex-1 flex flex-col items-center gap-1.5">
                    <span className={`w-11 h-11 rounded-full flex items-center justify-center ${done ? 'text-white' : 'bg-gray-100 text-gray-400'}`} style={done ? { backgroundColor: color } : {}}>
                      <Icon size={20} />
                    </span>
                    <span className={`text-xs font-bold ${done ? 'text-gray-900' : 'text-gray-400'}`}>{s.label}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-6">
          <div className="space-y-2.5">
            {order.items.map((i, idx) => (
              <div key={idx} className="flex justify-between gap-3 text-sm">
                <span className="text-gray-800"><span className="font-bold">{i.quantity}×</span> {i.name}{i.size ? ` (${i.size})` : ''}</span>
                <span className="font-semibold text-gray-700">${(i.price * i.quantity).toFixed(2)}</span>
              </div>
            ))}
          </div>
          <div className="border-t border-gray-100 mt-4 pt-4 flex justify-between items-center">
            <span className="font-bold text-gray-700">Total</span>
            <span className="text-2xl font-extrabold" style={{ color }}>${order.total.toFixed(2)}</span>
          </div>
          <p className="text-xs font-semibold mt-2 text-gray-500">
            {order.isPaid ? 'Paid. Thank you!' : atTable ? 'Pay at the counter when you are done.' : 'Pay at the window when you collect your order.'}
            {order.phoneEnding ? ` · Phone ending ${order.phoneEnding}` : ''}
          </p>
        </div>

        {(finished || atTable) && (
          <a href={menuHref} className="block text-center font-bold py-4 rounded-2xl text-white" style={{ backgroundColor: color }}>{atTable && !finished ? 'Order more' : 'Order again'}</a>
        )}
        {!finished && <p className="text-center text-xs text-gray-400">This page updates by itself.</p>}
      </div>
    </main>
  );
}
