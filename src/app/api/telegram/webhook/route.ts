// Telegram webhook for the reports bot: account linking (/start <code>) and /report in private chats.
// Telegram sends the secret configured with setWebhook in the X-Telegram-Bot-Api-Secret-Token header;
// requests without it are refused. Without TELEGRAM_WEBHOOK_SECRET the endpoint is disabled.
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { handleTelegramUpdate } from '@/lib/telegram-reports/service';
import { defaultTelegramApi } from '@/lib/telegram-reports/telegram';
import { secretMatches } from '@/lib/telegram-reports/secret';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request) {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!expected) return NextResponse.json({ ok: false, error: 'Not configured' }, { status: 503 });
  if (!secretMatches(req.headers.get('x-telegram-bot-api-secret-token'), expected)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  let update: any;
  try { update = await req.json(); } catch { return NextResponse.json({ ok: true }); }
  // Always answer 200 so Telegram does not retry the same message over and over.
  await handleTelegramUpdate(update, { db: prisma, api: defaultTelegramApi() });
  return NextResponse.json({ ok: true });
}
