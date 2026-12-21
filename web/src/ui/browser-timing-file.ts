import { validateBrowserTiming } from './browser-timing-comparison.mjs';

export const MAX_BROWSER_TIMING_FILE_BYTES = 64 * 1024;

/** Read a user-selected file locally. No file data is sent to the API. */
export async function readBrowserTimingFile(file: Blob) {
  if (file.size === 0 || file.size > MAX_BROWSER_TIMING_FILE_BYTES) throw new Error('INVALID_BROWSER_TIMING_FILE');
  try { return validateBrowserTiming(JSON.parse(await file.text())); }
  catch { throw new Error('INVALID_BROWSER_TIMING_FILE'); }
}
