import { isAbsolute, relative, sep } from 'node:path';

/** Retain only locations inside the reviewed phase selection. Test messages and
 * exception text can contain credentials, paths or fixture data. */
export function phaseFailureLocation(event, root, selected) {
  if (event?.type !== 'test:fail' || !event.data || event.data.skip || event.data.todo) return null;
  const { file, line, column } = event.data;
  let name = null;
  if (typeof file === 'string' && isAbsolute(file)) {
    const path = relative(root, file).split(sep).join('/');
    const match = /^test\/([a-z0-9-]+)\.test\.ts$/u.exec(path);
    if (match && selected.includes(match[1])) name = match[1];
  }
  const position = value => Number.isSafeInteger(value) && value > 0 ? value : null;
  return { file: name, line: name ? position(line) : null, column: name ? position(column) : null };
}
