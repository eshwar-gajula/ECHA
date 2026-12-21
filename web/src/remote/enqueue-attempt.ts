type Attempt = { digest: string; key: string };
type AttemptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Keep only a content digest and request key in tab storage. The text itself
 * stays in the editor. An uncertain response can be retried after a reload. */
export function createRemoteEnqueueAttempts(storage?: AttemptStorage, cryptoSource: Crypto = crypto) {
  const memory = new Map<string, Attempt>();
  const slot = (projectId: string) => `echa:remote-enqueue:v1:${projectId}`;
  async function keyFor(projectId: string, input: string) {
    const bytes = await cryptoSource.subtle.digest('SHA-256', new TextEncoder().encode(input));
    const digest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
    let prior = memory.get(projectId);
    if (!prior && storage) {
      try {
        const parsed = JSON.parse(storage.getItem(slot(projectId)) ?? 'null') as Attempt | null;
        if (parsed && /^[a-f0-9]{64}$/u.test(parsed.digest) && /^[a-f0-9-]{36}$/iu.test(parsed.key)) prior = parsed;
      } catch { /* Tab storage may be unavailable or contain invalid data. */ }
    }
    if (prior?.digest === digest) { memory.set(projectId, prior); return prior.key; }
    const attempt = { digest, key: cryptoSource.randomUUID() };
    memory.set(projectId, attempt);
    try { storage?.setItem(slot(projectId), JSON.stringify(attempt)); } catch { /* Keep the in-memory attempt. */ }
    return attempt.key;
  }
  function confirmed(projectId: string) {
    memory.delete(projectId);
    try { storage?.removeItem(slot(projectId)); } catch { /* Storage is optional. */ }
  }
  return { keyFor, confirmed };
}
