import type { RealtimeVoiceSession, RealtimeVoiceStatus } from '../api';
import { localSpeechPlayback } from './speech-playback';

export type RealtimePhase = 'connecting' | 'listening' | 'speaking' | 'disconnected';
export type RealtimeVoiceDependencies = {
  microphone: () => Promise<MediaStream>;
  peer: () => RTCPeerConnection;
  credential: (signal: AbortSignal) => Promise<RealtimeVoiceSession>;
  policy: (signal: AbortSignal) => Promise<RealtimeVoiceStatus>;
  fetcher: typeof fetch;
  onEvent?: (event: unknown) => void;
  /** May shorten checks for tests or stricter deployments. */
  policyIntervalMs?: number;
  policyTimeoutMs?: number;
  /** Shared with local capture and playback. Injectable for protocol tests. */
  captureOwnership?: Pick<typeof localSpeechPlayback, 'beginCapture' | 'endCapture'>;
};

const POLICY_INTERVAL_MS = 10_000, POLICY_TIMEOUT_MS = 5_000;

/** Bound even a policy adapter that ignores cancellation. Late results cannot
 * authorize an already closed session. */
function checkPolicy(check: RealtimeVoiceDependencies['policy'], signal: AbortSignal, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const finish = (error?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      controller.abort();
      if (error) reject(error); else resolve();
    };
    let settled = false;
    const settle = (error?: Error) => { if (!settled) { settled = true; finish(error); } };
    const abort = () => settle(new Error('VOICE_POLICY_REVOKED'));
    const timer = setTimeout(abort, timeoutMs);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) { abort(); return; }
    try {
      void check(controller.signal).then(status => {
        if (status?.available === true && status.reason === 'ready') settle(); else abort();
      }, abort);
    } catch { abort(); }
  });
}

/** A single consented session. Credentials and media never enter application storage. */
export class OpenAIRealtimeSession {
  private readonly abort = new AbortController();
  private peer: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private stream: MediaStream | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private policyTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private responding = false;
  private playing = false;
  private responseId: string | null = null;
  private playbackId: string | null = null;
  private readonly seenResponses = new Set<string>();

  constructor(private readonly deps: RealtimeVoiceDependencies,
    private readonly phase: (phase: RealtimePhase) => void,
    private readonly audio: (stream: MediaStream) => void,
    private readonly failed: () => void) {}

  async start(): Promise<void> {
    if (this.started || this.abort.signal.aborted) throw new Error('SESSION_CLOSED');
    this.started = true;
    const ownership = this.deps.captureOwnership ?? localSpeechPlayback;
    if (!ownership.beginCapture(this)) throw new Error('VOICE_CAPTURE_BUSY');
    this.phase('connecting');
    this.timer = setTimeout(() => { this.stop(); this.failed(); }, 30_000);
    try {
      const bounded = (value: number | undefined, maximum: number) =>
        value !== undefined && Number.isSafeInteger(value) && value > 0 ? Math.min(value, maximum) : maximum;
      const interval = bounded(this.deps.policyIntervalMs, POLICY_INTERVAL_MS);
      const timeout = bounded(this.deps.policyTimeoutMs, POLICY_TIMEOUT_MS);
      const check = () => checkPolicy(this.deps.policy, this.abort.signal, timeout);
      await check();
      this.abort.signal.throwIfAborted();
      const schedulePolicyCheck = () => {
        this.policyTimer = setTimeout(() => {
          void check().then(() => {
            if (!this.abort.signal.aborted) schedulePolicyCheck();
          }, () => {
            if (!this.abort.signal.aborted) { this.stop(); this.failed(); }
          });
        }, interval);
      };
      schedulePolicyCheck();
      const stream = await this.deps.microphone();
      if (this.abort.signal.aborted) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      if (!stream.getAudioTracks().length) throw new Error('NO_AUDIO_TRACK');
      const credential = await this.deps.credential(this.abort.signal);
      this.abort.signal.throwIfAborted();
      if (!/^ek_[A-Za-z0-9_-]{8,512}$/u.test(credential.value) || !Number.isSafeInteger(credential.expiresAt) ||
          credential.expiresAt * 1000 <= Date.now()) throw new Error('INVALID_CREDENTIAL');
      const peer = this.deps.peer(); this.peer = peer;
      for (const track of stream.getAudioTracks()) {
        track.onended = () => { if (!this.abort.signal.aborted) { this.stop(); this.failed(); } };
        peer.addTrack(track, stream);
      }
      peer.ontrack = event => {
        if (!this.abort.signal.aborted && event.track.kind === 'audio') this.audio(event.streams[0] ?? new MediaStream([event.track]));
      };
      peer.onconnectionstatechange = () => {
        if (!this.abort.signal.aborted && ['failed', 'closed', 'disconnected'].includes(peer.connectionState)) {
          this.stop(); this.failed();
        }
      };
      const channel = peer.createDataChannel('oai-events'); this.channel = channel;
      channel.onopen = () => {
        if (this.abort.signal.aborted) return;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => { this.stop(); this.failed(); }, 60 * 60 * 1000);
        this.phase('listening');
      };
      channel.onmessage = event => {
        if (this.abort.signal.aborted || typeof event.data !== 'string' || event.data.length > 64_000) return;
        let data: unknown;
        try { data = JSON.parse(event.data); } catch { return; }
        if (!data || typeof data !== 'object' || !('type' in data)) return;
        // Diagnostic observers cannot prevent processing of playback state.
        try { this.deps.onEvent?.(data); } catch { /* Ignore observer failures. */ }
        const record = data as Record<string, unknown>;
        const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
        const response = record.response && typeof record.response === 'object' ? record.response as Record<string, unknown> : null;
        switch (data.type) {
          case 'response.created':
            if (validId(response?.id) && !this.seenResponses.has(response.id)) {
              this.seenResponses.add(response.id);
              if (this.seenResponses.size > 40) this.seenResponses.delete(this.seenResponses.values().next().value!);
              this.responseId = response.id; this.responding = true;
            }
            break;
          case 'output_audio_buffer.started':
            if (validId(record.response_id) && record.response_id === this.responseId) {
              this.playbackId = record.response_id; this.playing = true; this.phase('speaking');
            }
            break;
          case 'output_audio_buffer.stopped':
          case 'output_audio_buffer.cleared':
            if (validId(record.response_id) && record.response_id === this.playbackId) {
              this.playing = false; this.playbackId = null; this.phase('listening');
            }
            break;
          case 'response.done':
            if (validId(response?.id) && response.id === this.responseId) {
              this.responding = false;
              if (response.status === 'cancelled' || response.status === 'failed' || response.status === 'incomplete') this.responseId = null;
              if (!this.playing) this.phase('listening');
            }
            break;
          // No tool calls, application context, transcripts or model events are forwarded.
        }
      };
      channel.onclose = () => { if (!this.abort.signal.aborted) { this.stop(); this.failed(); } };
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      this.abort.signal.throwIfAborted();
      if (!offer.sdp) throw new Error('INVALID_OFFER');
      const response = await this.deps.fetcher('https://api.openai.com/v1/realtime/calls', {
        method: 'POST', redirect: 'error', signal: this.abort.signal,
        headers: { Authorization: `Bearer ${credential.value}`, 'Content-Type': 'application/sdp' }, body: offer.sdp
      });
      if (!response.ok || !response.headers.get('content-type')?.toLowerCase().startsWith('application/sdp'))
        throw new Error('SIGNALING_FAILED');
      if (!response.body) throw new Error('INVALID_ANSWER');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sdp = '', bytes = 0;
      try {
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > 1_000_000) throw new Error('INVALID_ANSWER');
          sdp += decoder.decode(part.value, { stream: true });
        }
        sdp += decoder.decode();
      } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
      if (!sdp.startsWith('v=0')) throw new Error('INVALID_ANSWER');
      this.abort.signal.throwIfAborted();
      await peer.setRemoteDescription({ type: 'answer', sdp });
    } catch (error) {
      if (this.abort.signal.aborted) return;
      this.stop();
      throw error;
    }
  }

  mute(muted: boolean) { this.stream?.getAudioTracks().forEach(track => { track.enabled = !muted; }); }

  interrupt() {
    if (this.channel?.readyState !== 'open') {
      if (!this.abort.signal.aborted && (this.responding || this.playing)) { this.stop(); this.failed(); }
      return;
    }
    try {
      if (this.responding && this.responseId) this.channel.send(JSON.stringify({ type: 'response.cancel', response_id: this.responseId }));
      if (this.playing) this.channel.send(JSON.stringify({ type: 'output_audio_buffer.clear' }));
    } catch {
      // The channel can close between the readiness check and send. End the
      // session so an uninterruptible response cannot retain microphone access.
      this.stop(); this.failed(); return;
    }
    this.responding = false; this.playing = false; this.playbackId = null; this.responseId = null; this.phase('listening');
  }

  stop() {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    if (this.timer) clearTimeout(this.timer);
    if (this.policyTimer) clearTimeout(this.policyTimer);
    this.timer = null;
    this.policyTimer = null;
    if (this.channel) { this.channel.onclose = null; this.channel.onmessage = null; this.channel.onopen = null; this.channel.close(); }
    if (this.peer) { this.peer.onconnectionstatechange = null; this.peer.ontrack = null; this.peer.close(); }
    this.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
    (this.deps.captureOwnership ?? localSpeechPlayback).endCapture(this);
    this.channel = null; this.peer = null; this.stream = null;
    this.responseId = null; this.playbackId = null; this.responding = false; this.playing = false;
    this.seenResponses.clear();
    this.phase('disconnected');
  }
}
