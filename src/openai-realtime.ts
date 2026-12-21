import { Hono } from 'hono';
import type { Store } from './storage.js';
import { Type } from 'typebox';
import { RealtimeIssuanceBudget } from './realtime-issuance-budget.js';

type RealtimeConfig = { apiKey: string; model: string; transcription?: 'gpt-transcribe' };
export const realtimeStatusSchema = Type.Object({ available: Type.Boolean(),
  reason: Type.Union([Type.Literal('not-configured'), Type.Literal('cloud-consent-required'), Type.Literal('ready')]),
  model: Type.Optional(Type.String()), transcription: Type.Optional(Type.Boolean()) }, { additionalProperties: false });
export const realtimeSessionSchema = Type.Object({ value: Type.String(), expiresAt: Type.Integer(), model: Type.String() },
  { additionalProperties: false });

function untilAborted<T>(pending: Promise<T>, signal: AbortSignal, discard?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const abort = () => { if (!settled) { settled = true; reject(signal.reason); } };
    signal.addEventListener('abort', abort, { once: true });
    pending.then(value => {
      signal.removeEventListener('abort', abort);
      if (settled) { discard?.(value); return; }
      settled = true; resolve(value);
    }, error => { signal.removeEventListener('abort', abort); if (!settled) { settled = true; reject(error); } });
    if (signal.aborted) abort();
  });
}

/** Explicit opt-in. The server key never leaves the gateway. */
export function realtimeConfig(env: NodeJS.ProcessEnv = process.env): RealtimeConfig | undefined {
  const apiKey = env.ECHA_OPENAI_API_KEY?.trim(), model = env.ECHA_OPENAI_REALTIME_MODEL?.trim();
  if (!apiKey || apiKey.length > 4096 || /[\s\x00-\x1f\x7f]/u.test(apiKey) || !model ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/u.test(model)) return undefined;
  const transcription = env.ECHA_OPENAI_REALTIME_TRANSCRIPTION_MODEL?.trim();
  return { apiKey, model, ...(transcription === 'gpt-transcribe' ? { transcription } : {}) };
}

/** Creates short-lived WebRTC credentials only for a cloud-assisted project.
 * Audio and SDP go directly from the explicitly consenting browser to OpenAI. */
export function createOpenAIRealtimeApi(store: Store, options: {
  config?: () => RealtimeConfig | undefined; fetcher?: typeof fetch; budget?: RealtimeIssuanceBudget;
} = {}) {
  const app = new Hono(), config = options.config ?? realtimeConfig, fetcher = options.fetcher ?? fetch;
  const budget = options.budget ?? new RealtimeIssuanceBudget();
  app.get('/v1/projects/:projectId/realtime/status', c => {
    c.header('cache-control', 'private, no-store');
    const policy = store.getProjectPrivacyPolicy(c.req.param('projectId'));
    if (!policy) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    const configured = config();
    const consented = policy.privacy === 'cloud-assisted';
    return c.json({ available: Boolean(configured && consented),
      reason: !configured ? 'not-configured' : !consented ? 'cloud-consent-required' : 'ready',
      ...(configured && consented ? { model: configured.model, ...(configured.transcription ? { transcription: true } : {}) } : {}) });
  });
  app.post('/v1/projects/:projectId/realtime/session', async c => {
    c.header('cache-control', 'private, no-store');
    const projectId = c.req.param('projectId'), policy = store.getProjectPrivacyPolicy(projectId);
    if (!policy) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);
    if (policy.privacy !== 'cloud-assisted') return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
    if (c.req.header('x-echa-voice-consent') !== 'live-audio-to-openai') return c.json({ error: 'VOICE_CONSENT_REQUIRED' }, 403);
    const configured = config();
    if (!configured) return c.json({ error: 'REALTIME_NOT_CONFIGURED' }, 503);
    if (configured.transcription && c.req.header('x-echa-transcription-consent') !== 'cloud-transcription') {
      return c.json({ error: 'TRANSCRIPTION_CONSENT_REQUIRED' }, 403);
    }
    // This endpoint accepts no user content, model overrides or credentials.
    if (new URL(c.req.url).search || c.req.header('content-length') && c.req.header('content-length') !== '0') {
      return c.json({ error: 'INVALID_REALTIME_REQUEST' }, 400);
    }
    const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(15_000)]);
    let release: (() => void) | undefined;
    try {
      // The Node adapter supplies a stream even for an empty POST.
      const incoming = c.req.raw.body?.getReader();
      if (incoming) {
        const bodySignal = AbortSignal.any([signal, AbortSignal.timeout(2_000)]);
        try {
          for (let count = 0; ; count++) {
            const part = await untilAborted(incoming.read(), bodySignal);
            if (part.done) break;
            if (part.value.byteLength || count >= 16) return c.json({ error: 'INVALID_REALTIME_REQUEST' }, 400);
          }
        } catch { return c.json({ error: 'INVALID_REALTIME_REQUEST' }, 400); }
        finally { void incoming.cancel().catch(() => {}); }
      }
      // Reading an empty streamed request can yield to a privacy change. Do
      // not contact the provider after consent has been withdrawn or renewed.
      const beforeDispatch = store.getProjectPrivacyPolicy(projectId);
      if (signal.aborted || beforeDispatch?.privacy !== 'cloud-assisted' || beforeDispatch.revision !== policy.revision) {
        return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
      }
      const admission = budget.acquire(projectId);
      if ('retryAfter' in admission) {
        c.header('retry-after', String(admission.retryAfter));
        return c.json({ error: 'REALTIME_RATE_LIMITED' }, 429);
      }
      release = admission.release;
      const response = await untilAborted(fetcher('https://api.openai.com/v1/realtime/client_secrets', {
        method: 'POST', redirect: 'error', signal,
        headers: { authorization: `Bearer ${configured.apiKey}`, 'content-type': 'application/json',
          'OpenAI-Safety-Identifier': projectId.slice(0, 128) },
        body: JSON.stringify({ session: { type: 'realtime', model: configured.model, tools: [], audio: {
          input: { turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300,
            silence_duration_ms: 500, create_response: true, interrupt_response: true },
            ...(configured.transcription ? { transcription: { model: configured.transcription } } : {}) },
          output: { voice: 'marin' } } } })
      }), signal, late => { void late.body?.cancel().catch(() => {}); });
      if (response.redirected || !response.ok || !/^application\/json(?:\s*;|$)/iu.test(response.headers.get('content-type') ?? '')) {
        void response.body?.cancel().catch(() => {}); return c.json({ error: 'REALTIME_PROVIDER_UNAVAILABLE' }, 502);
      }
      const reader = response.body?.getReader();
      if (!reader) return c.json({ error: 'REALTIME_PROVIDER_UNAVAILABLE' }, 502);
      const chunks: Uint8Array[] = []; let length = 0;
      try {
        for (;;) {
          signal.throwIfAborted(); const part = await untilAborted(reader.read(), signal);
          if (part.done) break;
          length += part.value.byteLength;
          if (length > 65_536) throw new Error('REALTIME_PROVIDER_UNAVAILABLE');
          chunks.push(part.value);
        }
      } finally { void reader.cancel().catch(() => {}); }
      const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!data || typeof data !== 'object' || !('value' in data) || typeof data.value !== 'string' ||
          !/^ek_[A-Za-z0-9_-]{8,512}$/u.test(data.value) || !('expires_at' in data) ||
          typeof data.expires_at !== 'number' || !Number.isSafeInteger(data.expires_at) || data.expires_at * 1000 <= Date.now()) {
        return c.json({ error: 'REALTIME_PROVIDER_UNAVAILABLE' }, 502);
      }
      const current = store.getProjectPrivacyPolicy(projectId);
      if (current?.privacy !== 'cloud-assisted' || current.revision !== policy.revision || signal.aborted) {
        return c.json({ error: 'PROJECT_PRIVACY_RESTRICTED' }, 403);
      }
      return c.json({ value: data.value, expiresAt: data.expires_at, model: configured.model });
    } catch { return c.json({ error: 'REALTIME_PROVIDER_UNAVAILABLE' }, 502); }
    // A transport that ignores abort may still be running. Retain its slot
    // until the budget lease expires in that case.
    finally { if (!signal.aborted) release?.(); }
  });
  return app;
}
