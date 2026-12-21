import { CalendarConnectorError } from './google-calendar-connector.js';

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';

const validToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9._~+/=-]{16,2048}$/u.test(value);

/** Credentials are supplied by the local administrator and are never returned to the browser. */
export function googleOAuthConfiguration(env: NodeJS.ProcessEnv) {
  const clientId = env.ECHA_GOOGLE_OAUTH_CLIENT_ID, clientSecret = env.ECHA_GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = env.ECHA_GOOGLE_OAUTH_REFRESH_TOKEN;
  if (!clientId || !/^[A-Za-z0-9._-]{8,256}$/u.test(clientId) ||
      !clientSecret || !/^[A-Za-z0-9._~-]{8,256}$/u.test(clientSecret) || !validToken(refreshToken)) return undefined;
  return { clientId, clientSecret, refreshToken };
}

type OAuthConfig = NonNullable<ReturnType<typeof googleOAuthConfiguration>>;

async function oauthPost(endpoint: string, body: URLSearchParams, fetcher: typeof fetch, signal: AbortSignal) {
  const timeout = AbortSignal.timeout(15_000);
  let response: Response;
  try {
    response = await fetcher(endpoint, { method: 'POST', redirect: 'error', credentials: 'omit',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body, signal: AbortSignal.any([signal, timeout]) });
  } catch { throw new CalendarConnectorError(signal.aborted ? 'CALENDAR_DISCONNECTED' : 'CALENDAR_OAUTH_UNAVAILABLE'); }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new CalendarConnectorError(response.status === 400 ? 'CALENDAR_OAUTH_REJECTED' : 'CALENDAR_OAUTH_UNAVAILABLE');
  }
  return response;
}

export async function refreshGoogleCalendarToken(config: OAuthConfig, fetcher: typeof fetch, signal: AbortSignal, now: () => number) {
  const response = await oauthPost(TOKEN_ENDPOINT, new URLSearchParams({ grant_type: 'refresh_token',
    client_id: config.clientId, client_secret: config.clientSecret, refresh_token: config.refreshToken }), fetcher, signal);
  const reader = response.body?.getReader();
  if (!reader) throw new CalendarConnectorError('CALENDAR_OAUTH_INVALID_RESPONSE');
  let size = 0; const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 16_384) { await reader.cancel().catch(() => {}); throw new Error(); }
      chunks.push(part.value);
    }
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || !('access_token' in data) || !validToken(data.access_token) ||
        !('expires_in' in data) || !Number.isSafeInteger(data.expires_in) || Number(data.expires_in) < 60 ||
        Number(data.expires_in) > 86400 || !('token_type' in data) || String(data.token_type).toLowerCase() !== 'bearer') throw new Error();
    if ('scope' in data && (typeof data.scope !== 'string' || data.scope.trim() !== SCOPE)) throw new Error();
    signal.throwIfAborted();
    return { token: data.access_token, expiresAt: now() + Number(data.expires_in) * 1000 };
  } catch { throw new CalendarConnectorError(signal.aborted ? 'CALENDAR_DISCONNECTED' : 'CALENDAR_OAUTH_INVALID_RESPONSE'); }
  finally { reader.releaseLock(); }
}

export async function revokeGoogleCalendarToken(config: OAuthConfig, fetcher: typeof fetch, signal: AbortSignal) {
  const response = await oauthPost(REVOKE_ENDPOINT, new URLSearchParams({ token: config.refreshToken }), fetcher, signal);
  await response.body?.cancel().catch(() => {});
}
