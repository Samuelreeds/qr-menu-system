'use client';
// Admin → Campaigns: the owner's automatic deals (src/lib/promotions.ts). A deal applies by
// itself when a cart qualifies, in the QR menu, the web POS and the desktop POS. Each item gets
// the single best deal; deals never stack.
import { useMemo, useState, useTransition } from 'react';
import { Megaphone, Plus, Gift, Layers, Percent, Lock, Pencil, Trash2, X, CalendarDays, Clock, CheckCircle } from 'lucide-react';
import { savePromotion, setPromotionActive, deletePromotion } from '@/lib/actions/promotions';
import { describePromotion, isPromotionLive, promotionProblem, toPromotionRule, type PromotionType } from '@/lib/promotions';

type Option = { id: string; name: string };
type Row = any;

const TYPES: { type: PromotionType; title: string; example: string; icon: any }[] = [
  { type: 'BUY_X_GET_Y', title: 'Buy X, get Y free', example: 'Buy 1 Latte, get 1 free', icon: Gift },
  { type: 'BUY_N_DISCOUNT', title: 'Buy more, save', example: 'Buy 2 drinks, get 20% off', icon: Layers },
  { type: 'SPEND_DISCOUNT', title: 'Order discount', example: '10% off, or spend $20 get $3 off', icon: Percent },
];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// dates are shop days (Cambodia, UTC+7)
const toShopDate = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10) : '');
const fromShopDate = (d: string, end: boolean) => (d ? new Date(`${d}T${end ? '23:59:59' : '00:00:00'}+07:00`).toISOString() : null);

const blank = (type: PromotionType) => ({
  id: '', name: '', type, active: true, scope: 'ALL', targetIds: [] as string[],
  buyQty: 1, getQty: 1, minQty: 2, discountType: type === 'BUY_N_DISCOUNT' || type === 'SPEND_DISCOUNT' ? 'PERCENT' : 'PERCENT', discountValue: type === 'BUY_X_GET_Y' ? 0 : 10, minSpend: 0,
  startDate: '', endDate: '', days: [] as number[], startTime: '', endTime: '',
});
type Form = ReturnType<typeof blank>;
const fromRow = (r: Row): Form => ({
  id: r.id, name: r.name, type: r.type, active: r.active, scope: r.scope,
  targetIds: (() => { try { return JSON.parse(r.targetIds || '[]'); } catch { return []; } })(),
  buyQty: r.buyQty, getQty: r.getQty, minQty: r.minQty, discountType: r.discountType, discountValue: r.discountValue, minSpend: r.minSpend,
  startDate: toShopDate(r.startsAt), endDate: toShopDate(r.endsAt),
  days: (() => { try { return JSON.parse(r.days || '[]'); } catch { return []; } })(), startTime: r.startTime || '', endTime: r.endTime || '',
});
const toInput = (f: Form) => ({
  id: f.id || undefined, name: f.name, type: f.type, active: f.active, scope: f.scope, targetIds: f.scope === 'ALL' ? [] : f.targetIds,
  buyQty: Number(f.buyQty), getQty: Number(f.getQty), minQty: Number(f.minQty), discountType: f.discountType, discountValue: Number(f.discountValue) || 0,
  minSpend: Number(f.minSpend) || 0, startsAt: fromShopDate(f.startDate, false), endsAt: fromShopDate(f.endDate, true),
  days: f.days, startTime: f.startTime || null, endTime: f.endTime || null,
});

function scheduleText(r: Row) {
  const parts: string[] = [];
  const s = toShopDate(r.startsAt), e = toShopDate(r.endsAt);
  if (s || e) parts.push(s && e ? `${s} → ${e}` : s ? `from ${s}` : `until ${e}`);
  let days: number[] = []; try { days = JSON.parse(r.days || '[]'); } catch { /* */ }
  if (days.length && days.length < 7) parts.push(days.map((d) => DAYS[d]).join(', '));
  if (r.startTime && r.endTime) parts.push(`${r.startTime}–${r.endTime}`);
  return parts.length ? parts.join(' · ') : 'Always';
}

export default function CampaignsTab({ initialPromotions, categories, products, featCampaign }: {
  initialPromotions: Row[]; categories: Option[]; products: Option[]; featCampaign: boolean;
}) {
  const [rows, setRows] = useState<Row[]>(initialPromotions);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const now = new Date();

  const targets = form?.scope === 'CATEGORY' ? categories : products;
  const nameOf = useMemo(() => new Map([...categories, ...products].map((o) => [o.id, o.name])), [categories, products]);
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const formProblem = form ? (() => { const r = toPromotionRule({ ...toInput(form), id: 'x' }); return r ? promotionProblem(r) : 'This deal is not valid.'; })() : null;

  const save = () => {
    if (!form) return;
    setError(null);
    start(async () => {
      const res = await savePromotion(toInput(form));
      if (!res.success) { setError(res.error); return; }
      setRows((rs) => (form.id ? rs.map((r) => (r.id === form.id ? res.data : r)) : [res.data, ...rs]));
      setNotice(form.id ? 'Deal updated.' : 'Deal created. It applies automatically when a cart qualifies.');
      setForm(null);
    });
  };
  const toggle = (r: Row) => start(async () => {
    const res = await setPromotionActive(r.id, !r.active);
    if (!res.success) { setNotice(res.error); return; }
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, active: !r.active } : x)));
  });
  const remove = (r: Row) => {
    if (!window.confirm(`Delete the deal "${r.name}"? Orders that already used it are not changed.`)) return;
    start(async () => {
      const res = await deletePromotion(r.id);
      if (!res.success) { setNotice(res.error); return; }
      setRows((rs) => rs.filter((x) => x.id !== r.id));
    });
  };

  if (!featCampaign) {
    return (
      <div className="max-w-3xl mx-auto bg-white rounded-3xl border border-gray-200 p-8 text-center">
        <div className="w-12 h-12 rounded-2xl bg-gray-100 flex items-center justify-center mx-auto mb-3"><Lock size={22} className="text-gray-500" /></div>
        <h2 className="font-bold text-lg text-gray-900">Campaigns are not in your plan</h2>
        <p className="text-sm text-gray-500 mt-1">Upgrade your plan to run deals like Buy 1 Get 1 Free or 10% off.</p>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto pb-12 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-rose-50 text-rose-600 rounded-xl"><Megaphone size={20} /></div>
          <div>
            <h2 className="font-bold text-xl text-gray-900">Campaigns</h2>
            <p className="text-xs text-gray-500">Deals apply automatically in the QR menu and the POS. Each item gets its single best deal.</p>
          </div>
        </div>
        <button type="button" onClick={() => { setError(null); setForm(blank('BUY_X_GET_Y')); }} className="bg-gray-900 text-white px-4 py-2.5 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 hover:bg-gray-800 active:scale-[0.98]"><Plus size={16} /> New deal</button>
      </div>

      {notice && <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-50 border border-emerald-100 text-sm text-emerald-800"><span className="flex items-center gap-2"><CheckCircle size={16} />{notice}</span><button onClick={() => setNotice(null)} aria-label="Dismiss"><X size={14} /></button></div>}

      {rows.length === 0 ? (
        <div className="bg-white rounded-3xl border border-dashed border-gray-300 p-10 text-center">
          <p className="font-bold text-gray-900">No deals yet</p>
          <p className="text-sm text-gray-500 mt-1">Create one, for example “Buy 1 Latte, get 1 free”.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rows.map((r) => {
            const rule = toPromotionRule(r);
            const live = rule ? isPromotionLive(rule, now) : false;
            const T = TYPES.find((t) => t.type === r.type) || TYPES[0];
            let ids: string[] = []; try { ids = JSON.parse(r.targetIds || '[]'); } catch { /* */ }
            const on = r.scope === 'ALL' ? 'Everything' : ids.map((i) => nameOf.get(i) || 'removed item').join(', ');
            return (
              <div key={r.id} className={`bg-white rounded-2xl border p-4 flex flex-col gap-3 ${r.active ? 'border-gray-200' : 'border-gray-100 opacity-70'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="p-2 bg-gray-50 rounded-lg text-gray-700 shrink-0"><T.icon size={18} /></div>
                    <div className="min-w-0">
                      <h3 className="font-bold text-gray-900 text-sm truncate">{r.name}</h3>
                      <p className="text-xs text-gray-600">{rule ? describePromotion(rule) : T.title}</p>
                    </div>
                  </div>
                  <span className={`shrink-0 text-[10px] font-black uppercase tracking-wider px-2 py-1 rounded-md ${!r.active ? 'bg-gray-100 text-gray-500' : live ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{!r.active ? 'Off' : live ? 'Running' : 'Scheduled'}</span>
                </div>
                <div className="text-[11px] text-gray-500 space-y-0.5">
                  <p className="truncate"><span className="font-semibold text-gray-700">On:</span> {on}</p>
                  <p className="truncate"><span className="font-semibold text-gray-700">When:</span> {scheduleText(r)}</p>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                  <button type="button" role="switch" aria-checked={r.active} disabled={pending} onClick={() => toggle(r)} className="flex items-center gap-2 text-xs font-bold text-gray-700 disabled:opacity-50">
                    <span className={`w-9 h-5 rounded-full relative transition-colors ${r.active ? 'bg-gray-900' : 'bg-gray-300'}`}><span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${r.active ? 'left-4.5' : 'left-0.5'}`} /></span>
                    {r.active ? 'On' : 'Off'}
                  </button>
                  <div className="flex gap-1">
                    <button type="button" onClick={() => { setError(null); setForm(fromRow(r)); }} className="p-2 rounded-lg text-gray-500 hover:bg-gray-100" aria-label={`Edit ${r.name}`}><Pencil size={15} /></button>
                    <button type="button" disabled={pending} onClick={() => remove(r)} className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50" aria-label={`Delete ${r.name}`}><Trash2 size={15} /></button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {form && (
        <div className="fixed inset-0 z-[80] bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => !pending && setForm(null)}>
          <div className="bg-white w-full sm:max-w-xl max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 space-y-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg text-gray-900">{form.id ? 'Edit deal' : 'New deal'}</h3>
              <button type="button" onClick={() => setForm(null)} className="p-2 rounded-lg hover:bg-gray-100" aria-label="Close"><X size={18} /></button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {TYPES.map((t) => (
                <button key={t.type} type="button" onClick={() => set({ type: t.type, discountValue: t.type === 'BUY_X_GET_Y' ? 0 : (form.discountValue || 10) })}
                  className={`text-left p-3 rounded-2xl border-2 transition-all ${form.type === t.type ? 'border-gray-900 bg-gray-50' : 'border-gray-200 hover:border-gray-300'}`}>
                  <t.icon size={18} className="mb-1 text-gray-700" />
                  <p className="font-bold text-sm text-gray-900">{t.title}</p>
                  <p className="text-[11px] text-gray-500">{t.example}</p>
                </button>
              ))}
            </div>

            <label className="block text-sm font-semibold text-gray-800">Name (shown on the bill)
              <input value={form.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. B1G1 Latte" className="mt-1.5 w-full px-4 py-2.5 border border-gray-300 rounded-xl text-[16px] md:text-sm outline-none focus:ring-2 focus:ring-gray-900" />
            </label>

            <div>
              <p className="text-sm font-semibold text-gray-800 mb-1.5">Applies to</p>
              <div className="flex gap-2">
                {[['ALL', 'Everything'], ['CATEGORY', 'Categories'], ['PRODUCTS', 'Products']].map(([v, l]) => (
                  <button key={v} type="button" onClick={() => set({ scope: v, targetIds: [] })} className={`px-3 py-1.5 rounded-lg text-sm font-semibold border ${form.scope === v ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}>{l}</button>
                ))}
              </div>
              {form.scope !== 'ALL' && (
                <div className="mt-2 max-h-40 overflow-y-auto flex flex-wrap gap-1.5 p-2 border border-gray-200 rounded-xl">
                  {targets.length === 0 && <p className="text-xs text-gray-400 p-1">Nothing to choose yet.</p>}
                  {targets.map((o) => {
                    const sel = form.targetIds.includes(o.id);
                    return <button key={o.id} type="button" onClick={() => set({ targetIds: sel ? form.targetIds.filter((x) => x !== o.id) : [...form.targetIds, o.id] })} className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${sel ? 'bg-gray-900 text-white border-gray-900' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}>{o.name}</button>;
                  })}
                </div>
              )}
            </div>

            {form.type === 'BUY_X_GET_Y' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm font-semibold text-gray-800">Customer buys
                  <input type="number" min={1} max={50} value={form.buyQty} onChange={(e) => set({ buyQty: Number(e.target.value) })} className="mt-1.5 w-full px-4 py-2.5 border border-gray-300 rounded-xl text-[16px] md:text-sm" /></label>
                <label className="text-sm font-semibold text-gray-800">Gets free
                  <input type="number" min={1} max={50} value={form.getQty} onChange={(e) => set({ getQty: Number(e.target.value) })} className="mt-1.5 w-full px-4 py-2.5 border border-gray-300 rounded-xl text-[16px] md:text-sm" /></label>
                <p className="col-span-2 text-[11px] text-gray-500">For every {form.buyQty} + {form.getQty} qualifying items, the cheapest {form.getQty} {form.getQty === 1 ? 'is' : 'are'} free.</p>
              </div>
            )}

            {form.type !== 'BUY_X_GET_Y' && (
              <div className="grid grid-cols-2 gap-3">
                {form.type === 'BUY_N_DISCOUNT' && (
                  <label className="col-span-2 text-sm font-semibold text-gray-800">When the customer buys at least
                    <input type="number" min={2} max={50} value={form.minQty} onChange={(e) => set({ minQty: Number(e.target.value) })} className="mt-1.5 w-full px-4 py-2.5 border border-gray-300 rounded-xl text-[16px] md:text-sm" /></label>
                )}
                {form.type === 'SPEND_DISCOUNT' && (
                  <label className="col-span-2 text-sm font-semibold text-gray-800">Minimum spend ($, 0 = any order)
                    <input type="number" min={0} step="0.01" value={form.minSpend} onChange={(e) => set({ minSpend: Number(e.target.value) })} className="mt-1.5 w-full px-4 py-2.5 border border-gray-300 rounded-xl text-[16px] md:text-sm" /></label>
                )}
                <label className="text-sm font-semibold text-gray-800">Discount
                  <input type="number" min={0} step="0.01" value={form.discountValue} onChange={(e) => set({ discountValue: Number(e.target.value) })} className="mt-1.5 w-full px-4 py-2.5 border border-gray-300 rounded-xl text-[16px] md:text-sm" /></label>
                <label className="text-sm font-semibold text-gray-800">Type
                  <select value={form.discountType} onChange={(e) => set({ discountType: e.target.value })} className="mt-1.5 w-full px-3 py-2.5 border border-gray-300 rounded-xl text-[16px] md:text-sm bg-white">
                    <option value="PERCENT">% off</option>
                    <option value="FIXED">{form.type === 'BUY_N_DISCOUNT' ? '$ off each item' : '$ off the order'}</option>
                  </select></label>
              </div>
            )}

            <div className="space-y-3 p-3 bg-gray-50 rounded-2xl">
              <p className="text-sm font-semibold text-gray-800 flex items-center gap-2"><CalendarDays size={15} /> When (optional; shop time)</p>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-gray-600">Start date<input type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-xl text-[16px] md:text-sm bg-white" /></label>
                <label className="text-xs font-semibold text-gray-600">End date<input type="date" value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-xl text-[16px] md:text-sm bg-white" /></label>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DAYS.map((d, i) => {
                  const sel = form.days.includes(i);
                  return <button key={d} type="button" onClick={() => set({ days: sel ? form.days.filter((x) => x !== i) : [...form.days, i] })} className={`w-11 py-1 rounded-lg text-xs font-bold border ${sel ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-600'}`}>{d}</button>;
                })}
                <span className="text-[11px] text-gray-500 self-center ml-1">{form.days.length ? '' : 'Every day'}</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-gray-600 flex flex-col"><span className="flex items-center gap-1"><Clock size={12} /> From</span><input type="time" value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-xl text-[16px] md:text-sm bg-white" /></label>
                <label className="text-xs font-semibold text-gray-600 flex flex-col"><span className="flex items-center gap-1"><Clock size={12} /> To</span><input type="time" value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-xl text-[16px] md:text-sm bg-white" /></label>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm font-semibold text-gray-800">
              <input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} className="w-4 h-4" /> Deal is on
            </label>

            {(error || formProblem) && <p className="text-sm text-red-600 font-medium">{error || formProblem}</p>}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setForm(null)} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-gray-700 hover:bg-gray-100">Cancel</button>
              <button type="button" onClick={save} disabled={pending || !!formProblem} className="px-5 py-2.5 rounded-xl bg-gray-900 text-white text-sm font-semibold disabled:opacity-50">{pending ? 'Saving…' : form.id ? 'Save changes' : 'Create deal'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
