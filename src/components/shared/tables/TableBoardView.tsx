'use client';
// The live boards: "Table List" (floor plan of the shop's tables by area with live colours) and,
// as its own section, "Gate Orders" (open orders from the gate QR). Shared by the web admin and
// the desktop POS: the caller passes how to load the board and how to reserve/clear a table.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw, X, Phone, CalendarClock, Eraser, CalendarX, Car, Wallet, Printer } from 'lucide-react';
import type { BoardGateOrder, BoardOrder, BoardTable, GateStatus, TableAction, TableBoard, TableStatus } from '@/lib/table-board';

export type BoardLoad = () => Promise<{ board?: TableBoard; error?: string; stale?: boolean }>;
export type BoardAct = (a: TableAction) => Promise<{ board?: TableBoard; error?: string }>;
/** Shows the shop's own Settle Payment screen for one order; call done(true) once it is paid. */
export type BoardPay = (order: BoardOrder, done: (paid: boolean) => void) => React.ReactNode;
/** Prints a bill for these orders; resolves to an error message, or nothing when it worked. */
export type BoardPrint = (orders: BoardOrder[], title: string) => Promise<string | null | void>;

const REFRESH_MS = 15_000;
const CHECK_MS = 3_000;

const TABLE_STYLE: Record<TableStatus, { box: string; chair: string; name: string }> = {
  AVAILABLE: { box: 'bg-gray-900 text-white', chair: 'bg-gray-900', name: 'Available' },
  RESERVED: { box: 'bg-blue-600 text-white', chair: 'bg-blue-600', name: 'Reserved' },
  FILLED: { box: 'bg-gray-200 text-gray-700', chair: 'bg-gray-300', name: 'Filled' },
  SOON: { box: 'bg-amber-400 text-white', chair: 'bg-amber-400', name: 'Available soon' },
};
const GATE_STYLE: Record<GateStatus, { box: string; name: string }> = {
  NEW: { box: 'bg-amber-400 text-white', name: 'New' },
  PREPARING: { box: 'bg-blue-600 text-white', name: 'Preparing' },
  UNPAID: { box: 'bg-gray-900 text-white', name: 'Ready · unpaid' },
  PAID: { box: 'bg-emerald-600 text-white', name: 'Paid' },
};

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const usd = (n: number) => `$${n.toFixed(2)}`;

const KITCHEN: Record<string, string> = { PENDING: 'New', PREPARING: 'Preparing', COMPLETED: 'Served', CANCELLED: 'Cancelled' };
const METHOD: Record<string, string> = { CASH: 'Cash', KHQR: 'KHQR' };
const orderName = (o: BoardOrder) => o.orderNumber ? `#${o.orderNumber}` : `#${o.id.slice(-6).toUpperCase()}`;
function itemExtras(i: BoardOrder['items'][number]) {
  const c = i.customization;
  const parts = [c?.size && c.size !== 'Default' ? c.size : '', c?.mood || '', ...(c?.toppings || []).map((t) => `+${t.qty > 1 ? `${t.qty}× ` : ''}${t.name}`)].filter(Boolean);
  if (i.notes) parts.push(`“${i.notes}”`);
  return parts.join(' · ');
}

/** One order: number, time, kitchen status, paid by / not paid, items and totals. */
function OrderDetail({ o, onPay }: { o: BoardOrder; onPay?: () => void }) {
  const cancelled = o.status === 'CANCELLED';
  return (
    <div className="rounded-2xl border border-gray-200 overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-gray-50">
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-900 truncate">{orderName(o)}</p>
          <p className="text-[11px] text-gray-500">{time(o.createdAt)} · {KITCHEN[o.status] || o.status}</p>
        </div>
        <span className={`shrink-0 text-[11px] font-bold px-2 py-1 rounded-full ${cancelled ? 'bg-gray-200 text-gray-500' : o.isPaid ? 'bg-emerald-100 text-emerald-700' : 'bg-red-50 text-red-600'}`}>
          {cancelled ? 'Cancelled' : o.isPaid ? `Paid by ${METHOD[o.paymentMethod] || o.paymentMethod}` : 'Not paid yet'}
        </span>
      </div>
      {o.items.length > 0 ? (
        <ul className="divide-y divide-gray-100">
          {o.items.map((i, n) => {
            const extras = itemExtras(i);
            return (
              <li key={n} className="flex justify-between gap-3 px-4 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold text-gray-900">{i.quantity}× {i.name}</span>
                  {extras && <span className="block text-[11px] text-gray-500 truncate">{extras}</span>}
                </span>
                <span className="shrink-0 font-semibold text-gray-700">{usd(i.lineTotal)}</span>
              </li>
            );
          })}
        </ul>
      ) : <p className="px-4 py-2 text-xs text-gray-400">Items not available.</p>}
      <div className="px-4 py-2.5 border-t border-gray-100 space-y-0.5 text-xs text-gray-600">
        {(o.discount > 0 || o.tax > 0) && <p className="flex justify-between"><span>Subtotal</span><span>{usd(o.subtotal)}</span></p>}
        {o.discount > 0 && <p className="flex justify-between"><span>Discount</span><span>-{usd(o.discount)}</span></p>}
        {o.tax > 0 && <p className="flex justify-between"><span>Tax</span><span>{usd(o.tax)}</span></p>}
        <p className="flex justify-between text-sm font-bold text-gray-900"><span>Total</span><span>{usd(o.total)}</span></p>
      </div>
      {onPay && !o.isPaid && !cancelled && (
        <button type="button" onClick={onPay} className="w-full flex items-center justify-center gap-2 py-2.5 border-t border-gray-200 text-sm font-bold text-gray-900 hover:bg-gray-50">
          <Wallet size={15} /> Take payment
        </button>
      )}
    </div>
  );
}

function Chairs({ count, color }: { count: number; color: string }) {
  return (
    <div className="flex justify-center gap-1">
      {Array.from({ length: count }).map((_, i) => <span key={i} className={`h-1.5 w-4 rounded-full ${color}`} />)}
    </div>
  );
}

function TableTile({ t, onOpen }: { t: BoardTable; onOpen: () => void }) {
  const s = TABLE_STYLE[t.status];
  const top = Math.min(Math.ceil(t.seats / 2), 6);
  const bottom = Math.min(Math.floor(t.seats / 2), 6);
  const width = Math.max(56, Math.max(top, bottom, 1) * 22);
  return (
    <button
      type="button" onClick={onOpen}
      title={`${t.label} · ${t.seats} seats · ${t.isActive ? s.name : 'Off'}`}
      className={`flex flex-col items-center gap-1 p-1 rounded-xl transition-transform hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 ${t.isActive ? '' : 'opacity-35'}`}
    >
      <Chairs count={top} color={s.chair} />
      <span style={{ width }} className={`h-9 rounded-lg flex items-center justify-center text-[11px] font-bold tracking-tight truncate px-1 ${s.box} ${t.isActive ? '' : 'border-2 border-dashed border-gray-400'}`}>
        {t.label}
      </span>
      <Chairs count={bottom} color={s.chair} />
    </button>
  );
}

function GateTile({ o, onOpen }: { o: BoardGateOrder; onOpen: () => void }) {
  const s = GATE_STYLE[o.status];
  return (
    <button type="button" onClick={onOpen} className={`w-24 rounded-xl px-2 py-2 text-left transition-transform hover:scale-105 active:scale-95 ${s.box}`}>
      <span className="flex items-center gap-1 text-[11px] font-bold"><Car size={12} /> {o.orderNumber || 'Gate'}</span>
      <span className="block text-[10px] font-semibold opacity-90 truncate">{s.name}</span>
      <span className="block text-[10px] opacity-80">{time(o.createdAt)}</span>
    </button>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-gray-600">
      {(Object.keys(TABLE_STYLE) as TableStatus[]).map((k) => (
        <span key={k} className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded ${TABLE_STYLE[k].box.split(' ')[0]}`} />{TABLE_STYLE[k].name}</span>
      ))}
    </div>
  );
}

export default function TableBoardView({ load, act, gateFooter, emptyHint, renderPayment, printBill }: {
  load: BoardLoad; act: BoardAct;
  /** Opens the shop's payment screen for an unpaid order (no button without it). */
  renderPayment?: BoardPay;
  /** Prints a bill (no button without it). */
  printBill?: BoardPrint;
  /** Shown under the gate orders (the web puts the gate QR switch here). */
  gateFooter?: React.ReactNode;
  /** Shown when the shop has no tables yet. */
  emptyHint?: string;
}) {
  const [board, setBoard] = useState<TableBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openTable, setOpenTable] = useState<string | null>(null);
  const [openGate, setOpenGate] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [paying, setPaying] = useState<BoardOrder | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printNote, setPrintNote] = useState<{ ok: boolean; text: string } | null>(null);
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);
  const rootRef = useRef<HTMLDivElement>(null);
  const lastLoad = useRef(0);

  const refresh = useCallback(async () => {
    lastLoad.current = Date.now();
    setRefreshing(true);
    try {
      const r = await loadRef.current();
      if (r.board) { setBoard(r.board); setError(null); setStale(!!r.stale); }
      else setError(r.error || 'Could not load the table list.');
    } catch { setError('Could not load the table list.'); }
    finally { setRefreshing(false); }
  }, []);

  // Refresh every 15 s while the board is on screen, and as soon as it comes back on screen
  // (the admin keeps hidden tabs mounted).
  useEffect(() => {
    const onScreen = () => document.visibilityState === 'visible' && !!rootRef.current && rootRef.current.offsetParent !== null;
    let wasOnScreen = onScreen();
    const timer = setInterval(() => {
      const now = onScreen();
      if (now && (!wasOnScreen || Date.now() - lastLoad.current >= REFRESH_MS)) void refresh();
      wasOnScreen = now;
    }, CHECK_MS);
    if (wasOnScreen) void refresh();
    return () => clearInterval(timer);
  }, [refresh]);

  const table = board?.areas.flatMap((a) => a.tables).find((t) => t.id === openTable) || null;
  const gateOrder = board?.gate.find((o) => o.id === openGate) || null;

  const run = async (a: TableAction) => {
    setBusy(a.action); setActionError(null);
    try {
      const r = await act(a);
      if (r.board) { setBoard(r.board); setStale(false); }
      if (r.error) setActionError(r.error);
      else { setOpenTable(null); setNote(''); }
    } catch { setActionError('Could not update the table.'); }
    finally { setBusy(null); }
  };

  const tableCount = board?.areas.reduce((n, a) => n + a.tables.length, 0) || 0;

  const openTableDetails = (id: string) => { setOpenTable(id); setNote(''); setActionError(null); setPrintNote(null); };
  const openGateDetails = (id: string) => { setOpenGate(id); setPrintNote(null); };
  const payDone = (paid: boolean) => { setPaying(null); if (paid) void refresh(); };
  const print = async (orders: BoardOrder[], title: string) => {
    if (!printBill || !orders.length) return;
    setPrinting(true); setPrintNote(null);
    try {
      const err = await printBill(orders, title);
      setPrintNote(err ? { ok: false, text: err } : { ok: true, text: 'Sent to the printer.' });
    } catch { setPrintNote({ ok: false, text: 'Could not print the bill.' }); }
    finally { setPrinting(false); }
  };
  const tableOrders = table?.orders || [];
  const toPay = table?.toPay ?? 0;
  const gateDetail = gateOrder?.order || null;
  const printButton = (orders: BoardOrder[], title: string) => printBill && orders.length > 0 && (
    <button type="button" disabled={printing} onClick={() => void print(orders, title)} className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-gray-200 text-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-60">
      {printing ? <Loader2 size={15} className="animate-spin" /> : <Printer size={15} />} Print bill
    </button>
  );
  const printMessage = printNote && <p className={`text-xs font-semibold ${printNote.ok ? 'text-emerald-600' : 'text-red-500'}`}>{printNote.text}</p>;

  return (
    <div ref={rootRef} className="flex flex-col gap-6">
    <div className="bg-white rounded-3xl border border-gray-200 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-gray-100">
        <h3 className="text-lg font-bold text-gray-900">Table List</h3>
        <Legend />
        <button type="button" onClick={() => void refresh()} className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 hover:text-gray-900">
          {refreshing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          {board ? `Updated ${time(board.updatedAt)}` : 'Loading'}
        </button>
      </div>

      {stale && <p className="px-5 py-2 text-xs font-semibold text-amber-700 bg-amber-50 border-b border-amber-100">Offline: showing the last update from {time(board?.updatedAt || null)}.</p>}
      {error && !board && <p className="px-5 py-6 text-sm font-semibold text-red-500 text-center">{error}</p>}
      {!board && !error && <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-gray-400" /></div>}

      {board && (
        <div className="px-5 py-5 space-y-6">
          {tableCount === 0 && <p className="text-sm text-gray-500 text-center py-4">{emptyHint || 'No tables yet.'}</p>}
          {board.areas.map((area, i) => (
            <section key={area.name} className={i > 0 ? 'pt-6 border-t border-gray-100' : ''}>
              <h4 className="text-center text-xs font-extrabold tracking-[0.2em] text-gray-900 uppercase mb-4">{area.name}</h4>
              <div className="flex flex-wrap justify-center gap-x-4 gap-y-3">
                {area.tables.map((t) => <TableTile key={t.id} t={t} onOpen={() => openTableDetails(t.id)} />)}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>

    {board && (
      <div className="bg-white rounded-3xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-bold text-gray-900">Gate Orders</h3>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${board.gateEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>
              {board.gateEnabled ? `On · ${board.gate.length} open` : 'Off'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-gray-600">
            {(Object.keys(GATE_STYLE) as GateStatus[]).map((k) => (
              <span key={k} className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded ${GATE_STYLE[k].box.split(' ')[0]}`} />{GATE_STYLE[k].name}</span>
            ))}
          </div>
        </div>
        <div className="px-5 py-5">
          {board.gate.length ? (
            <div className="flex flex-wrap justify-center gap-3">
              {board.gate.map((o) => <GateTile key={o.id} o={o} onOpen={() => openGateDetails(o.id)} />)}
            </div>
          ) : (
            <p className="text-sm text-gray-400 text-center py-2">{board.gateEnabled ? 'No open gate orders.' : 'Ordering from the gate is off.'}</p>
          )}
          {gateFooter && <div className="mt-5">{gateFooter}</div>}
        </div>
      </div>
    )}

      {paying && renderPayment && renderPayment(paying, payDone)}

      {table && !paying && (
        <div className="fixed inset-0 z-[120] bg-black/40 flex items-end sm:items-center justify-center p-4" onClick={() => setOpenTable(null)}>
          <div className="bg-white rounded-3xl w-full max-w-md p-5 space-y-4 shadow-xl max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xl font-bold text-gray-900">{table.label}</p>
                <p className="text-xs text-gray-500">{table.area} · {table.seats} seats{table.isActive ? '' : ' · switched off'}</p>
              </div>
              <button type="button" onClick={() => setOpenTable(null)} className="p-1.5 rounded-full hover:bg-gray-100" aria-label="Close"><X size={18} /></button>
            </div>
            <div className={`rounded-2xl px-4 py-3 text-sm font-semibold ${TABLE_STYLE[table.status].box}`}>
              {TABLE_STYLE[table.status].name}
              {table.status === 'FILLED' && <span className="block text-xs font-medium opacity-80">{table.openOrders} open order{table.openOrders === 1 ? '' : 's'} · {usd(table.openTotal)} · since {time(table.since)}</span>}
              {table.status === 'SOON' && <span className="block text-xs font-medium opacity-90">Paid · free from about {time(table.since)}</span>}
              {table.status === 'RESERVED' && table.reservedNote && <span className="block text-xs font-medium opacity-90">{table.reservedNote}</span>}
            </div>

            {tableOrders.length > 0 && (
              <div className="space-y-3">
                {tableOrders.map((o) => <OrderDetail key={o.id} o={o} onPay={renderPayment ? () => setPaying(o) : undefined} />)}
                <p className={`flex justify-between rounded-2xl px-4 py-3 text-sm font-bold ${toPay > 0 ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>
                  <span>{toPay > 0 ? 'To pay' : 'All paid'}</span><span>{usd(toPay)}</span>
                </p>
                {printButton(tableOrders.filter((o) => o.status !== 'CANCELLED'), table.label)}
                {printMessage}
              </div>
            )}

            {table.status !== 'RESERVED' && table.status !== 'FILLED' && (
              <div className="flex gap-2">
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={60} placeholder="Name / time (optional)" className="flex-1 min-w-0 px-3 py-2.5 border border-gray-200 rounded-xl text-[16px] md:text-sm outline-none focus:border-gray-900" />
                <button type="button" disabled={!!busy} onClick={() => run({ tableId: table.id, action: 'reserve', note })} className="flex items-center gap-1.5 px-3 rounded-xl bg-blue-600 text-white text-sm font-bold disabled:opacity-60">
                  {busy === 'reserve' ? <Loader2 size={15} className="animate-spin" /> : <CalendarClock size={15} />} Reserve
                </button>
              </div>
            )}
            {table.status === 'RESERVED' && (
              <button type="button" disabled={!!busy} onClick={() => run({ tableId: table.id, action: 'unreserve' })} className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-gray-200 text-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-60">
                {busy === 'unreserve' ? <Loader2 size={15} className="animate-spin" /> : <CalendarX size={15} />} Cancel reservation
              </button>
            )}
            {(table.status === 'FILLED' || table.status === 'SOON') && (
              <button
                type="button" disabled={!!busy}
                onClick={() => {
                  if (table.status === 'FILLED' && !window.confirm(`Clear ${table.label}? Its open orders stay in Order History (still unpaid if they are); the table just shows as available.`)) return;
                  void run({ tableId: table.id, action: 'clear' });
                }}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-gray-900 text-white text-sm font-bold disabled:opacity-60"
              >
                {busy === 'clear' ? <Loader2 size={15} className="animate-spin" /> : <Eraser size={15} />} Clear table
              </button>
            )}
            {actionError && <p className="text-xs font-semibold text-red-500">{actionError}</p>}
          </div>
        </div>
      )}

      {gateOrder && !paying && (
        <div className="fixed inset-0 z-[120] bg-black/40 flex items-end sm:items-center justify-center p-4" onClick={() => setOpenGate(null)}>
          <div className="bg-white rounded-3xl w-full max-w-md p-5 space-y-4 shadow-xl max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xl font-bold text-gray-900">Gate {gateOrder.orderNumber}</p>
                <p className="text-xs text-gray-500">Placed {time(gateOrder.createdAt)} · {GATE_STYLE[gateOrder.status].name}</p>
              </div>
              <button type="button" onClick={() => setOpenGate(null)} className="p-1.5 rounded-full hover:bg-gray-100" aria-label="Close"><X size={18} /></button>
            </div>
            {gateOrder.phone && <a href={`tel:${gateOrder.phone}`} className="flex items-center gap-2 text-sm font-bold text-gray-900"><Phone size={15} /> {gateOrder.phone}</a>}
            {gateDetail ? (
              <>
                <OrderDetail o={gateDetail} onPay={renderPayment ? () => setPaying(gateDetail) : undefined} />
                {printButton([gateDetail], `Gate ${gateOrder.orderNumber || ''}`.trim())}
                {printMessage}
              </>
            ) : (
              <>
                <ul className="divide-y divide-gray-100 border border-gray-100 rounded-2xl">
                  {gateOrder.items.map((i, n) => <li key={n} className="flex justify-between px-4 py-2 text-sm"><span>{i.name}</span><span className="font-bold">×{i.quantity}</span></li>)}
                </ul>
                <p className="flex justify-between text-sm font-bold"><span>{gateOrder.status === 'PAID' ? 'Total (paid)' : 'Total (unpaid)'}</span><span>{usd(gateOrder.total)}</span></p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
