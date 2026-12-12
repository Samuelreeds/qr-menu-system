// Minimal Telegram Bot API client. `fetch` and the base URL are injectable so tests use a fake Telegram.
// The bot token is never logged or returned.

export type SendResult = { ok: boolean; error?: string; blocked?: boolean };

export type TelegramApi = {
  /** `threadId` posts into a topic of a group with topics. */
  sendMessage(chatId: string, text: string, threadId?: number): Promise<SendResult>;
  /** Sends a file with an HTML caption (max 1024 characters). */
  sendDocument(chatId: string, fileName: string, bytes: Uint8Array, caption: string, threadId?: number): Promise<SendResult>;
  getBotUsername(): Promise<string | null>;
};

/** Token for the reports bot: a dedicated one if configured, otherwise the platform bot. */
export const reportBotToken = () => process.env.TELEGRAM_REPORT_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '';

let cachedUsername: { token: string; name: string } | null = null;

export function createTelegramApi(opts: { token: string; fetch?: typeof fetch; baseUrl?: string; username?: string }): TelegramApi {
  const f = opts.fetch || fetch;
  const base = (opts.baseUrl || 'https://api.telegram.org').replace(/\/$/, '');
  const call = async (method: string, body: object | FormData) => {
    const init = body instanceof FormData
      ? { method: 'POST', body } // multipart: fetch sets the boundary header itself
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const res = await f(`${base}/bot${opts.token}/${method}`, init);
    let data: any = null;
    try { data = await res.json(); } catch { /* non-JSON error page */ }
    return { status: res.status, data };
  };
  const send = async (method: string, body: object | FormData): Promise<SendResult> => {
    if (!opts.token) return { ok: false, error: 'Telegram bot is not configured.' };
    try {
      const r = await call(method, body);
      if (r.data?.ok) return { ok: true };
      const desc = String(r.data?.description || `HTTP ${r.status}`).slice(0, 200);
      return { ok: false, error: desc, blocked: r.status === 403 };
    } catch (e: any) {
      return { ok: false, error: `Network error: ${String(e?.message || e).slice(0, 150)}` };
    }
  };
  return {
    sendMessage: (chatId, text, threadId) => send('sendMessage', {
      chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true,
      ...(threadId ? { message_thread_id: threadId } : {}),
    }),
    sendDocument(chatId, fileName, bytes, caption, threadId) {
      const form = new FormData();
      form.append('chat_id', chatId);
      if (threadId) form.append('message_thread_id', String(threadId));
      form.append('caption', caption);
      form.append('parse_mode', 'HTML');
      form.append('document', new Blob([bytes as any], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName);
      return send('sendDocument', form);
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
