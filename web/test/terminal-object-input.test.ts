import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api';
import { parseTerminalObjectIds } from '../src/terminal-object-input';

test('object batch entry accepts whitespace and complete hexadecimal IDs only', () => {
  const sha1 = 'a'.repeat(40), sha256 = 'B'.repeat(64);
  assert.deepEqual(parseTerminalObjectIds(`  ${sha1}\n${sha256}\t`), [sha1, sha256]);
  assert.equal(parseTerminalObjectIds(Array(32).fill(sha1).join('\n'))?.length, 32);
  for (const input of ['', '--batch-command', `${sha1}\nflush`, `${sha1};whoami`, 'a'.repeat(41), Array(33).fill(sha1).join('\n'), ' '.repeat(4097)]) {
    assert.equal(parseTerminalObjectIds(input), undefined);
  }
});

test('batch request preserves project scope and sends only object IDs', async () => {
  const original = globalThis.fetch;
  let call: { path: string; options: RequestInit } | undefined;
  globalThis.fetch = async (input, options = {}) => { call = { path: String(input), options }; return Response.json({ accepted: true }); };
  try {
    const ids = ['a'.repeat(40), 'b'.repeat(64)];
    assert.deepEqual(await createApi('fixture').terminalSessionObjects('a/b', 's/1', ids), { accepted: true });
    assert.equal(call?.path, '/v1/projects/a%2Fb/terminal/sessions/s%2F1/input');
    assert.deepEqual(JSON.parse(String(call?.options.body)), { objectIds: ids });
  } finally { globalThis.fetch = original; }
});
