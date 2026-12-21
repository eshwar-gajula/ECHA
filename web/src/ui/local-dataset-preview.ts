import { datasetFileFormat, MAX_DATASET_BYTES, type DatasetFormat } from './local-dataset-profile-validation';

const PREVIEW_ROWS = 5;
const PREVIEW_COLUMNS = 12;
const DISPLAY_CHARACTERS = 120;

export type DatasetPreview = { headers: string[]; rows: string[][]; limitedColumns: boolean; moreRows: boolean };

/** Read a bounded local file and parse only the first rows. The service validates the full file. */
export async function readDatasetPreview(file: File, format: DatasetFormat): Promise<DatasetPreview> {
  if (datasetFileFormat(file) !== format) throw new Error('INVALID_DATASET');
  const bytes = await file.arrayBuffer();
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('INVALID_DATASET'); }
  if (text.includes('\0')) throw new Error('INVALID_DATASET');
  return previewDelimitedDataset(text, format);
}

export function previewDelimitedDataset(text: string, format: DatasetFormat): DatasetPreview {
  if (text.length > MAX_DATASET_BYTES || text.includes('\0') || (format !== 'csv' && format !== 'tsv')) throw new Error('INVALID_DATASET');
  const delimiter = format === 'csv' ? ',' : '\t';
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, closed = false;
  const pushField = () => {
    if (row.length >= 100) throw new Error('INVALID_DATASET');
    row.push(field); field = ''; closed = false;
  };
  const pushRow = () => { pushField(); rows.push(row); row = []; };
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
      continue;
    }
    if (closed && char !== delimiter && char !== '\r' && char !== '\n') throw new Error('INVALID_DATASET');
    if (char === '"') {
      if (field.length) throw new Error('INVALID_DATASET');
      quoted = true;
    } else if (char === delimiter) pushField();
    else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      pushRow();
      if (rows.length === PREVIEW_ROWS + 1) return buildPreview(rows, index < text.length - 1);
    } else field += char;
  }
  if (quoted) throw new Error('INVALID_DATASET');
  if (field.length || row.length || closed) pushRow();
  return buildPreview(rows, false);
}

function buildPreview(rows: string[][], moreRows: boolean): DatasetPreview {
  const header = rows[0];
  if (!header?.length || header.some(name => !name.trim() || name.length > 120 || /[\x00-\x1f\x7f-\x9f]/u.test(name)) ||
      rows.some(row => row.length !== header.length)) throw new Error('INVALID_DATASET');
  const display = (value: string) => {
    const clean = value.replace(/[\x00-\x1f\x7f-\x9f]/gu, ' ');
    return clean.length > DISPLAY_CHARACTERS ? clean.slice(0, DISPLAY_CHARACTERS) + '…' : clean;
  };
  return { headers: header.slice(0, PREVIEW_COLUMNS).map(display),
    rows: rows.slice(1).map(row => row.slice(0, PREVIEW_COLUMNS).map(display)),
    limitedColumns: header.length > PREVIEW_COLUMNS, moreRows };
}
