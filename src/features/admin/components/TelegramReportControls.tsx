'use client';
// "Send to Telegram" + "Connect my Telegram" inside the Order History export panel.
// Shown only to the shop owner/admins (the server decides; staff see nothing).
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Send, Link2, Unlink, PauseCircle, PlayCircle, RefreshCw } from 'lucide-react';
import {
  disconnectMyTelegram, getMyTelegramReportStatus, sendReportToMyTelegram, setMyTelegramReports, startTelegramLink,
} from '@/lib/telegram-report-actions';

type Status = Awaited<ReturnType<typeof getMyTelegramReportStatus>>;

export default function TelegramReportControls({ reportType, startDate, endDate }: { reportType: string; startDate: string; endDate: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = useCallback(async () => {
    try { setStatus(await getMyTelegramReportStatus()); } catch { setStatus({ canUse: false }); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  if (!status || !status.canUse) return null;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setNote(null);
    try { await fn(); } finally { setBusy(null); }
  };

  const connect = () => run('connect', async () => {
    const r = await startTelegramLink();
    if (r.url) {
      window.open(r.url, '_blank', 'noopener');
      setNote({ ok: true, text: 'Telegram opened. Press START in the bot chat, then tap "Check again" here. The link works for 15 minutes.' });
    } else setNote({ ok: false, text: r.error || 'Could not create the link.' });
  });
  const send = () => run('send', async () => {
    if (reportType === 'custom' && (!startDate || !endDate)) { setNote({ ok: false, text: 'Please select both start and end dates.' }); return; }
    const r = await sendReportToMyTelegram({ type: reportType, start: startDate, end: endDate });
    setNote(r.success ? { ok: true, text: 'Report sent to your Telegram.' } : { ok: false, text: r.error || 'Sending failed.' });
  });
  const toggle = () => run('toggle', async () => {
    const r = await setMyTelegramReports(!status.reportsEnabled);
    if (!r.success) setNote({ ok: false, text: r.error || 'Could not change the setting.' });
    await refresh();
  });
  const disconnect = () => run('disconnect', async () => {
    if (!window.confirm('Stop sending reports to this Telegram account?')) return;
    await disconnectMyTelegram();
    await refresh();
  });

  const btn = 'flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all active:scale-[0.98] disabled:opacity-60';

  return (
    <div className="pt-4 mt-1 border-t border-gray-200 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-gray-900 flex items-center gap-1.5"><Send size={14} className="text-sky-500" /> Telegram reports</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {!status.botConfigured ? 'The Telegram bot is not set up on the server yet.'
              : status.linked ? <>Connected to <b>{status.name}</b> · {status.groupReports ? 'automatic reports go to the shop group' : status.reportsEnabled ? 'daily 23:00 + monthly on the last day' : 'automatic reports paused'}</>
              : 'Get the daily (23:00) and monthly reports in your own Telegram.'}
          </p>
        </div>
        {status.linked && (
          <div className="flex gap-1.5">
            <button onClick={toggle} disabled={!!busy} className={`${btn} bg-white border border-gray-200 text-gray-600 hover:bg-gray-100`} title={status.reportsEnabled ? 'Pause automatic reports' : 'Resume automatic reports'}>
              {busy === 'toggle' ? <Loader2 size={14} className="animate-spin" /> : status.reportsEnabled ? <PauseCircle size={14} /> : <PlayCircle size={14} />}
              {status.reportsEnabled ? 'Pause' : 'Resume'}
            </button>
            <button onClick={disconnect} disabled={!!busy} className={`${btn} bg-white border border-gray-200 text-red-500 hover:bg-red-50`} title="Disconnect Telegram">
              {busy === 'disconnect' ? <Loader2 size={14} className="animate-spin" /> : <Unlink size={14} />}
            </button>
          </div>
        )}
      </div>

      {status.botConfigured && (status.linked ? (
        <button onClick={send} disabled={!!busy} className={`${btn} w-full py-3 text-sm bg-sky-500 text-white hover:bg-sky-600 shadow-sm`}>
          {busy === 'send' ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          {busy === 'send' ? 'Sending…' : `Send ${reportType} report to my Telegram`}
        </button>
      ) : (
        <div className="flex gap-2">
          <button onClick={connect} disabled={!!busy} className={`${btn} flex-1 py-3 text-sm bg-sky-500 text-white hover:bg-sky-600 shadow-sm`}>
            {busy === 'connect' ? <Loader2 size={16} className="animate-spin" /> : <Link2 size={16} />} Connect my Telegram
          </button>
          <button onClick={() => run('check', refresh)} disabled={!!busy} className={`${btn} bg-white border border-gray-200 text-gray-600 hover:bg-gray-100`}>
            {busy === 'check' ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Check again
          </button>
        </div>
      ))}

      {note && <p className={`text-[11px] font-semibold ${note.ok ? 'text-emerald-600' : 'text-red-500'}`}>{note.text}</p>}
    </div>
  );
}
