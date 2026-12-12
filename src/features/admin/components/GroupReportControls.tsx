'use client';
// "Reports in the shop group" inside the Order History export panel, under the personal Telegram controls.
// When on, the 23:00 daily and the monthly reports go ONLY to the shop's Telegram group
// (the Chat ID from Settings → Notifications), optionally into one topic.
// Shown only to the shop owner/admins (the server decides; staff see nothing).
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Send, Users } from 'lucide-react';
import { getGroupReportSettings, sendReportToGroup, setGroupReports } from '@/lib/telegram-report-actions';

type Settings = Awaited<ReturnType<typeof getGroupReportSettings>>;

export default function GroupReportControls({ reportType, startDate, endDate }: { reportType: string; startDate: string; endDate: string }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await getGroupReportSettings();
      setSettings(s);
      if (s.canUse) setTopic(s.topicId);
    } catch { setSettings({ canUse: false }); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  if (!settings || !settings.canUse || !settings.botConfigured) return null;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setNote(null);
    try { await fn(); } finally { setBusy(null); }
  };

  const save = (enabled: boolean, okText: string) => run('save', async () => {
    const r = await setGroupReports({ enabled, topicId: topic });
    setNote(r.success ? { ok: true, text: okText } : { ok: false, text: r.error || 'Could not save.' });
    await refresh();
  });
  const toggle = () => save(!settings.enabled, settings.enabled
    ? 'Group reports are off. Automatic reports go to connected personal chats again.'
    : 'Group reports are on. The 23:00 reports now go to the group only.');
  const saveTopic = () => save(settings.enabled, 'Topic saved.');
  const send = () => run('send', async () => {
    if (reportType === 'custom' && (!startDate || !endDate)) { setNote({ ok: false, text: 'Please select both start and end dates.' }); return; }
    const r = await sendReportToGroup({ type: reportType, start: startDate, end: endDate });
    setNote(r.success ? { ok: true, text: 'Report sent to the group.' } : { ok: false, text: r.error || 'Sending failed.' });
  });

  const btn = 'flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition-all active:scale-[0.98] disabled:opacity-60';
  const topicChanged = topic.trim() !== settings.topicId;

  return (
    <div className="pt-4 mt-1 border-t border-gray-200 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold text-gray-900 flex items-center gap-1.5"><Users size={14} className="text-sky-500" /> Reports in the shop group</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {!settings.hasGroup ? 'Add the group\'s Telegram Chat ID in Settings → Notifications first.'
              : settings.enabled ? 'On: the daily (23:00) and monthly reports go to the group only.'
              : 'Off: automatic reports go to connected personal chats.'}
          </p>
        </div>
        <label className="relative inline-flex items-center cursor-pointer shrink-0">
          <input type="checkbox" checked={settings.enabled} onChange={toggle} disabled={!!busy || (!settings.hasGroup && !settings.enabled)} className="sr-only peer" aria-label="Send reports to the shop group" />
          <div className="w-11 h-6 bg-gray-200 rounded-full peer peer-checked:bg-sky-500 peer-disabled:opacity-50 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-full"></div>
        </label>
      </div>

      {settings.hasGroup && (
        <>
          <div className="flex gap-2">
            <input
              type="text" inputMode="numeric" value={topic} onChange={(e) => setTopic(e.target.value)}
              placeholder="Report topic ID (optional)"
              className="flex-1 min-w-0 px-3 py-2.5 bg-white border border-gray-200 rounded-xl outline-none focus:border-gray-900 text-[16px] md:text-xs font-mono"
            />
            <button onClick={saveTopic} disabled={!!busy || !topicChanged} className={`${btn} bg-white border border-gray-200 text-gray-600 hover:bg-gray-100`}>
              {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : 'Save'}
            </button>
          </div>
          <button onClick={send} disabled={!!busy || topicChanged} className={`${btn} w-full py-3 text-sm bg-white border border-sky-200 text-sky-600 hover:bg-sky-50`}>
            {busy === 'send' ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            {busy === 'send' ? 'Sending…' : `Send ${reportType} report to the group now`}
          </button>
        </>
      )}

      {note && <p className={`text-[11px] font-semibold ${note.ok ? 'text-emerald-600' : 'text-red-500'}`}>{note.text}</p>}
    </div>
  );
}
