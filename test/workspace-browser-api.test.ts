import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Value } from 'typebox/value';
import { createApi } from '../src/api.js';
import { Harness } from '../src/harness.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { workspaceBrowserDirectoryPage, workspaceBrowserFile, workspaceBrowserSearch } from '../src/workspace-inspection-contracts.js';

const nativeAddon = loadNativeWorkspaceAddon();

test('authenticated Developer file browser is task-bound, filters private data, searches and requires review to write', {
  skip: !nativeAddon
}, async () => {
  const parent = mkdtempSync(join(tmpdir(), 'echa-workspace-browser-'));
  const selectedRoot = join(parent, 'selected workspace');
  mkdirSync(join(selectedRoot, 'src'), { recursive: true });
  mkdirSync(join(selectedRoot, 'node_modules', 'private-package'), { recursive: true });
  mkdirSync(join(selectedRoot, '.data'), { recursive: true });
  writeFileSync(join(parent, 'README.md'), 'outside the selected root');
  writeFileSync(join(selectedRoot, 'README.md'), '# Workspace browser\nSafe content');
  writeFileSync(join(selectedRoot, 'src', 'index.ts'), 'export const greeting = "hello workspace";\n');
  writeFileSync(join(selectedRoot, 'secret.ts'), 'const token = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890";\n');
  writeFileSync(join(selectedRoot, '.env'), 'PRIVATE_SECRET=must not be shown');
  writeFileSync(join(selectedRoot, 'node_modules', 'private-package', 'index.ts'), 'must not be listed');
  writeFileSync(join(selectedRoot, '.data', 'private.md'), 'must not be listed');
  writeFileSync(join(selectedRoot, 'oversized.ts'), 'x'.repeat(65_537));
  writeFileSync(join(selectedRoot, 'binary.ts'), Buffer.from([0x61, 0, 0x62]));
  const previousWorkspaceRoot = process.env.ECHA_WORKSPACE_ROOT;
  const token = randomBytes(32).toString('hex');
  const store = new Store(':memory:');
  const registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, parent, undefined, undefined, nativeAddon!);
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };

  try {
    process.env.ECHA_WORKSPACE_ROOT = parent;
    const project = store.createProject('Workspace browser');
    const otherProject = store.createProject('Isolated workspace');
    const task = store.createTask(project.id, 'Inspect selected workspace files');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(selectedRoot);
    assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const base = '/v1/projects/' + project.id + '/tasks/' + task.id + '/workspace';

    const anonymous = await app.request('/v1/projects/' + project.id + '/tasks/' + task.id + '/workspace/files');
    assert.equal(anonymous.status, 401);
    const foreignProject = await app.request('/v1/projects/' + otherProject.id + '/tasks/' + task.id + '/workspace/files', { headers });
    assert.equal(foreignProject.status, 404);
    assert.equal((await app.request(base + '/environments')).status, 401);
    const environments = await app.request(base + '/environments', { headers });
    assert.equal(environments.status, 200);
    const environmentList = (await environments.json() as { environments: Array<{ id: string; available: boolean }> }).environments;
    assert.equal(environmentList.find(item => item.id === 'restricted-filesystem')?.available, true);
    assert.equal(environmentList.find(item => item.id === 'virtual-machine')?.available, false);
    assert.equal((await app.request(base + '/test?environment=remote-worker', { method: 'POST', headers })).status, 400);

    const directory = await app.request(base + '/files', { headers });
    assert.equal(directory.status, 200);
    const listing = await directory.json() as { path: string; entries: Array<{ name: string; path: string; kind: string }>; truncated: boolean };
    assert.ok(Value.Check(workspaceBrowserDirectoryPage, listing), 'Directory response matches its published contract.');
    assert.equal(listing.path, '');
    assert.ok(listing.entries.some(entry => entry.path === 'src' && entry.kind === 'directory'));
    assert.ok(listing.entries.some(entry => entry.path === 'README.md' && entry.kind === 'file'));
    assert.equal(listing.entries.some(entry => /\.env|node_modules|\.data/u.test(entry.path)), false);
    assert.equal(JSON.stringify(listing).includes(selectedRoot), false, 'absolute workspace roots must not leave the API');

    const nested = await app.request(base + '/files?path=' + encodeURIComponent('src'), { headers });
    assert.equal(nested.status, 200);
    const nestedListing = await nested.json() as { entries: Array<{ path: string }> };
    assert.ok(Value.Check(workspaceBrowserDirectoryPage, nestedListing), 'Nested directory response matches its contract.');
    assert.deepEqual(nestedListing.entries.map(entry => entry.path), ['src/index.ts']);
    const traversal = await app.request(base + '/files?path=' + encodeURIComponent('../'), { headers });
    assert.equal(traversal.status, 400);
    const duplicatePath = await app.request(base + '/files?path=src&path=README.md', { headers });
    assert.equal(duplicatePath.status, 400);

    const read = await app.request(base + '/file?path=' + encodeURIComponent('src/index.ts'), { headers });
    assert.equal(read.status, 200);
    const preview = await read.json() as { path: string; text: string; sha256: string; bytes: number };
    assert.ok(Value.Check(workspaceBrowserFile, preview), 'File response matches its published contract.');
    assert.equal(preview.path, 'src/index.ts');
    assert.match(preview.text, /hello workspace/u);
    assert.match(preview.sha256, /^[a-f0-9]{64}$/u);
    assert.equal(preview.bytes, Buffer.byteLength(preview.text));
    assert.equal(JSON.stringify(preview).includes(selectedRoot), false);

    const privateFile = await app.request(base + '/file?path=' + encodeURIComponent('.env'), { headers });
    assert.equal(privateFile.status, 403);
    const secretFile = await app.request(base + '/file?path=' + encodeURIComponent('secret.ts'), { headers });
    assert.equal(secretFile.status, 403);
    const binaryFile = await app.request(base + '/file?path=' + encodeURIComponent('binary.ts'), { headers });
    assert.equal(binaryFile.status, 415);
    const oversizedFile = await app.request(base + '/file?path=' + encodeURIComponent('oversized.ts'), { headers });
    assert.equal(oversizedFile.status, 413);

    const search = await app.request(base + '/search?q=' + encodeURIComponent('hello workspace'), { headers });
    assert.equal(search.status, 200);
    const searchResult = await search.json() as { matches: Array<{ path: string; line: number; excerpt: string }>; filesScanned: number; truncated: boolean };
    assert.ok(Value.Check(workspaceBrowserSearch, searchResult), 'Search response matches its published contract.');
    assert.ok(searchResult.matches.some(match => match.path === 'src/index.ts' && match.line === 1));
    assert.equal(searchResult.matches.some(match => match.path.includes('secret.ts')), false);
    assert.equal(JSON.stringify(searchResult).includes(selectedRoot), false);
    const duplicateSearch = await app.request(base + '/search?q=a&q=b', { headers });
    assert.equal(duplicateSearch.status, 400);

    const stale = await app.request(base + '/patch-proposals', { method: 'POST', headers,
      body: JSON.stringify({ path: preview.path, originalSha256: '0'.repeat(64), content: 'stale change' }) });
    assert.equal(stale.status, 409);
    const proposalResponse = await app.request(base + '/patch-proposals', { method: 'POST', headers,
      body: JSON.stringify({ path: preview.path, originalSha256: preview.sha256, content: 'export const greeting = "reviewed change";\n' }) });
    assert.equal(proposalResponse.status, 201);
    const proposal = await proposalResponse.json() as { id: string; originalSha256: string; updatedSha256: string };
    assert.match(proposal.id, /^[0-9a-f-]{36}$/u);
    assert.ok(store.events(project.id, 0).some(event => event.type === 'patch.proposed'));
    assert.equal(readFileSync(join(selectedRoot, 'src', 'index.ts'), 'utf8'), preview.text,
      'proposing an edit must not write workspace files');

    const approved = await app.request('/v1/projects/' + project.id + '/patch-proposals/' + proposal.id + '/approve', { method: 'POST', headers });
    assert.equal(approved.status, 201);
    const applied = await app.request('/v1/projects/' + project.id + '/patch-proposals/' + proposal.id + '/apply', { method: 'POST', headers });
    assert.equal(applied.status, 200);
    assert.match(readFileSync(join(selectedRoot, 'src', 'index.ts'), 'utf8'), /reviewed change/u);
    const checkpointUrl = base + '/checkpoints';
    assert.equal((await app.request(checkpointUrl)).status, 401);
    assert.equal((await app.request(checkpointUrl.replace(project.id, otherProject.id), { headers })).status, 404);
    const checkpoints = await (await app.request(checkpointUrl, { headers })).json() as { checkpoints: Array<{ id: string; path: string }> };
    assert.deepEqual(checkpoints.checkpoints.map(item => [item.id, item.path]), [[proposal.id, 'src/index.ts']]);
    const restoreUrl = checkpointUrl + '/' + proposal.id + '/restore';
    writeFileSync(join(selectedRoot, 'src', 'index.ts'), 'export const changedAgain = true;');
    assert.equal((await app.request(restoreUrl, { method: 'POST', headers })).status, 409);
    writeFileSync(join(selectedRoot, 'src', 'index.ts'), 'export const greeting = "reviewed change";\n');
    const restoration = await app.request(restoreUrl, { method: 'POST', headers });
    assert.equal(restoration.status, 201);
    const restoreProposal = await restoration.json() as { id: string };
    assert.match(readFileSync(join(selectedRoot, 'src', 'index.ts'), 'utf8'), /reviewed change/u, 'restoration requires review');
    const restoreBase = '/v1/projects/' + project.id + '/patch-proposals/' + restoreProposal.id;
    assert.equal((await app.request(restoreBase + '/apply', { method: 'POST', headers })).status, 409);
    assert.equal((await app.request(restoreBase + '/approve', { method: 'POST', headers })).status, 201);
    assert.equal((await app.request(restoreBase + '/apply', { method: 'POST', headers })).status, 200);
    assert.equal(readFileSync(join(selectedRoot, 'src', 'index.ts'), 'utf8'), preview.text);
    const create = (path: string, content = 'export const created = true;\n') => app.request(base + '/patch-proposals', {
      method: 'POST', headers, body: JSON.stringify({ path, create: true, content })
    });
    const existing = await create('src/index.ts');
    assert.equal(existing.status, 409, await existing.text());
    assert.equal((await create('../outside.ts')).status, 400);
    assert.equal((await create('src/.env')).status, 403);
    const creation = await create('src/new.ts');
    assert.equal(creation.status, 201);
    const createdId = (await creation.json() as { id: string }).id;
    const createdUrl = `/v1/projects/${project.id}/patch-proposals/${createdId}`;
    const createdReview = await (await app.request(createdUrl, { headers })).json() as { operation: string };
    assert.equal(createdReview.operation, 'create');
    assert.equal((await app.request(createdUrl + '/apply', { method: 'POST', headers })).status, 409);
    assert.equal((await app.request(createdUrl + '/approve', { method: 'POST', headers })).status, 201);
    assert.equal((await app.request(createdUrl + '/apply', { method: 'POST', headers })).status, 200);
    const newPath = join(selectedRoot, 'src', 'new.ts');
    assert.equal(readFileSync(newPath, 'utf8'), 'export const created = true;\n');
    writeFileSync(newPath, 'user edit');
    assert.equal((await app.request(createdUrl + '/rollback', { method: 'POST', headers })).status, 409);
    assert.equal(readFileSync(newPath, 'utf8'), 'user edit');
    writeFileSync(newPath, 'export const created = true;\n');
    // Equal bytes in a different file must never authorize deletion of the replacement.
    const originalPath = join(selectedRoot, 'src', 'original-created.ts');
    renameSync(newPath, originalPath);
    writeFileSync(newPath, 'export const created = true;\n');
    assert.equal((await app.request(createdUrl + '/rollback', { method: 'POST', headers })).status, 409);
    assert.equal(readFileSync(newPath, 'utf8'), 'export const created = true;\n');
    rmSync(newPath); renameSync(originalPath, newPath);
    assert.equal((await app.request(createdUrl + '/rollback', { method: 'POST', headers })).status, 200);
    assert.throws(() => readFileSync(newPath), { code: 'ENOENT' });
    const html = '<!doctype html><html><body><button onclick="this.textContent=\'Clicked\'">Preview</button></body></html>';
    writeFileSync(join(selectedRoot, 'index.html'), html);
    const previewUrl = base + '/preview?path=index.html';
    assert.equal((await app.request(previewUrl, { method: 'POST' })).status, 401);
    assert.equal((await app.request(previewUrl.replace(project.id, otherProject.id), { method: 'POST', headers })).status, 404);
    assert.equal((await app.request(base + '/preview?path=src%2Findex.ts', { method: 'POST', headers })).status, 415);
    assert.equal((await app.request(base + '/preview?path=..%2Findex.html', { method: 'POST', headers })).status, 400);
    const launched = await app.request(previewUrl, { method: 'POST', headers });
    assert.equal(launched.status, 201);
    const link = await launched.json() as { url: string };
    const document = await app.request(link.url);
    assert.equal(await document.text(), html, 'full HTML documents retain their original structure');
    assert.match(document.headers.get('content-security-policy') ?? '', /connect-src 'none'/u);
    assert.equal((await app.request(link.url)).status, 404, 'preview links are single-use');
    assert.equal(readFileSync(join(parent, 'README.md'), 'utf8'), 'outside the selected root');
  } finally {
    app.dispose();
    store.close();
    if (previousWorkspaceRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousWorkspaceRoot;
    rmSync(parent, { recursive: true, force: true });
  }
});

test('task Git comparison reads only a safe committed blob and the current bound file', { skip: !nativeAddon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-git-diff-'));
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  const token = randomBytes(32).toString('hex');
  const store = new Store(':memory:');
  const registry = new ModelRegistry([]);
  const harness = new Harness(store, registry, root, undefined, undefined, nativeAddon!);
  const app = createApi(store, token, registry, undefined, harness);
  const headers = { authorization: 'Bearer ' + token };
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=' + join(root, 'no-hooks'),
      '-c', 'user.name=ECHA Test', '-c', 'user.email=echa-test@example.invalid', ...args], { cwd: root, stdio: 'ignore' });
    git('init');
    writeFileSync(join(root, 'index.ts'), 'export const value = 1;\n');
    writeFileSync(join(root, 'hidden.ts'), 'const password = "synthetic-private-value";\n');
    git('add', '--', 'index.ts', 'hidden.ts'); git('commit', '-m', 'Fixture');
    writeFileSync(join(root, 'index.ts'), 'export const value = 2;\n');
    writeFileSync(join(root, 'new.ts'), 'export const fresh = true;\n');
    writeFileSync(join(root, 'hidden.ts'), 'export const safe = true;\n');
    const project = store.createProject('Git diff');
    const other = store.createProject('Other');
    const task = store.createTask(project.id, 'Review file changes');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity); store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const base = `/v1/projects/${project.id}/tasks/${task.id}/workspace/git-diff`;
    assert.equal((await app.request(base + '?path=index.ts')).status, 401);
    assert.equal((await app.request(`/v1/projects/${other.id}/tasks/${task.id}/workspace/git-diff?path=index.ts`, { headers })).status, 404);
    assert.equal((await app.request(base + '?path=..%2Findex.ts', { headers })).status, 400);
    assert.equal((await app.request(base + '?path=index.ts&path=new.ts', { headers })).status, 400);
    const response = await app.request(base + '?path=index.ts', { headers });
    assert.equal(response.status, 200);
    const diff = await response.json() as { original: string; modified: string; tracked: boolean; originalSha256: string };
    assert.equal(diff.original, 'export const value = 1;\n');
    assert.equal(diff.modified, 'export const value = 2;\n');
    assert.equal(diff.tracked, true); assert.match(diff.originalSha256, /^[a-f0-9]{64}$/u);
    assert.equal(JSON.stringify(diff).includes(root), false);
    const untracked = await app.request(base + '?path=new.ts', { headers });
    assert.equal(untracked.status, 200);
    assert.equal((await untracked.json() as { tracked: boolean }).tracked, false);
    assert.equal((await app.request(base + '?path=hidden.ts', { headers })).status, 403, 'private committed content is withheld');
  } finally {
    app.dispose(); store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    rmSync(root, { recursive: true, force: true });
  }
});
