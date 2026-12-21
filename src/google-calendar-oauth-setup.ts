import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';

const SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';
export function createCalendarAuthorization(clientId: string, redirect: string) {
  const verifier = randomBytes(32).toString('base64url'), state = randomBytes(32).toString('base64url');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'code',
    scope: SCOPE, access_type: 'offline', prompt: 'consent', state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }).toString();
  return { url, verifier, state };
}

export async function calendarCallback() {
  let server!: Server, accept!: (code: string) => void, reject!: (error: Error) => void;
  let state = '';
  const result = new Promise<string>((resolve, fail) => { accept = resolve; reject = fail; });
  // Attach a handler immediately, including for timeouts before the caller awaits the result.
  void result.catch(() => {});
  server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    let url: URL;
    try { url = new URL(req.url ?? '/', 'http://127.0.0.1'); } catch { res.writeHead(400).end(); return; }
    const supplied = Buffer.from(url.searchParams.get('state') ?? ''), expected = Buffer.from(state);
    if (req.method !== 'GET' || url.pathname !== '/oauth/callback' || !state ||
      supplied.length !== expected.length || !timingSafeEqual(supplied, expected) ||
      url.searchParams.getAll('state').length !== 1) { res.writeHead(400).end('Invalid callback.'); return; }
    const code = url.searchParams.get('code');
    if (url.searchParams.has('error') || !code || code.length > 2048 || url.searchParams.getAll('code').length !== 1) {
      res.writeHead(400).end('Authorization was not completed.'); reject(new Error('OAUTH_DENIED')); return;
    }
    res.writeHead(200).end('Authorization received. You may close this tab.');
    accept(code);
  });
  await new Promise<void>((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('OAUTH_LISTENER_FAILED');
  const timer = setTimeout(() => reject(new Error('OAUTH_TIMEOUT')), 180_000);
  const close = () => { clearTimeout(timer); server.closeAllConnections(); server.close(); };
  return { redirect: `http://127.0.0.1:${address.port}/oauth/callback`, result,
    setState: (value: string) => { state = value; }, close };
}

export async function exchangeCalendarCode(input: { clientId: string; clientSecret: string; code: string; verifier: string; redirect: string },
  fetcher: typeof fetch = fetch): Promise<string> {
  const response = await fetcher('https://oauth2.googleapis.com/token', { method: 'POST', redirect: 'error', credentials: 'omit',
    signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: input.clientId, client_secret: input.clientSecret,
      code: input.code, code_verifier: input.verifier, redirect_uri: input.redirect }) });
  if (!response.ok || !response.body) { await response.body?.cancel().catch(() => {}); throw new Error('OAUTH_EXCHANGE_FAILED'); }
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.length;
      if (size > 16_384) { await reader.cancel(); throw new Error('OAUTH_EXCHANGE_FAILED'); }
      chunks.push(part.value);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
    if (typeof data.refresh_token !== 'string' || !/^[A-Za-z0-9._~+/=-]{16,2048}$/u.test(data.refresh_token) ||
        (data.scope !== undefined && data.scope !== SCOPE)) throw new Error('OAUTH_EXCHANGE_FAILED');
    return data.refresh_token;
  } catch { throw new Error('OAUTH_EXCHANGE_FAILED'); }
  finally { reader.releaseLock(); }
}
