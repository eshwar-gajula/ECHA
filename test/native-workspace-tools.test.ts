import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadNativeWorkspaceAddon, type NativeWorkspaceAddon, type NativeWorkspaceRoot } from '../src/native-workspace.js';
import { registerWorkspaceListTool, registerWorkspacePatchTool, registerWorkspaceReadTool, registerWorkspaceSearchTool, ToolRegistry } from '../src/tools.js';
import { Store } from '../src/storage.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';

class TestCancellationToken {
  cancelled = false;
  cancel(): void { this.cancelled = true; }
}

function readyTask(store: Store) {
  const project = store.createProject('Native workspace tools');
  const task = store.createTask(project.id, 'Inspect authorized files');
  store.transitionTask(project.id, task.id, 0, 'running');
  return { project, task };
}

function grant(projectId: string) {
  return { projectId, scopes: ['workspace.read'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
}

function fakeAddon(root: NativeWorkspaceRoot): NativeWorkspaceAddon {
  return { CancellationToken: TestCancellationToken, openWorkspaceRoot: () => root };
}

test('workspace tools use the supplied native root and filter unsafe native results', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-native-tool-'));
  const store = new Store(':memory:');
  try {
    writeFileSync(join(root, 'README.md'), 'disk value');
    let readCount = 0;
    let listCount = 0;
    let searchCount = 0;
    const capability: NativeWorkspaceRoot = {
      async readFile(path) { readCount++; assert.equal(path, 'README.md'); return Buffer.from('native value'); },
      async listDirectory(path = '') {
        listCount++;
        assert.equal(path, '');
        return { entries: [
          { name: 'README.md', kind: 'file', size: 10 },
          { name: '.env', kind: 'file', size: 4 },
          { name: '.data', kind: 'directory', size: 0 },
          { name: '../outside.md', kind: 'file', size: 10 },
          { name: 'unsafe:stream.md', kind: 'file', size: 10 },
        ], truncated: false };
      },
      async searchText() {
        searchCount++;
        return { matches: [
          { path: 'README.md', line: 1, excerpt: 'safe result' },
          { path: '.data/secret.txt', line: 1, excerpt: 'private result' },
          { path: '../outside.txt', line: 1, excerpt: 'outside result' },
          { path: 'image.bin', line: 1, excerpt: 'binary result' },
          { path: 'README.md', line: 2, excerpt: 'api_key=never-return-this' },
        ], filesScanned: 5, bytesScanned: 900, truncated: false };
      },
      async replaceFile(_path, expectedSha256, replacement) {
        assert.equal(expectedSha256, createHash('sha256').update('native value').digest('hex'));
        return { originalSha256: expectedSha256, updatedSha256: createHash('sha256').update(replacement).digest('hex'), rollbackId: 'a'.repeat(64) };
      },
      async rollbackFile() { return { originalSha256: 'a'.repeat(64), updatedSha256: 'b'.repeat(64) }; },
    };
    const { project, task } = readyTask(store);
    const tools = new ToolRegistry(store);
    const addon = fakeAddon(capability);
    registerWorkspaceReadTool(tools, root, undefined, { capability, addon });
    registerWorkspaceListTool(tools, root, undefined, { capability, addon });
    registerWorkspaceSearchTool(tools, root, undefined, { capability, addon });

    const read = await tools.invoke(project.id, task.id, 'workspace.readText', { path: 'README.md' }, 'native-read', grant(project.id), new AbortController().signal) as { text: string };
    assert.equal(read.text, 'native value');
    const listed = await tools.invoke(project.id, task.id, 'workspace.listFiles', {}, 'native-list', grant(project.id), new AbortController().signal) as { files: string[] };
    assert.deepEqual(listed.files, ['README.md']);
    const search = await tools.invoke(project.id, task.id, 'workspace.searchText', { query: 'safe' }, 'native-search', grant(project.id), new AbortController().signal) as { matches: Array<{ path: string; text: string }> };
    assert.deepEqual(search.matches, [{ path: 'README.md', line: 1, text: 'safe result' }]);
    assert.equal(readCount, 1);
    assert.equal(listCount, 1);
    assert.equal(searchCount, 1);
    await assert.rejects(tools.invoke(project.id, task.id, 'workspace.readText', { path: '.env' }, 'private-read', grant(project.id), new AbortController().signal), /INVALID_TOOL_INPUT/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('workspace tool cancellation reaches the native operation token', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-native-cancel-'));
  const store = new Store(':memory:');
  try {
    const { project, task } = readyTask(store);
    let observedToken: TestCancellationToken | undefined;
    let started!: () => void;
    const operationStarted = new Promise<void>(resolve => { started = resolve; });
    const capability: NativeWorkspaceRoot = {
      readFile: async (_path, _maxBytes, cancellation) => {
        observedToken = cancellation as TestCancellationToken;
        started();
        await new Promise(resolve => setTimeout(resolve, 25));
        return Buffer.from('unreachable');
      },
      async listDirectory() { return { entries: [], truncated: false }; },
      async searchText() { return { matches: [], filesScanned: 0, bytesScanned: 0, truncated: false }; },
    };
    const tools = new ToolRegistry(store);
    const addon = fakeAddon(capability);
    registerWorkspaceReadTool(tools, root, undefined, { capability, addon });
    const controller = new AbortController();
    const pending = tools.invoke(project.id, task.id, 'workspace.readText', { path: 'README.md' }, 'native-cancel', grant(project.id), controller.signal);
    await operationStarted;
    controller.abort();
    await assert.rejects(pending, /AbortError/);
    assert.equal(observedToken?.cancelled, true);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('workspace.applyPatch reads and compare-replaces through the scoped native capability', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-native-patch-tool-'));
  const store = new Store(':memory:');
  try {
    writeFileSync(join(root, 'README.md'), 'disk content is not authoritative');
    const { project, task } = readyTask(store);
    const original = Buffer.from('native original text');
    const replacement = Buffer.from('native replacement text');
    const originalSha256 = createHash('sha256').update(original).digest('hex');
    const updatedSha256 = createHash('sha256').update(replacement).digest('hex');
    let readCount = 0;
    let replaceCount = 0;
    let approved: { path: string; originalSha256: string; updatedSha256: string; approvalId: string } | undefined;
    const capability: NativeWorkspaceRoot = {
      async readFile(path) { readCount++; assert.equal(path, 'README.md'); return original; },
      async listDirectory() { return { entries: [], truncated: false }; },
      async searchText() { return { matches: [], filesScanned: 0, bytesScanned: 0, truncated: false }; },
      async replaceFile(path, expectedSha256, content) {
        replaceCount++;
        assert.equal(path, 'README.md');
        assert.equal(expectedSha256, originalSha256);
        assert.deepEqual(content, replacement);
        return { originalSha256, updatedSha256, rollbackId: 'a'.repeat(64) };
      },
      async rollbackFile() { return { originalSha256: updatedSha256, updatedSha256: originalSha256 }; },
    };
    const tools = new ToolRegistry(store);
    const addon = fakeAddon(capability);
    registerWorkspacePatchTool(tools, root, async input => { approved = input; return true; }, undefined, { capability, addon });
    const writeGrant = { ...grant(project.id), scopes: ['workspace.write'] };
    await assert.rejects(
      tools.invoke(project.id, task.id, 'workspace.applyPatch', {
        path: 'README.md', expectedSha256: 'f'.repeat(64), content: replacement.toString('utf8'), approvalId: 'proposal-1',
      }, 'native-patch-stale', writeGrant, new AbortController().signal),
      /PATCH_PRECONDITION_FAILED/,
    );
    assert.equal(replaceCount, 0);
    const result = await tools.invoke(project.id, task.id, 'workspace.applyPatch', {
      path: 'README.md', expectedSha256: originalSha256, content: replacement.toString('utf8'), approvalId: 'proposal-2',
    }, 'native-patch-apply', writeGrant, new AbortController().signal) as {
      path: string; originalSha256: string; updatedSha256: string; rollbackAvailable: boolean; rollbackId: string;
    };
    assert.equal(readCount, 2);
    assert.equal(replaceCount, 1);
    assert.deepEqual(approved, { path: 'README.md', originalSha256, updatedSha256, approvalId: 'proposal-2' });
    assert.deepEqual(result, { path: 'README.md', originalSha256, updatedSha256, rollbackAvailable: true, rollbackId: 'a'.repeat(64) });
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('Harness opens one selected-workspace capability and releases it after the task', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-native-harness-'));
  const store = new Store(':memory:');
  try {
    writeFileSync(join(root, 'README.md'), 'disk marker');
    const identity = statSync(root, { bigint: true });
    const project = store.createProject('Native workspace harness');
    const task = store.createTask(project.id, 'Inspect the selected workspace');
    let opened = 0;
    let closed = 0;
    let readPath = '';
    const capability: NativeWorkspaceRoot = {
      async readFile(path) { readPath = path; return Buffer.from('native marker'); },
      async listDirectory() { return { entries: [], truncated: false }; },
      async searchText() { return { matches: [], filesScanned: 0, bytesScanned: 0, truncated: false }; },
      async replaceFile() { return { originalSha256: '0'.repeat(64), updatedSha256: '1'.repeat(64), rollbackId: '2'.repeat(64) }; },
      async rollbackFile() { return { originalSha256: '1'.repeat(64), updatedSha256: '0'.repeat(64) }; },
      close() { closed++; },
    };
    const addon: NativeWorkspaceAddon = {
      CancellationToken: TestCancellationToken,
      openWorkspaceRoot(path, device, inode) {
        opened++;
        assert.equal(path, realpathSync.native(root));
        assert.equal(device, identity.dev.toString());
        assert.equal(inode, identity.ino.toString());
        return capability;
      },
    };
    const toolCalls = [
      { type: 'function', function: { name: 'workspace_readText', arguments: JSON.stringify({ path: 'README.md' }) } },
      { type: 'function', function: { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The workspace source was inspected.' }) } },
    ];
    let requestCount = 0;
    let secondRequestBody = '';
    const models = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
      (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'native-harness-model', capabilities: ['chat', 'tools'] }] });
        if (requestCount === 1) secondRequestBody = String(init?.body ?? '');
        const call = toolCalls[requestCount++];
        return Response.json({ choices: [{ message: { tool_calls: call ? [call] : [] } }] });
      }) as typeof fetch);
    const harness = new Harness(store, models, root, undefined, undefined, addon);
    const result = await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(result?.id, task.id);
    assert.equal(result?.state, 'verifying');
    assert.equal(opened, 1);
    assert.equal(readPath, 'README.md');
    assert.match(secondRequestBody, /native marker/);
    assert.equal(closed, 1);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

const realWindowsAddon = process.platform === 'win32' ? loadNativeWorkspaceAddon({ env: {} }) : undefined;

test('compiled Windows addon works through the shared workspace tool registry', { skip: !realWindowsAddon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-native-addon-tools-'));
  const store = new Store(':memory:');
  let capability: NativeWorkspaceRoot | undefined;
  try {
    writeFileSync(join(root, 'README.md'), 'public native search marker');
    writeFileSync(join(root, 'bom.md'), Buffer.from([0xef, 0xbb, 0xbf, 0x41]));
    writeFileSync(join(root, 'invalid.md'), Buffer.from([0xc3, 0x28]));
    writeFileSync(join(root, '.env'), 'API_KEY=secret-marker');
    mkdirSync(join(root, '.data'));
    writeFileSync(join(root, '.data', 'private.md'), 'private native search marker');
    const { project, task } = readyTask(store);
    const tools = new ToolRegistry(store);
    const identity = statSync(root, { bigint: true });
    assert.throws(
      () => realWindowsAddon!.openWorkspaceRoot(root, identity.dev.toString(), (identity.ino + 1n).toString()),
      /WORKSPACE_ROOT_CHANGED/,
    );
    capability = realWindowsAddon!.openWorkspaceRoot(root, identity.dev.toString(), identity.ino.toString());
    const access = { capability, addon: realWindowsAddon! };
    registerWorkspaceReadTool(tools, root, undefined, access);
    registerWorkspaceListTool(tools, root, undefined, access);
    registerWorkspaceSearchTool(tools, root, undefined, access);
    const actualGrant = grant(project.id);
    const read = await tools.invoke(project.id, task.id, 'workspace.readText', { path: 'README.md' }, 'native-addon-read', actualGrant, new AbortController().signal) as { text: string };
    assert.equal(read.text, 'public native search marker');
    const bom = await tools.invoke(project.id, task.id, 'workspace.readText', { path: 'bom.md' }, 'native-addon-bom', actualGrant, new AbortController().signal) as { text: string };
    assert.deepEqual(Buffer.from(bom.text, 'utf8'), Buffer.from([0xef, 0xbb, 0xbf, 0x41]));
    await assert.rejects(tools.invoke(project.id, task.id, 'workspace.readText', { path: 'invalid.md' }, 'native-addon-invalid', actualGrant, new AbortController().signal), /FILE_NOT_UTF8/);
    const listed = await tools.invoke(project.id, task.id, 'workspace.listFiles', {}, 'native-addon-list', actualGrant, new AbortController().signal) as { files: string[] };
    assert.ok(listed.files.some(path => path.toLowerCase().endsWith('readme.md')));
    assert.ok(listed.files.every(path => !/\.env|\.data|private/i.test(path)));
    const found = await tools.invoke(project.id, task.id, 'workspace.searchText', { query: 'public native search marker' }, 'native-addon-search', actualGrant, new AbortController().signal) as { matches: Array<{ path: string; text: string }> };
    assert.ok(found.matches.some(match => match.path.toLowerCase().endsWith('readme.md')));
    assert.ok(found.matches.every(match => !/private|secret/i.test(`${match.path} ${match.text}`)));

    const original = Buffer.from('public native search marker');
    const originalSha256 = createHash('sha256').update(original).digest('hex');
    const replacement = 'replaced through native workspace tool';
    const updatedSha256 = createHash('sha256').update(replacement).digest('hex');
    registerWorkspacePatchTool(tools, root, async () => true, undefined, access);
    const writeGrant = { ...actualGrant, scopes: ['workspace.write'] };
    const applied = await tools.invoke(project.id, task.id, 'workspace.applyPatch', {
      path: 'README.md', expectedSha256: originalSha256, content: replacement, approvalId: 'compiled-native-approval',
    }, 'native-addon-patch', writeGrant, new AbortController().signal) as { rollbackId: string; updatedSha256: string };
    assert.equal(applied.updatedSha256, updatedSha256);
    assert.equal((await capability.readFile('README.md', 256)).toString('utf8'), replacement);
    const restored = await capability.rollbackFile(applied.rollbackId, updatedSha256, new realWindowsAddon!.CancellationToken());
    assert.equal(restored.updatedSha256, originalSha256);
    assert.equal((await capability.readFile('README.md', 256)).toString('utf8'), original.toString('utf8'));

    const appliedAgain = await tools.invoke(project.id, task.id, 'workspace.applyPatch', {
      path: 'README.md', expectedSha256: originalSha256, content: replacement, approvalId: 'compiled-native-approval-2',
    }, 'native-addon-patch-2', writeGrant, new AbortController().signal) as { rollbackId: string; updatedSha256: string };
    const interveningChange = Buffer.from('independent later edit');
    writeFileSync(join(root, 'README.md'), interveningChange);
    await assert.rejects(capability.rollbackFile(appliedAgain.rollbackId, appliedAgain.updatedSha256, new realWindowsAddon!.CancellationToken()), /WORKSPACE_PATCH_PRECONDITION_FAILED/);
    assert.deepEqual(await capability.readFile('README.md', 256), interveningChange);
  } finally { capability?.close?.(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
