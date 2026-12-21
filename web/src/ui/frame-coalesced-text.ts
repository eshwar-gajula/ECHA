export type FrameScheduler = {
  request(callback: () => void): number;
  cancel(handle: number): void;
  now?(): number;
  delay?(callback: () => void, milliseconds: number): number;
  cancelDelay?(handle: number): void;
};

const browserFrameScheduler: FrameScheduler = {
  request(callback) {
    if (typeof globalThis.requestAnimationFrame === 'function') return globalThis.requestAnimationFrame(callback);
    return globalThis.setTimeout(callback, 16) as unknown as number;
  },
  cancel(handle) {
    if (typeof globalThis.cancelAnimationFrame === 'function') globalThis.cancelAnimationFrame(handle);
    else globalThis.clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
  },
  now: () => performance.now(),
  delay: (callback, milliseconds) => globalThis.setTimeout(callback, milliseconds) as unknown as number,
  cancelDelay: handle => globalThis.clearTimeout(handle as unknown as ReturnType<typeof setTimeout>)
};

/** Coalesce full snapshots and limit expensive Markdown parsing as responses grow. */
export function createFrameCoalescedTextSink(update: (text: string) => void, scheduler = browserFrameScheduler) {
  let pendingText: string | undefined;
  let frame: number | null = null;
  let timer: number | null = null;
  let lastPublished: number | null = null;

  function interval(text: string) { return text.length >= 64_000 ? 250 : text.length >= 16_000 ? 120 : 32; }

  function schedule() {
    if (frame !== null || timer !== null || pendingText === undefined) return;
    const remaining = lastPublished === null || !scheduler.now || !scheduler.delay || !scheduler.cancelDelay ? 0
      : Math.max(0, interval(pendingText) - (scheduler.now() - lastPublished));
    if (remaining > 0) {
      timer = scheduler.delay!(() => { timer = null; schedule(); }, remaining);
      return;
    }
    frame = scheduler.request(() => { frame = null; flushPending(); });
  }

  function cancelScheduled() {
    if (frame !== null) scheduler.cancel(frame);
    if (timer !== null) scheduler.cancelDelay?.(timer);
    frame = null; timer = null;
  }

  function flushPending() {
    if (pendingText === undefined) return;
    const text = pendingText;
    pendingText = undefined;
    lastPublished = scheduler.now?.() ?? null;
    update(text);
  }

  return {
    push(text: string) {
      pendingText = text;
      schedule();
    },
    flush() {
      cancelScheduled();
      flushPending();
    },
    cancel() {
      cancelScheduled();
      pendingText = undefined;
      lastPublished = null;
    }
  };
}
