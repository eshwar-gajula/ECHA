import { initialLocalImageDraft, validateLocalImageDraft, type LocalImageGenerationDraft, type LocalImageGenerationInput } from './local-image-generation-validation';

export const MAX_LOCAL_EDIT_SOURCE_BYTES = 8 * 1024 * 1024;
export type LocalImageEditInput = LocalImageGenerationInput & { denoising: number };
export type LocalImageEditDraft = LocalImageGenerationDraft & { denoising: string };
export const initialLocalImageEditDraft: LocalImageEditDraft = { ...initialLocalImageDraft, denoising: '0.5' };

export function validateLocalImageEditDraft(draft: LocalImageEditDraft): {
  input: LocalImageEditInput | null;
  errors: Partial<Record<keyof LocalImageEditDraft, string>>;
} {
  const base = validateLocalImageDraft(draft);
  const errors: Partial<Record<keyof LocalImageEditDraft, string>> = { ...base.errors };
  const denoising = /^(?:\d+(?:\.\d*)?|\.\d+)$/u.test(draft.denoising) ? Number(draft.denoising) : NaN;
  if (!Number.isFinite(denoising) || denoising < 0 || denoising > 1) errors.denoising = 'Enter a number from 0 to 1.';
  return { errors, input: base.input && !Object.keys(errors).length ? { ...base.input, denoising } : null };
}

const MAX_SOURCE_EDGE = 4096;
const MAX_SOURCE_PIXELS = 12_000_000;
const MAX_JPEG_HEADER_BYTES = 1024 * 1024;
const MAX_HEADER_SEGMENTS = 8192;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});

function pngCrc(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let index = start; index < end; index++) crc = CRC_TABLE[(crc ^ bytes[index]!) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function validDimensions(width: number, height: number): boolean {
  return width > 0 && height > 0 && width <= MAX_SOURCE_EDGE && height <= MAX_SOURCE_EDGE &&
    width * height <= MAX_SOURCE_PIXELS;
}

/** Inspect bounded headers before creating an object URL. The server also decodes the pixels. */
export async function validateLocalImageEditSource(file: Blob): Promise<boolean> {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size < 12 || file.size > MAX_LOCAL_EDIT_SOURCE_BYTES) return false;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const png = [137, 80, 78, 71, 13, 10, 26, 10];
    if (file.type === 'image/png') {
      if (bytes.length < 33 || !png.every((byte, index) => bytes[index] === byte) ||
          view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
          bytes[26] !== 0 || bytes[27] !== 0 || (bytes[28] !== 0 && bytes[28] !== 1) ||
          !validDimensions(view.getUint32(16), view.getUint32(20))) return false;
      const depths: Record<number, readonly number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
      if (!depths[bytes[25]!]?.includes(bytes[24]!)) return false;
      let offset = 8, chunks = 0, hasPixels = false;
      while (offset + 12 <= bytes.length && ++chunks <= MAX_HEADER_SEGMENTS) {
        const length = view.getUint32(offset), type = view.getUint32(offset + 4);
        if (length > bytes.length - offset - 12 || [0x6163544c, 0x6663544c, 0x66644154].includes(type) || // acTL, fcTL, fdAT
            (type === 0x49484452 && offset !== 8)) return false;
        if (pngCrc(bytes, offset + 4, offset + 8 + length) !== view.getUint32(offset + 8 + length)) return false;
        if (type === 0x49444154 && length > 0) hasPixels = true; // IDAT
        offset += length + 12;
        if (type === 0x49454e44) return length === 0 && offset === bytes.length && hasPixels; // IEND
      }
      return false;
    }
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff ||
        bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return false;
    let offset = 2, segments = 0, foundDimensions = false;
    const limit = Math.min(bytes.length, MAX_JPEG_HEADER_BYTES);
    while (offset + 4 <= limit && ++segments <= MAX_HEADER_SEGMENTS) {
      if (bytes[offset++] !== 0xff) return false;
      while (offset < limit && bytes[offset] === 0xff) offset++;
      if (offset >= limit) return false;
      const marker = bytes[offset++];
      if (marker === 0xda) { // Start of scan, followed by a bounded scan header and image data.
        if (!foundDimensions || offset + 2 > bytes.length - 2) return false;
        const length = view.getUint16(offset);
        return length >= 6 && offset + length < bytes.length - 2;
      }
      if (marker === undefined || marker === 0 || marker === 0xd8 || marker === 0xd9) return false;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > limit) return false;
      const length = view.getUint16(offset);
      if (length < 2 || length > limit - offset) return false;
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (foundDimensions || length < 11 || bytes[offset + 2] !== 8 ||
            ![1, 3, 4].includes(bytes[offset + 7]!) || length !== 8 + 3 * bytes[offset + 7]! ||
            !validDimensions(view.getUint16(offset + 5), view.getUint16(offset + 3))) return false;
        foundDimensions = true;
      } else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return false;
      offset += length;
    }
    return false;
  } catch { return false; }
}
