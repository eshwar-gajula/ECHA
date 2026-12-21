export type CaptureKind = 'camera' | 'screen';
export const MAX_CAPTURE_BYTES = 2_000_000;
export const MAX_CAPTURE_EDGE = 1600;

export type CaptureTrack = Pick<MediaStreamTrack, 'stop' | 'addEventListener' | 'removeEventListener'>;
export type CaptureStream = { getTracks(): CaptureTrack[] };
export type CapturePorts<S extends CaptureStream> = {
  acquire(kind: CaptureKind): Promise<S>;
  frame(stream: S): Promise<Blob>;
};

/** Owns the temporary preview URL until explicit acceptance or discard. */
export function createCaptureReview(urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL) {
  let current: { blob: Blob; url: string; kind: CaptureKind } | null = null;
  function discard() {
    if (current) urls.revokeObjectURL(current.url);
    current = null;
  }
  return {
    stage(blob: Blob, kind: CaptureKind) {
      if (blob.type !== 'image/png' || !blob.size || blob.size > MAX_CAPTURE_BYTES) throw new Error('CAPTURE_TOO_LARGE');
      const url = urls.createObjectURL(blob);
      discard(); current = { blob, url, kind };
      return url;
    },
    get: () => current,
    discard
  };
}

/** Release capture on page exit or backgrounding, including pending permissions. */
export function watchCapturePageVisibility(
  page: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>,
  window: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  onHidden: () => void
): () => void {
  const visibilityChanged = () => { if (page.visibilityState !== 'visible') onHidden(); };
  window.addEventListener('pagehide', onHidden);
  page.addEventListener('visibilitychange', visibilityChanged);
  return () => {
    window.removeEventListener('pagehide', onHidden);
    page.removeEventListener('visibilitychange', visibilityChanged);
  };
}

/** Owns at most one stream. A late permission result is stopped after cancellation. */
export function createCaptureSession<S extends CaptureStream>(ports: CapturePorts<S>, onEnded: () => void) {
  let generation = 0;
  let stream: S | null = null;
  let tracks: CaptureTrack[] = [];
  let capturing = false;
  const ended = () => { stop(); onEnded(); };
  function stop() {
    generation++;
    const previous = tracks;
    tracks = []; stream = null; capturing = false;
    for (const track of previous) {
      track.removeEventListener('ended', ended);
      try { track.stop(); } catch { /* Release the remaining tracks. */ }
    }
  }
  return {
    stop,
    async start(kind: CaptureKind): Promise<S | null> {
      stop();
      const current = generation;
      const acquired = await ports.acquire(kind);
      if (generation !== current) {
        for (const track of acquired.getTracks()) try { track.stop(); } catch { /* Release the remaining tracks. */ }
        return null;
      }
      stream = acquired; tracks = acquired.getTracks();
      for (const track of tracks) track.addEventListener('ended', ended, { once: true });
      if (!tracks.length) { stop(); throw new Error('CAPTURE_UNAVAILABLE'); }
      return acquired;
    },
    async capture(): Promise<Blob | null> {
      if (!stream || capturing) return null;
      capturing = true;
      const current = generation;
      try {
        const blob = await ports.frame(stream);
        if (current !== generation) return null;
        if (blob.type !== 'image/png' || !blob.size || blob.size > MAX_CAPTURE_BYTES) throw new Error('CAPTURE_TOO_LARGE');
        stop();
        return blob;
      } catch (error) {
        if (current === generation) stop();
        throw error;
      } finally { if (current === generation) capturing = false; }
    }
  };
}

/** Preserve aspect ratio and cap both dimensions before allocating a canvas. */
export function captureDimensions(width: number, height: number): { width: number; height: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null;
  const scale = Math.min(1, MAX_CAPTURE_EDGE / width, MAX_CAPTURE_EDGE / height);
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}
