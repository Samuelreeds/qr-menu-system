// One-time setup of the reports bot webhook and its command menu.
// Reads the bot token and webhook secret from environment variables; never prints them.
//
//   TELEGRAM_BOT_TOKEN=...  TELEGRAM_WEBHOOK_SECRET=...  node scripts/telegram-setup-webhook.mjs https://scandine.xyz
//   (TELEGRAM_REPORT_BOT_TOKEN is used instead if set.)
//   --check    only show the current webhook, change nothing
//   --replace  allowed to replace a DIFFERENT existing webhook URL
const args = process.argv.slice(2);
const check = args.includes('--check');
const replace = args.includes('--replace');
const site = args.find((a) => !a.startsWith('--'));
const token = (process.env.TELEGRAM_REPORT_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
const secret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
if (!token) { console.error('Set TELEGRAM_BOT_TOKEN (or TELEGRAM_REPORT_BOT_TOKEN) first.'); process.exit(1); }

const api = async (method, body = {}) => {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) throw new Error(`${method} failed: ${d.description || r.status}`);
  return d.result;
};

const me = await api('getMe');
const info = await api('getWebhookInfo');
console.log(`Bot: @${me.username}`);
console.log(`Current webhook: ${info.url || '(none)'}  pending updates: ${info.pending_update_count}${info.last_error_message ? `  last error: ${info.last_error_message}` : ''}`);
if (check) process.exit(0);

if (!site || !/^https:\/\//.test(site)) { console.error('Give the site address, e.g. https://scandine.xyz'); process.exit(1); }
if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret)) { console.error('Set TELEGRAM_WEBHOOK_SECRET to 32+ random letters/digits (the same value as in Vercel).'); process.exit(1); }
const url = `${site.replace(/\/$/, '')}/api/telegram/webhook`;
if (info.url && info.url !== url && !replace) {
  console.error(`This bot already sends its messages to ${info.url}. Replacing it would break that. Re-run with --replace only if that is intended.`);
  process.exit(1);
}
await api('setWebhook', { url, secret_token: secret, allowed_updates: ['message'], max_connections: 10 });
await api('setMyCommands', {
  commands: [
    { command: 'report', description: 'Report: today, yesterday, month, lastmonth, 2026-12-05, 2026-12-01 2026-12-05' },
    { command: 'pause', description: 'Pause automatic reports' },
    { command: 'resume', description: 'Resume automatic reports' },
    { command: 'disconnect', description: 'Unlink this Telegram account' },
    { command: 'help', description: 'Help' },
  ],
  scope: { type: 'all_private_chats' },
});
const after = await api('getWebhookInfo');
console.log(`✅ Webhook set: ${after.url}`);
