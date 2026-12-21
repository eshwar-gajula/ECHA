import type { McpResource } from './mcp-resources.js';

export type McpResourceUpdateListener = (uri: string) => void;
type Entry = { listener: McpResourceUpdateListener; stop: () => void; disconnected?: () => void };

/** Subscriptions are scoped to one negotiated client session and its explicit resource allowlist. */
export class McpResourceSubscriptions {
  private supported = false;
  private entries = new Map<string, Entry>();
  constructor(private readonly request: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>) {}
  configure(capabilities: unknown) {
    if (!capabilities || typeof capabilities !== 'object' || !('resources' in capabilities)) return;
    const resources = capabilities.resources;
    this.supported = Boolean(resources && typeof resources === 'object' && 'subscribe' in resources && resources.subscribe === true);
  }
  get available() { return this.supported; }
  async subscribe(uri: string, resources: readonly McpResource[], listener: McpResourceUpdateListener, signal?: AbortSignal,
    disconnected?: () => void): Promise<() => Promise<void>> {
    signal?.throwIfAborted();
    if (!this.supported) throw new Error('MCP_SUBSCRIPTIONS_UNSUPPORTED');
    if (!resources.some(resource => resource.uri === uri)) throw new Error('MCP_RESOURCE_DENIED');
    if (this.entries.has(uri) || this.entries.size >= 32) throw new Error('MCP_SUBSCRIPTION_LIMIT_OR_DUPLICATE');
    let active = true;
    const stop = () => { active = false; this.entries.delete(uri); signal?.removeEventListener('abort', abort); };
    const unsubscribe = async () => {
      if (!active) return;
      stop();
      const timeout = AbortSignal.timeout(1000);
      await this.request('resources/unsubscribe', { uri }, signal ? AbortSignal.any([signal, timeout]) : timeout).catch(() => {});
    };
    // Cancellation can represent a privacy revocation. Do not send another remote request.
    const abort = () => { stop(); };
    this.entries.set(uri, { listener, stop, ...(disconnected ? { disconnected } : {}) });
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await this.request('resources/subscribe', { uri }, signal);
      signal?.throwIfAborted();
      return unsubscribe;
    } catch (error) { if (active) await unsubscribe(); throw error; }
  }
  receive(params: unknown): void {
    if (!params || typeof params !== 'object' || Array.isArray(params) || !('uri' in params) || typeof params.uri !== 'string') return;
    const entry = this.entries.get(params.uri);
    if (entry) { try { entry.listener(params.uri); } catch { /* A listener cannot disrupt the transport. */ } }
  }
  clear(notify = false): void {
    for (const entry of [...this.entries.values()]) {
      entry.stop();
      if (notify) try { entry.disconnected?.(); } catch { /* Listener failures do not affect cleanup. */ }
    }
  }
}
