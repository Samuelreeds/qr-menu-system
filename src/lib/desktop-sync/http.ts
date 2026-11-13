// src/lib/desktop-sync/http.ts
// Shared request handling for /api/desktop/sync/* (device-token authenticated).
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { authenticateDevice, type DeviceContext } from './device-auth';

export const MAX_BODY_BYTES = 2 * 1024 * 1024;

export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store', ...extra } });

const unavailable = (err: unknown) => {
  console.error('Desktop sync error:', err);
  return json({ success: false, code: 'CLOUD_UNAVAILABLE', error: 'Scandine cloud is temporarily unavailable.' }, 503, { 'Retry-After': '30' });
};

/** Authenticates the device, parses a bounded JSON body (when wanted) and runs `fn`. */
export async function handleDeviceRequest(
  req: Request,
  fn: (ctx: DeviceContext, body: any) => Promise<Response>,
  opts: { body?: boolean } = {},
) {
  try {
    const auth = await authenticateDevice(prisma, req.headers.get('authorization'));
    if (!auth.ok) return json({ success: false, code: auth.code, error: auth.error }, auth.status);
    let body: any = null;
    if (opts.body) {
      const len = Number(req.headers.get('content-length') || 0);
      if (len > MAX_BODY_BYTES) return json({ success: false, code: 'PAYLOAD_TOO_LARGE', error: 'Request is too large.' }, 413);
      const text = await req.text();
      if (text.length > MAX_BODY_BYTES) return json({ success: false, code: 'PAYLOAD_TOO_LARGE', error: 'Request is too large.' }, 413);
      try { body = JSON.parse(text); } catch { return json({ success: false, code: 'INVALID_REQUEST', error: 'Invalid request body.' }, 400); }
    }
    return await fn(auth.ctx, body);
  } catch (err) {
    return unavailable(err);
  }
}
