import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';

/** Check the generated Vite entry's local script and stylesheet dependencies.
 * This covers entry references only, not the entire dynamic import graph. */
export function checkWebEntryReferences(html, inventory) {
  const invalid = () => new Error('RELEASE_WEB_ENTRY_INVALID');
  if (typeof html !== 'string' || Buffer.byteLength(html, 'utf8') > 1024 * 1024) throw invalid();
  const source = html.replace(/<!--[\s\S]*?-->/gu, '');
  const tags = source.match(/<(?:script|link)\b[^<>]*>/giu) ?? [];
  let moduleScripts = 0, stylesheets = 0;
  const references = [];
  for (const tag of tags) {
    const attributes = new Map();
    const pattern = /\s+([a-zA-Z][a-zA-Z0-9:_-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu;
    for (const match of tag.matchAll(pattern)) {
      const name = match[1].toLowerCase();
      if (attributes.has(name)) throw invalid();
      attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '');
    }
    const script = /^<script\b/iu.test(tag);
    const style = !script && attributes.get('rel')?.toLowerCase().split(/\s+/u).includes('stylesheet');
    if (!script && !style) continue;
    const ref = attributes.get(script ? 'src' : 'href');
    if (!ref || !/^\/[A-Za-z0-9_@.()+,= /-]+$/u.test(ref) || ref.startsWith('//') ||
        ref.slice(1).split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/u.test(part))) throw invalid();
    const path = 'web/dist/' + ref.slice(1);
    if (!inventory.has(path)) throw new Error('RELEASE_WEB_ENTRY_ASSET_MISSING');
    references.push(path);
    if (script && attributes.get('type')?.toLowerCase() === 'module') moduleScripts++;
    if (style) stylesheets++;
  }
  if (!moduleScripts || !stylesheets) throw invalid();
  return references;
}

export async function auditReleaseWebEntry(root, inventory, expectedSha256) {
  const path = join(root, 'web/dist/index.html');
  const stat = await lstat(path);
  const invalid = () => new Error('RELEASE_WEB_ENTRY_INVALID');
  if (!stat.isFile() || stat.isSymbolicLink() || !Number.isSafeInteger(stat.size) || stat.size < 0 || stat.size > 1024 * 1024 ||
      !/^[a-f0-9]{64}$/u.test(expectedSha256 ?? '')) throw invalid();
  const same = other => other.isFile() && !other.isSymbolicLink() && other.dev === stat.dev && other.ino === stat.ino &&
    other.size === stat.size && other.mtimeMs === stat.mtimeMs && other.ctimeMs === stat.ctimeMs;
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!same(await file.stat())) throw invalid();
    const bytes = Buffer.alloc(stat.size);
    let position = 0;
    while (position < bytes.length) {
      const { bytesRead } = await file.read(bytes, position, bytes.length - position, position);
      if (!bytesRead) throw invalid();
      position += bytesRead;
    }
    if (!same(await file.stat()) || !same(await lstat(path)) || createHash('sha256').update(bytes).digest('hex') !== expectedSha256) throw invalid();
    return checkWebEntryReferences(bytes.toString('utf8'), inventory);
  } finally { await file.close(); }
}
