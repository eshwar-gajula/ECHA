export const MAX_VIDEO_FRAME_SOURCE_BYTES = 32 * 1024 * 1024;
export const MAX_VIDEO_FRAME_PREVIEW_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_FRAME_DRAFT_BYTES = 2_000_000;

export function parseVideoFrameSeconds(value: string): number | null {
  if (!/^(?:0|[1-9][0-9]{0,3})(?:\.[0-9]{1,3})?$/u.test(value)) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= 3600 ? seconds : null;
}

/** Browser duration can be unknown or infinite until metadata is available. */
export function videoFrameDuration(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function isTimestampWithinVideo(seconds: number | null, duration: number | null): boolean {
  return seconds !== null && (duration === null || seconds < duration);
}

/** Round a browser seek position to the millisecond precision accepted by the service. */
export function videoPositionTimestamp(position: number, duration: number | null): string | null {
  if (!Number.isFinite(position) || position < 0 || position > 3600) return null;
  const seconds = Math.round(position * 1000) / 1000;
  return isTimestampWithinVideo(seconds, duration) ? String(seconds) : null;
}

export function canAddVideoFrame(blob: Blob): boolean {
  return blob.type === 'image/png' && blob.size > 0 && blob.size <= MAX_VIDEO_FRAME_DRAFT_BYTES;
}

/** Check the ISO media envelope before offering upload. Parsing remains local to the server. */
export async function isVideoFrameSource(file: Blob): Promise<boolean> {
  if (file.size < 16 || file.size > MAX_VIDEO_FRAME_SOURCE_BYTES || (file.type && file.type !== 'video/mp4')) return false;
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (start: number) => String.fromCharCode(...bytes.slice(start, start + 4));
  const size = view.getUint32(0);
  return ascii(4) === 'ftyp' && size >= 16 && size <= Math.min(file.size, 4096) &&
    /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)$/u.test(ascii(8));
}

export async function isVideoFramePreview(blob: Blob): Promise<boolean> {
  if (blob.type !== 'image/png' || blob.size < 24 || blob.size > MAX_VIDEO_FRAME_PREVIEW_BYTES) return false;
  const bytes = new Uint8Array(await blob.slice(0, 24).arrayBuffer());
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte) ||
      String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16), height = view.getUint32(20);
  return width > 0 && height > 0 && width <= 768 && height <= 768;
}
