import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { auditReleaseWebEntry, checkWebEntryReferences } from '../scripts/release-web-entry-audit.mjs';

const html = '<script src="/theme-init.js"></script><script type="module" crossorigin src="/assets/main.js"></script>' +
  '<link rel="stylesheet" href="/assets/main.css">';
const inventory = new Set(['web/dist/theme-init.js', 'web/dist/assets/main.js', 'web/dist/assets/main.css']);

test('web entry audit reads only the inventoried bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-entry-audit-'));
  try {
    await mkdir(join(root, 'web/dist'), { recursive: true });
    await writeFile(join(root, 'web/dist/index.html'), html);
    const sha256 = createHash('sha256').update(html).digest('hex');
    assert.deepEqual(await auditReleaseWebEntry(root, inventory, sha256), [...inventory]);
    await assert.rejects(auditReleaseWebEntry(root, inventory, '0'.repeat(64)), /RELEASE_WEB_ENTRY_INVALID/u);
    await assert.rejects(auditReleaseWebEntry(root, inventory, ''), /RELEASE_WEB_ENTRY_INVALID/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('generated web entry checks scripts and styles against the package inventory', () => {
  assert.deepEqual(checkWebEntryReferences(html, inventory), [...inventory]);
  for (const missing of inventory) {
    const partial = new Set(inventory); partial.delete(missing);
    assert.throws(() => checkWebEntryReferences(html, partial), /RELEASE_WEB_ENTRY_ASSET_MISSING/u);
  }
});

test('generated web entry rejects missing, remote, traversing and ambiguous references', () => {
  for (const candidate of [html.replace('/assets/main.js', '//example.invalid/main.js'),
    html.replace('/assets/main.js', 'https://example.invalid/main.js'),
    html.replace('/assets/main.js', '/../main.js'), html.replace('src="/theme-init.js"', ''),
    html.replace('type="module"', 'type="module" type="module"'),
    html.replace('rel="stylesheet"', 'rel="preload"'), html.replace('type="module"', 'type="text/plain"'),
    '<!--' + html + '-->', 'x'.repeat(1024 * 1024 + 1)]) {
    assert.throws(() => checkWebEntryReferences(candidate, inventory), /RELEASE_WEB_ENTRY_INVALID/u);
  }
  assert.deepEqual(checkWebEntryReferences(html.replace('<script src="/theme-init.js">', '<script src=\'/theme-init.js\'>'), inventory), [...inventory]);
});
