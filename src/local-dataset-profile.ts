import { setImmediate as yieldToLoop } from 'node:timers/promises';
import { csvRows, DocumentIntelligenceError } from './documents.js';

export type DatasetColumnProfile = {
  index: number; name: string; type: 'empty' | 'number' | 'boolean' | 'date' | 'text' | 'mixed';
  present: number; missing: number; formulaLike: number;
  numeric?: { count: number; min: number; max: number; mean: number };
};
export type LocalDatasetProfile = {
  format: 'csv' | 'tsv'; rows: number; columns: DatasetColumnProfile[];
};

const MAX_BYTES = 2 * 1024 * 1024, MAX_ROWS = 20_001, MAX_COLUMNS = 100, MAX_CELLS = 200_000;
const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;

function cellType(value: string): 'number' | 'boolean' | 'date' | 'text' {
  if (numberPattern.test(value) && Number.isFinite(Number(value)) && Math.abs(Number(value)) <= 1e100) return 'number';
  if (/^(?:true|false)$/iu.test(value)) return 'boolean';
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    const parsed = new Date(value + 'T00:00:00Z');
    if (Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value) return 'date';
  }
  return 'text';
}

/** Profile a header-first UTF-8 CSV/TSV upload. Cell content is never evaluated or returned. */
export async function profileLocalDataset(bytes: Uint8Array, format: 'csv' | 'tsv', signal: AbortSignal): Promise<LocalDatasetProfile> {
  signal.throwIfAborted();
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_BYTES ||
      (format !== 'csv' && format !== 'tsv')) throw new Error('DATASET_INPUT_INVALID');
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('DATASET_INPUT_INVALID'); }
  if (text.includes('\0')) throw new Error('DATASET_INPUT_INVALID');
  // The shared parser handles quoted delimiters, newlines, doubled quotes and CRLF.
  await yieldToLoop(undefined, { signal });
  let rows: string[][];
  try { rows = csvRows(text, format === 'csv' ? ',' : '\t', { maxRows: MAX_ROWS, maxColumns: MAX_COLUMNS, maxStructuredNodes: MAX_CELLS }, signal); }
  catch (error) {
    signal.throwIfAborted();
    if (error instanceof DocumentIntelligenceError && error.code === 'DOCUMENT_LIMIT_EXCEEDED') throw new Error('DATASET_LIMIT_EXCEEDED');
    throw new Error('DATASET_INPUT_INVALID');
  }
  signal.throwIfAborted();
  const header = rows[0];
  if (!header?.length || header.some(name => !name.trim() || name.length > 120 || /[\x00-\x1f\x7f-\x9f]/u.test(name)))
    throw new Error('DATASET_INPUT_INVALID');
  const columns: DatasetColumnProfile[] = header.map((name, index) => ({
    index, name: name.trim(), type: 'empty', present: 0, missing: 0, formulaLike: 0
  }));
  const types = columns.map(() => new Set<ReturnType<typeof cellType>>());
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex++) {
    if ((rowIndex & 511) === 0) await yieldToLoop(undefined, { signal });
    signal.throwIfAborted();
    const row = rows[rowIndex]!;
    if (row.length !== columns.length) throw new Error('DATASET_ROW_WIDTH_MISMATCH');
    for (let index = 0; index < columns.length; index++) {
      const column = columns[index]!, value = row[index]!.trim();
      if (!value) { column.missing++; continue; }
      column.present++;
      // Spreadsheet formula prefixes remain inert strings, including leading whitespace.
      if (/^[=+@-]/u.test(value) && !numberPattern.test(value)) column.formulaLike++;
      const type = cellType(value);
      types[index]!.add(type);
      if (type === 'number') {
        const number = Number(value);
        const stats = column.numeric ??= { count: 0, min: number, max: number, mean: 0 };
        stats.count++; stats.min = Math.min(stats.min, number); stats.max = Math.max(stats.max, number);
        stats.mean += (number - stats.mean) / stats.count;
      }
      column.type = types[index]!.size > 1 ? 'mixed' : type;
    }
  }
  signal.throwIfAborted();
  return { format, rows: rows.length - 1, columns };
}
