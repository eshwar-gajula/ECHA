import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, stat, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';

test('compiled Windows capability creates one bounded skill without overwriting or traversing', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-native-skill-'));
  const addon = loadNativeWorkspaceAddon()!;
  await mkdir(join(root, '.echa', 'skills', 'example'), { recursive: true });
  const identity = await stat(root, { bigint: true });
  const workspace = addon.openWorkspaceRoot(root, String(identity.dev), String(identity.ino));
  const content = Buffer.from('---\nname: example\ndescription: Example\nversion: 1.0.0\n---\nInstructions\n');
  try {
    assert.equal(typeof workspace.createSkillFile, 'function');
    const hash = await workspace.createSkillFile!('example', content);
    assert.equal(hash, createHash('sha256').update(content).digest('hex'));
    const file = join(root, '.echa', 'skills', 'example', 'SKILL.md');
    assert.deepEqual(await readFile(file), content);
    await assert.rejects(workspace.createSkillFile!('example', Buffer.from('overwrite')), /PRECONDITION/);
    await assert.rejects(workspace.createSkillFile!('../outside', content), /INVALID_WORKSPACE_PATH/);
    assert.equal(await workspace.createSkillFile!('missing', content), hash);
    assert.deepEqual(await readFile(join(root, '.echa', 'skills', 'missing', 'SKILL.md')), content);
    await assert.rejects(async () => workspace.createSkillFile!('example', Buffer.alloc(65_537, 120)), /LIMIT/);
    const token = new addon.CancellationToken(); token.cancel();
    await assert.rejects(workspace.createSkillFile!('example', content, token), /CANCELLED/);
    await link(file, join(root, 'linked.md'));
    await assert.rejects(workspace.createSkillFile!('example', Buffer.from('overwrite')));
    assert.deepEqual(await readFile(file), content);
  } finally { workspace.close?.(); await rm(root, { recursive: true, force: true }); }
});
