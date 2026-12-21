import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { compareBrowserTiming, validateBrowserTiming } from '../web/src/ui/browser-timing-comparison.mjs';
export { compareBrowserTiming, validateBrowserTiming };

const MAX_BYTES = 64 * 1024;

async function readSample(path) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_BYTES) throw new Error('INVALID_BROWSER_TIMING_FILE');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > MAX_BYTES) throw new Error('INVALID_BROWSER_TIMING_FILE');
    return validateBrowserTiming(JSON.parse(buffer.subarray(0, offset).toString('utf8')));
  } finally { await file.close(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2 || args.some(arg => !arg || arg.startsWith('--'))) throw new Error('USAGE');
    const [baseline, candidate] = await Promise.all(args.map(readSample));
    process.stdout.write(JSON.stringify(compareBrowserTiming(baseline, candidate), null, 2) + '\n');
  } catch (error) {
    // Avoid printing file paths, sample contents or system exception details.
    process.stderr.write(error instanceof Error && error.message === 'USAGE'
      ? 'Usage: node scripts/compare-browser-timing.mjs <baseline.json> <candidate.json>\n'
      : 'Could not read valid browser timing samples (format 1, maximum 64 KiB each).\n');
    process.exitCode = 1;
  }
}
