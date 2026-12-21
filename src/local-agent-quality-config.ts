import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

const maxReportBytes = 2_000_000;

/** Read only explicitly configured operator-owned evaluation reports. The caller
 * still validates their contents and binds them to the live model manifest. */
export async function loadLocalAgentQualityReports(config: string | undefined): Promise<unknown[]> {
  if (!config) return [];
  let paths: unknown;
  try { paths = JSON.parse(config); } catch { throw new Error('INVALID_QUALITY_REPORT_CONFIG'); }
  if (!Array.isArray(paths) || paths.length > 8 || paths.some(path => typeof path !== 'string' ||
      !isAbsolute(path) || path.length > 1024 || path.includes('\0')) || new Set(paths).size !== paths.length) {
    throw new Error('INVALID_QUALITY_REPORT_CONFIG');
  }
  const reports: unknown[] = [];
  try {
    for (const path of paths as string[]) {
      const file = await open(path, 'r');
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > maxReportBytes) throw new Error('INVALID_QUALITY_REPORT_CONFIG');
        // Read at most one byte beyond the limit even if the file grows after stat.
        const buffer = Buffer.alloc(maxReportBytes + 1);
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        if (offset > maxReportBytes) throw new Error('INVALID_QUALITY_REPORT_CONFIG');
        reports.push(JSON.parse(buffer.subarray(0, offset).toString('utf8')) as unknown);
      } finally { await file.close(); }
    }
  } catch { throw new Error('INVALID_QUALITY_REPORT_CONFIG'); }
  return reports;
}
