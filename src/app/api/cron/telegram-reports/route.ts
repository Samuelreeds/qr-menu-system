// Daily 23:00 (Cambodia) report run, triggered by Vercel Cron at 16:00 UTC (see vercel.json).
// Sends the daily report for the business day that just closed, and the monthly report when that
// day is the last of the month. Safe to call again: people who already got a report are skipped.
// Optional ?day=YYYY-MM-DD re-sends a specific business day to anyone who did not get it.
// Requires CRON_SECRET (Vercel Cron sends it as "Authorization: Bearer <secret>").
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { runScheduledReports } from '@/lib/telegram-reports/service';
import { defaultTelegramApi, reportBotToken } from '@/lib/telegram-reports/telegram';
import { dateKey, lastClosedBusinessDay, parseLocalDate } from '@/lib/telegram-reports/period';
import { secretMatches } from '@/lib/telegram-reports/secret';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return NextResponse.json({ ok: false, error: 'CRON_SECRET is not set' }, { status: 503 });
  const auth = req.headers.get('authorization') || '';
  if (!secretMatches(auth.startsWith('Bearer ') ? auth.slice(7) : null, expected)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  if (!reportBotToken()) return NextResponse.json({ ok: false, error: 'Telegram bot token is not set' }, { status: 503 });

  const dayParam = new URL(req.url).searchParams.get('day');
  const day = dayParam ? parseLocalDate(dayParam) : undefined;
  if (dayParam && !day) return NextResponse.json({ ok: false, error: 'day must be YYYY-MM-DD' }, { status: 400 });
  if (day && dateKey(day) > dateKey(lastClosedBusinessDay(new Date()))) {
    return NextResponse.json({ ok: false, error: 'That business day has not closed yet' }, { status: 400 });
  }

  try {
    const result = await runScheduledReports({ db: prisma, api: defaultTelegramApi(), day: day || undefined });
    if (result.failed) console.error(`Telegram reports: ${result.failed} failed`, result.failures);
    return NextResponse.json({ ok: true, ...result });
  } catch (e: any) {
    console.error('Telegram reports cron failed:', e);
    return NextResponse.json({ ok: false, error: 'Report run failed' }, { status: 500 });
  }
}
