import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { RealtimeVoiceStatus } from '../src/api.js';
import { OpenAIRealtimeSession, type RealtimePhase } from '../src/voice/openai-realtime-session.js';
import { createSpeechPlaybackCoordinator } from '../src/voice/speech-playback.js';

const ephemeral = 'ek_' + randomBytes(16).toString('hex');

const ready: RealtimeVoiceStatus = { available: true, reason: 'ready', model: 'test' };
function fixture(options: { credential?: string; microphone?: Promise<MediaStream>; answer?: string;
  policy?: (signal: AbortSignal) => Promise<RealtimeVoiceStatus>; interval?: number; timeout?: number;
  onEvent?: (event: unknown) => void;
  ownership?: ReturnType<typeof createSpeechPlaybackCoordinator> } = {}) {
  const events: RealtimePhase[] = [], sent: string[] = [], requests: RequestInit[] = [];
  let stops = 0, closes = 0, failures = 0;
  const track = { enabled: true, onended: null, stop: () => { stops++; } };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
  const channel = { readyState: 'open', onopen: null as (() => void) | null, onmessage: null as ((event: { data: string }) => void) | null,
    onclose: null, send: (value: string) => sent.push(value), close: () => {} };
  const peer = { ontrack: null, onconnectionstatechange: null, addTrack: () => {}, createDataChannel: () => channel,
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }), setLocalDescription: async () => {},
    setRemoteDescription: async () => {}, close: () => { closes++; } };
  const session = new OpenAIRealtimeSession({ microphone: () => options.microphone ?? Promise.resolve(stream),
    captureOwnership: options.ownership ?? createSpeechPlaybackCoordinator(),
    onEvent: options.onEvent,
    policy: options.policy ?? (async () => ready), policyIntervalMs: options.interval, policyTimeoutMs: options.timeout,
    peer: () => peer as unknown as RTCPeerConnection,
    credential: async () => ({ value: options.credential ?? ephemeral, expiresAt: Math.floor(Date.now() / 1000) + 60, model: 'test' }),
    fetcher: (async (_url, init) => { requests.push(init!); return new Response(options.answer ?? 'v=0\r\n', { headers: { 'content-type': 'application/sdp' } }); }) as typeof fetch
  }, phase => events.push(phase), () => {}, () => { failures++; });
  return { session, events, sent, requests, track, stream, channel, counts: () => ({ stops, closes, failures }) };
}

test('cloud voice shares exclusive ownership with local capture and releases it on stop or failure', async () => {
  const ownership = createSpeechPlaybackCoordinator(), local = {};
  assert.equal(ownership.beginCapture(local), true);
  const busy = fixture({ ownership });
  await assert.rejects(busy.session.start(), /VOICE_CAPTURE_BUSY/u);
  busy.session.stop();
  assert.equal(ownership.beginCapture({}), false, 'a failed cloud start cannot release another capture');
  ownership.endCapture(local);
  const cloud = fixture({ ownership });
  await cloud.session.start();
  assert.equal(ownership.beginCapture(local), false);
  cloud.session.stop(); assert.equal(ownership.beginCapture(local), true); ownership.endCapture(local);
  const denied = fixture({ ownership, microphone: Promise.reject(new Error('denied')) });
  await assert.rejects(denied.session.start(), /denied/u);
  assert.equal(ownership.beginCapture(local), true, 'failed capture releases ownership'); ownership.endCapture(local);
});

test('observer errors cannot prevent interruption and send failures release the microphone', async () => {
  const ownership = createSpeechPlaybackCoordinator();
  const f = fixture({ ownership, onEvent() { throw new Error('observer failed'); } });
  await f.session.start(); f.channel.onopen?.();
  const emit = (event: unknown) => f.channel.onmessage?.({ data: JSON.stringify(event) });
  emit({ type: 'response.created', response: { id: 'response' } });
  emit({ type: 'output_audio_buffer.started', response_id: 'response' });
  assert.equal(f.events.at(-1), 'speaking');
  f.channel.send = () => { throw new Error('channel closed'); };
  assert.doesNotThrow(() => f.session.interrupt());
  assert.deepEqual(f.counts(), { stops: 1, closes: 1, failures: 1 });
  assert.equal(f.events.at(-1), 'disconnected');
  const other = {}; assert.equal(ownership.beginCapture(other), true); ownership.endCapture(other);
  f.session.stop();
});

test('interrupt on a closing channel releases active response resources', async () => {
  const f = fixture(); await f.session.start(); f.channel.onopen?.();
  f.channel.onmessage?.({ data: JSON.stringify({ type: 'response.created', response: { id: 'response' } }) });
  f.channel.readyState = 'closing';
  f.session.interrupt();
  assert.deepEqual(f.counts(), { stops: 1, closes: 1, failures: 1 });
  assert.equal(f.events.at(-1), 'disconnected');
  f.session.stop();
});

test('consented session signals with an ephemeral credential, mutes, interrupts and releases resources', async () => {
  const f = fixture(); await f.session.start();
  assert.equal(f.requests.length, 1);
  assert.equal(new Headers(f.requests[0]?.headers).get('authorization'), `Bearer ${ephemeral}`);
  assert.equal(f.requests[0]?.body, 'v=0\r\n');
  f.channel.onopen?.();
  f.session.mute(true); assert.equal(f.track.enabled, false);
  f.session.mute(false); assert.equal(f.track.enabled, true);
  f.channel.onmessage?.({ data: JSON.stringify({ type: 'response.created', response: { id: 'resp_one' } }) });
  f.channel.onmessage?.({ data: JSON.stringify({ type: 'output_audio_buffer.started', response_id: 'resp_one' }) });
  f.session.interrupt();
  assert.deepEqual(f.sent.map(value => JSON.parse(value).type), ['response.cancel', 'output_audio_buffer.clear']);
  f.session.stop(); f.session.stop();
  assert.deepEqual(f.counts(), { stops: 1, closes: 1, failures: 0 });
  assert.deepEqual(f.events, ['connecting', 'listening', 'speaking', 'listening', 'disconnected']);
});

test('late playback events cannot change the phase of a newer response', async () => {
  const f = fixture(); await f.session.start(); f.channel.onopen?.();
  const emit = (event: unknown) => f.channel.onmessage?.({ data: JSON.stringify(event) });
  try {
    emit({ type: 'response.created', response: { id: 'old' } });
    emit({ type: 'output_audio_buffer.started', response_id: 'old' });
    emit({ type: 'response.created', response: { id: 'new' } });
    emit({ type: 'output_audio_buffer.started', response_id: 'new' });
    emit({ type: 'output_audio_buffer.cleared', response_id: 'old' });
    emit({ type: 'response.done', response: { id: 'old' } });
    assert.equal(f.events.at(-1), 'speaking');
    f.session.interrupt();
    assert.deepEqual(f.sent.map(value => JSON.parse(value).type), ['response.cancel', 'output_audio_buffer.clear']);
    assert.equal(f.events.at(-1), 'listening');
  } finally { f.session.stop(); }
});

test('invalid credentials and malformed signaling release microphone resources', async () => {
  const invalid = fixture({ credential: 'not-a-token' });
  await assert.rejects(invalid.session.start(), /INVALID_CREDENTIAL/);
  assert.equal(invalid.requests.length, 0); assert.equal(invalid.counts().stops, 1);
  const answer = fixture({ answer: '<html>error</html>' });
  await assert.rejects(answer.session.start(), /INVALID_ANSWER/);
  assert.deepEqual(answer.counts(), { stops: 1, closes: 1, failures: 0 });
});

test('stopping during a pending microphone permission request releases the eventual stream', async () => {
  let resolve!: (stream: MediaStream) => void;
  const pending = new Promise<MediaStream>(ok => { resolve = ok; });
  const f = fixture({ microphone: pending }); const starting = f.session.start();
  await delay(0);
  f.session.stop(); resolve(f.stream); await starting;
  assert.equal(f.counts().stops, 1); assert.equal(f.requests.length, 0);
});

test('a restricted or unreachable policy prevents microphone access and signaling', async () => {
  for (const policy of [async () => ({ available: false, reason: 'cloud-consent-required' as const }),
    async () => { throw new Error('offline'); }, async () => await new Promise<RealtimeVoiceStatus>(() => {})]) {
    const f = fixture({ policy, timeout: 20 });
    await assert.rejects(f.session.start(), /VOICE_POLICY_REVOKED/u);
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.counts(), { stops: 0, closes: 0, failures: 0 });
  }
});

test('external policy revocation stops an active session and never checks again', async () => {
  let checks = 0;
  const f = fixture({ interval: 10, timeout: 50, policy: async () => ++checks === 1 ? ready :
    { available: false, reason: 'cloud-consent-required' } });
  try {
    await f.session.start(); f.channel.onopen?.();
    for (let i = 0; i < 100 && !f.counts().failures; i++) await delay(5);
    assert.deepEqual(f.counts(), { stops: 1, closes: 1, failures: 1 });
    assert.equal(checks, 2);
    await delay(30); assert.equal(checks, 2);
  } finally { f.session.stop(); }
});

test('a stalled recheck fails closed and stopping cancels a pending check', async () => {
  let checks = 0, cancelled = 0;
  const f = fixture({ interval: 10, timeout: 20, policy: async signal => {
    if (++checks === 1) return ready;
    signal.addEventListener('abort', () => { cancelled++; }, { once: true });
    return await new Promise<RealtimeVoiceStatus>(() => {});
  } });
  try {
    await f.session.start();
    for (let i = 0; i < 100 && !f.counts().failures; i++) await delay(5);
    assert.deepEqual(f.counts(), { stops: 1, closes: 1, failures: 1 });
    assert.equal(cancelled, 1);
  } finally { f.session.stop(); }

  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  const g = fixture({ policy: async signal => {
    signal.addEventListener('abort', () => { cancelled++; }, { once: true });
    started(); return await new Promise<RealtimeVoiceStatus>(() => {});
  } });
  const opening = g.session.start(); await pending; g.session.stop(); await opening;
  assert.equal(cancelled, 2); assert.equal(g.requests.length, 0);
});
