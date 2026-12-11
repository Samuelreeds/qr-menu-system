'use client';
// Owner/admin card: switch "Order from the gate" on or off and get the gate QR code.
// Customers who scan it order on their phone (/{slug}/gate) and pay at the pickup window.
import { useEffect, useState } from 'react';
import { DoorOpen, Download, ExternalLink, Loader2, Lock, Copy, Check } from 'lucide-react';
import { getGateOrderingState, setGateOrdering } from '@/lib/actions';

export default function GateOrderingCard({ shopSlug }: { shopSlug: string }) {
  const [state, setState] = useState<{ allowed: boolean; enabled: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [origin, setOrigin] = useState('');
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
     
    setOrigin(window.location.origin);
    getGateOrderingState().then(setState).catch(() => setState({ allowed: false, enabled: false }));
  }, []);

  const gateUrl = `${origin}/${shopSlug}/gate`;
  const qrUrl = (size: number) => `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(gateUrl)}`;

  const toggle = async () => {
    if (!state) return;
    setSaving(true);
    setError(null);
    const res = await setGateOrdering(!state.enabled).catch(() => ({ success: false, error: 'Could not save the setting.' } as const));
    if (res.success) setState({ ...state, enabled: !state.enabled });
    else setError(res.error || 'Could not save the setting.');
    setSaving(false);
  };

  const download = async () => {
    try {
      setDownloading(true);
      const blob = await (await fetch(qrUrl(1000))).blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href; a.download = `${shopSlug}-Gate-Order-QR.png`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(href);
    } catch {
      setError('Could not download the QR code.');
    } finally {
      setDownloading(false);
    }
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(gateUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* ignore */ }
  };

  return (
    <div className="bg-white border border-gray-200 rounded-3xl p-6 shadow-sm mb-8">
      <div className="flex flex-col md:flex-row md:items-start gap-6">
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-2">
            <span className="p-2.5 rounded-2xl bg-gray-900 text-white"><DoorOpen size={20} /></span>
            <div>
              <h3 className="text-lg font-extrabold text-gray-900">Order from the gate</h3>
              <p className="text-sm text-gray-500">Customers scan the gate QR, order on their phone and pay at the window.</p>
            </div>
          </div>

          {!state ? (
            <div className="flex items-center gap-2 text-sm text-gray-500 mt-4"><Loader2 size={16} className="animate-spin" /> Loading...</div>
          ) : !state.allowed ? (
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-600 bg-gray-50 border border-gray-200 rounded-xl p-3 mt-4">
              <Lock size={16} /> Not included in your plan. Contact Scandine to upgrade.
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <button
                type="button" onClick={toggle} disabled={saving} role="switch" aria-checked={state.enabled}
                className="flex items-center gap-3 text-sm font-bold text-gray-800"
              >
                <span className={`relative w-12 h-7 rounded-full transition-colors ${state.enabled ? 'bg-green-500' : 'bg-gray-300'}`}>
                  <span className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${state.enabled ? 'left-6' : 'left-1'}`} />
                </span>
                {saving ? 'Saving...' : state.enabled ? 'On: customers can order from the gate' : 'Off'}
              </button>
              <ul className="text-xs text-gray-500 space-y-1 list-disc list-inside">
                <li>New gate orders appear in Orders as <b>unpaid</b>, numbered G-001, G-002, ... each day, with the customer&apos;s phone number.</li>
                <li>Take payment at the window, then mark the order completed.</li>
              </ul>
            </div>
          )}
          {error && <p className="text-sm font-semibold text-red-700 mt-3">{error}</p>}
        </div>

        {state?.allowed && origin && (
          <div className="flex flex-col items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrUrl(300)} alt="Gate order QR code" className={`w-40 h-40 rounded-2xl border border-gray-200 p-2 ${state.enabled ? '' : 'opacity-40'}`} />
            <div className="flex gap-2">
              <button type="button" onClick={download} disabled={downloading} className="flex items-center gap-1.5 text-xs font-bold bg-gray-900 text-white px-3 py-2 rounded-xl">
                {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Download
              </button>
              <button type="button" onClick={copy} className="flex items-center gap-1.5 text-xs font-bold bg-gray-100 text-gray-700 px-3 py-2 rounded-xl">
                {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy link'}
              </button>
              <a href={gateUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-xs font-bold bg-gray-100 text-gray-700 px-3 py-2 rounded-xl"><ExternalLink size={14} /> Open</a>
            </div>
            {!state.enabled && <p className="text-[11px] text-gray-500">Turn it on before putting the QR at the gate.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
