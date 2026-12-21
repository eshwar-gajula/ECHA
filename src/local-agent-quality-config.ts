import { isAbsolute } from 'node:path';
import { readEvaluationReportFile } from './evaluation-report-file.js';

/** Read only explicitly configured operator-owned evaluation reports. The caller
 * still validates their contents and binds them to the live model manifest. */
export async function loadLocalAgentQualityReports(config: string | undefined): Promise<unknown[]> {
  if (!config) return [];
  let paths: unknown;
  try { paths = JSON.parse(config); } catch { throw new Error('INVALID_QUALITY_REPORT_CONFIG'); }
  if (!Array.isArray(paths) || paths.length > 8 || paths.some(path => typeof path !== 'string' ||
      !isAbsolute(path) || /^(?:\\\\|\/\/)/u.test(path) || path.length > 1024 || path.includes('\0')) || new Set(paths).size !== paths.length) {
    throw new Error('INVALID_QUALITY_REPORT_CONFIG');
  }
  const reports: unknown[] = [];
  try {
    for (const path of paths as string[]) {
      reports.push(await readEvaluationReportFile(path));
    }
  } catch { throw new Error('INVALID_QUALITY_REPORT_CONFIG'); }
  return reports;
}
