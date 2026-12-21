/** Bound Windows command lines, including quoting and escape overhead. */
export function rootTestBatches(files, { maxCharacters = 16000, maxFiles = 48 } = {}) {
  if (!Array.isArray(files) || !Number.isSafeInteger(maxCharacters) || maxCharacters < 1 ||
      !Number.isSafeInteger(maxFiles) || maxFiles < 1) throw new Error('INVALID_ROOT_TEST_BATCHES');
  const batches = [];
  let current = [], size = 0;
  for (const file of files) {
    if (typeof file !== 'string' || !file || file.includes('\0')) throw new Error('INVALID_ROOT_TEST_BATCHES');
    // A quoted Windows argument may double backslashes and escape quotes.
    const cost = file.length * 2 + 3;
    if (cost > maxCharacters) throw new Error('ROOT_TEST_PATH_TOO_LONG');
    if (current.length && (size + cost > maxCharacters || current.length >= maxFiles)) {
      batches.push(current); current = []; size = 0;
    }
    current.push(file); size += cost;
  }
  if (current.length) batches.push(current);
  return batches;
}
