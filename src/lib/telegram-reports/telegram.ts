// Minimal Telegram Bot API client. `fetch` and the base URL are injectable so tests use a fake Telegram.
// The bot token is never logged or returned.

export type TelegramApi = {
  sendMessage(chatId: string, text: string): Promise<{ ok: boolean; error?: string; blocked?: boolean }>;
  getBotUsername(): Promise<string | null>;
};

/** Token for the reports bot: a dedicated one if configured, otherwise the platform bot. */
export const reportBotToken = () => process.env.TELEGRAM_REPORT_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '';

let cachedUsername: { token: string; name: string } | null = null;

export function createTelegramApi(opts: { token: string; fetch?: typeof fetch; baseUrl?: string; username?: string }): TelegramApi {
  const f = opts.fetch || fetch;
  const base = (opts.baseUrl || 'https://api.telegram.org').replace(/\/$/, '');
  const call = async (method: string, body: object) => {
    const res = await f(`${base}/bot${opts.token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let data: any = null;
    try { data = await res.json(); } catch { /* non-JSON error page */ }
    return { status: res.status, data };
  };
  return {
    async sendMessage(chatId, text) {
      if (!opts.token) return { ok: false, error: 'Telegram bot is not configured.' };
      try {
        const r = await call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
        if (r.data?.ok) return { ok: true };
        const desc = String(r.data?.description || `HTTP ${r.status}`).slice(0, 200);
        return { ok: false, error: desc, blocked: r.status === 403 };
      } catch (e: any) {
        return { ok: false, error: `Network error: ${String(e?.message || e).slice(0, 150)}` };
      }
    },
    async getBotUsername() {
      if (opts.username) return opts.username.replace(/^@/, '');
      if (!opts.token) return null;
      if (cachedUsername?.token === opts.token) return cachedUsername.name;
      try {
        const r = await call('getMe', {});
        const name = r.data?.result?.username;
        if (name) cachedUsername = { token: opts.token, name };
        return name || null;
      } catch { return null; }
    },
  };
}

/** The API for the configured reports bot (production). */
export const defaultTelegramApi = () => createTelegramApi({ token: reportBotToken(), username: process.env.TELEGRAM_BOT_USERNAME || undefined });

/** Sends several messages in order; stops at the first failure. */
export async function sendAll(api: TelegramApi, chatId: string, messages: string[]) {
  for (const m of messages) {
    const r = await api.sendMessage(chatId, m);
    if (!r.ok) return r;
  }
  return { ok: true as const };
}
