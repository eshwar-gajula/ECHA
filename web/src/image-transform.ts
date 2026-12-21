export const MAX_LOCAL_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_LOCAL_IMAGE_DIMENSION = 4096;
export const MAX_LOCAL_IMAGE_PIXELS = 12_000_000;

export type LocalImageTransformOptions = {
  format: 'png' | 'jpeg';
  width?: number;
  height?: number;
  quality?: number;
};

export function validateLocalImageFile(file: Pick<File, 'size' | 'type'>): string | null {
  if (!['image/png', 'image/jpeg'].includes(file.type)) return 'Choose a PNG or JPEG image.';
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_LOCAL_IMAGE_BYTES) return 'Choose an image up to 8 MB.';
  return null;
}

export function validateLocalImageOptions(options: LocalImageTransformOptions): string | null {
  if (!['png', 'jpeg'].includes(options.format)) return 'Choose PNG or JPEG output.';
  if ((options.width === undefined) !== (options.height === undefined)) return 'Enter both width and height.';
  if (options.width !== undefined && options.height !== undefined &&
      (!Number.isSafeInteger(options.width) || !Number.isSafeInteger(options.height) ||
       options.width < 1 || options.height < 1 || options.width > MAX_LOCAL_IMAGE_DIMENSION ||
       options.height > MAX_LOCAL_IMAGE_DIMENSION || options.width * options.height > MAX_LOCAL_IMAGE_PIXELS)) {
    return 'Use whole dimensions up to 4096 pixels and 12 million pixels in total.';
  }
  if (options.quality !== undefined && (options.format !== 'jpeg' || !Number.isSafeInteger(options.quality) ||
      options.quality < 1 || options.quality > 100)) return 'JPEG quality must be a whole number from 1 to 100.';
  return null;
}

export function localImageDownloadName(name: string, format: 'png' | 'jpeg'): string {
  const stem = name.replace(/\.[^.]*$/u, '').replace(/[^a-zA-Z0-9._-]+/gu, '_').slice(0, 100).replace(/^\.+/u, '') || 'image';
  return stem + (format === 'jpeg' ? '.jpg' : '.png');
}
