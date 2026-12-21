import { open } from 'node:fs/promises';
import { compareModelQualityReports } from '../src/model-quality-comparison.js';

async function readReport(path: string): Promise<unknown> {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 128 * 1024) throw new Error('INVALID_REPORT');
    const buffer = Buffer.alloc(128 * 1024 + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > 128 * 1024) throw new Error('INVALID_REPORT');
    return JSON.parse(buffer.subarray(0, size).toString('utf8')) as unknown;
  } finally { await file.close(); }
}

try {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args.some(arg => !arg || arg.startsWith('--'))) throw new Error('USAGE');
  const [baseline, candidate] = await Promise.all(args.map(readReport));
  const comparison = compareModelQualityReports(baseline, candidate);
  process.stdout.write(JSON.stringify(comparison, null, 2) + '\n');
  if (!comparison.passed) process.exitCode = 1;
} catch (error) {
  process.stderr.write(error instanceof Error && error.message === 'USAGE'
    ? 'Usage: pnpm exec tsx scripts/compare-model-quality.ts <baseline.json> <candidate.json>\n'
    : 'Could not compare compatible model quality reports.\n');
  process.exitCode = 2;
}
