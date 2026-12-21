import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

const limit = 128 * 1024;

/** Read a bounded regular report without following a replaced link or accepting
 * a file modified while it is being read. The caller validates its schema. */
export async function readEvaluationReportFile(path: string): Promise<unknown> {
  const invalid = () => new Error('INVALID_EVALUATION_REPORT_FILE');
  const observed = await lstat(path);
  if (!observed.isFile() || observed.isSymbolicLink() || !Number.isSafeInteger(observed.size) || observed.size < 0 || observed.size > limit) throw invalid();
  const same = (stat: typeof observed) => stat.isFile() && !stat.isSymbolicLink() && stat.dev === observed.dev &&
    stat.ino === observed.ino && stat.size === observed.size && stat.mtimeMs === observed.mtimeMs && stat.ctimeMs === observed.ctimeMs;
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!same(await file.stat())) throw invalid();
    const bytes = Buffer.alloc(observed.size);
    let position = 0;
    while (position < bytes.length) {
      const { bytesRead } = await file.read(bytes, position, bytes.length - position, position);
      if (!bytesRead) throw invalid();
      position += bytesRead;
    }
    if (!same(await file.stat()) || !same(await lstat(path))) throw invalid();
    try { return JSON.parse(bytes.toString('utf8')) as unknown; } catch { throw invalid(); }
  } finally { await file.close(); }
}
