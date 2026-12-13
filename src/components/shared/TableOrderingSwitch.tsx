'use client';
// Owner/admin switch on the QR Codes page: customers can order from a table's QR code.
// Off: the table QR shows the menu only (and Call Staff). Limited by the same plan feature as the gate.
import { useEffect, useState } from 'react';
import { Loader2, Lock, Utensils } from 'lucide-react';
import { getGateOrderingState, setTableOrdering } from '@/lib/actions';

export default function TableOrderingSwitch() {
  const [state, setState] = useState<{ allowed: boolean; tableEnabled: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getGateOrderingState()
      .then((s) => setState({ allowed: s.allowed, tableEnabled: !!s.tableEnabled }))
      .catch(() => setState({ allowed: false, tableEnabled: false }));
  }, []);

  const toggle = async () => {
    if (!state) return;
    setSaving(true); setError(null);
    const res = await setTableOrdering(!state.tableEnabled).catch(() => ({ success: false, error: 'Could not save the setting.' } as const));
    if (res.success) setState({ ...state, tableEnabled: !state.tableEnabled });
    else setError(res.error || 'Could not save the setting.');
    setSaving(false);
  };

  return (
    <div className="bg-gray-50 border border-gray-200 rounded-3xl p-5 mb-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-white border border-gray-200 flex items-center justify-center shrink-0"><Utensils size={18} className="text-gray-700" /></span>
          <div>
            <p className="font-bold text-gray-900">Order from table</p>
            <p className="text-xs text-gray-500 mt-0.5">
              {!state ? 'Loading…'
                : !state.allowed ? 'Not included in your plan.'
                : state.tableEnabled ? 'On: customers who scan a table QR can order; it goes to that table, unpaid. Staff take payment later.'
                : 'Off: a table QR shows the menu only.'}
            </p>
          </div>
        </div>
        {state && !state.allowed ? (
          <Lock size={18} className="text-gray-400 shrink-0 mt-2" />
        ) : (
          <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-1">
            <input type="checkbox" className="sr-only peer" checked={!!state?.tableEnabled} onChange={toggle} disabled={!state || saving} aria-label="Order from table" />
            <div className="w-11 h-6 bg-gray-200 rounded-full peer peer-checked:bg-gray-900 peer-disabled:opacity-60 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-full"></div>
            {saving && <Loader2 size={14} className="animate-spin text-gray-500 ml-2" />}
          </label>
        )}
      </div>
      {error && <p className="text-xs font-semibold text-red-600 mt-3">{error}</p>}
    </div>
  );
}
