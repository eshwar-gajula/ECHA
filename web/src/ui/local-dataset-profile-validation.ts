export const MAX_DATASET_BYTES = 2 * 1024 * 1024;
export type DatasetFormat = 'csv' | 'tsv';
export type DatasetColumnType = 'empty' | 'number' | 'boolean' | 'date' | 'text' | 'mixed';
export type LocalDatasetProfile = {
  format: DatasetFormat;
  rows: number;
  columns: {
    index: number;
    name: string;
    type: DatasetColumnType;
    present: number;
    missing: number;
    formulaLike: number;
    numeric?: { count: number; min: number; max: number; mean: number };
  }[];
};

/** The service validates UTF-8 and row structure. This check bounds and identifies the selected file. */
export function datasetFileFormat(file: Pick<File, 'name' | 'size' | 'type'>): DatasetFormat | null {
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_DATASET_BYTES) return null;
  const match = /\.(csv|tsv)$/iu.exec(file.name);
  if (!match) return null;
  const format = match[1]!.toLowerCase() as DatasetFormat;
  const media = file.type.toLowerCase().split(';', 1)[0]!.trim();
  const common = ['', 'application/octet-stream', 'text/plain'];
  const allowed = format === 'csv'
    ? [...common, 'text/csv', 'application/csv', 'application/vnd.ms-excel']
    : [...common, 'text/tab-separated-values', 'text/tsv'];
  return allowed.includes(media) ? format : null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function integer(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1.000000000000001e100;
}

/** Reject malformed responses before rendering server-provided profile data. */
export function isLocalDatasetProfile(value: unknown, format: DatasetFormat): value is LocalDatasetProfile {
  if (!record(value) || value.format !== format || !integer(value.rows, 20_000) ||
      !Array.isArray(value.columns) || value.columns.length < 1 || value.columns.length > 100) return false;
  const rows = value.rows;
  const types: readonly string[] = ['empty', 'number', 'boolean', 'date', 'text', 'mixed'];
  return value.columns.every((column: unknown, index: number) => {
    if (!record(column) || column.index !== index || typeof column.name !== 'string' ||
        !column.name.trim() || column.name.length > 120 || /[\x00-\x1f\x7f-\x9f]/u.test(column.name) ||
        typeof column.type !== 'string' || !types.includes(column.type) ||
        !integer(column.present, rows) || !integer(column.missing, rows) ||
        column.present + column.missing !== rows || !integer(column.formulaLike, column.present) ||
        (column.type === 'empty') !== (column.present === 0)) return false;
    if (column.numeric === undefined) return column.type !== 'number';
    const n = column.numeric;
    return record(n) && (column.type === 'number' || column.type === 'mixed') &&
      integer(n.count, column.present) && n.count > 0 && finite(n.min) && finite(n.max) && finite(n.mean) &&
      n.min <= n.max && (column.type !== 'number' || n.count === column.present);
  });
}
