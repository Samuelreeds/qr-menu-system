'use client';
// Admin page: notices new gate orders (customers ordering from the gate QR). Every 20 seconds,
// while the tab is visible, it asks for the newest gate order; when a new one appears it plays a
// short chime, shows a banner and reloads the page data so the order shows up in Orders.
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DoorOpen, X } from 'lucide-react';
import { getLatestGateOrder } from '@/lib/actions';

const POLL_MS = 20_000;

function chime() {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    [880, 1175].forEach((f, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.start(t); o.stop(t + 0.32);
    });
    setTimeout(() => ctx.close(), 1000);
  } catch { /* the browser blocked sound until the page is clicked */ }
}

export default function GateOrderWatcher({ onOpenOrders }: { onOpenOrders?: () => void }) {
  const router = useRouter();
  const lastSeen = useRef<string | null | undefined>(undefined); // undefined = not checked yet
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      const latest = await getLatestGateOrder().catch(() => undefined);
      if (stopped || latest === undefined) return;
      const id = latest?.id ?? null;
      if (lastSeen.current !== undefined && id && id !== lastSeen.current) {
        setBanner(latest?.tableLabel ? `New table order · Table ${latest.tableLabel}` : `New gate order ${latest?.orderNumber || ''}`.trim());
        chime();
        router.refresh();
      }
      lastSeen.current = id;
    };
    check();
    const t = setInterval(check, POLL_MS);
    return () => { stopped = true; clearInterval(t); };
  }, [router]);

  if (!banner) return null;
  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[200] print:hidden">
      <div className="flex items-center gap-3 bg-gray-900 text-white pl-4 pr-2 py-2.5 rounded-2xl shadow-2xl">
        <DoorOpen size={18} className="text-amber-400" />
        <button type="button" onClick={() => { onOpenOrders?.(); setBanner(null); }} className="text-sm font-bold">
          {banner} · View
        </button>
        <button type="button" onClick={() => setBanner(null)} className="p-1.5 rounded-full hover:bg-white/10" aria-label="Dismiss"><X size={16} /></button>
      </div>
    </div>
  );
}
