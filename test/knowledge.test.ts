import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, unlinkSync, linkSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage.js';
import { readVerifiedKnowledgeSource, scanWorkspaceDocuments, synchronizeProjectKnowledge, verifyKnowledgeSearchResults } from '../src/knowledge-index.js';
import { createApi } from '../src/api.js';

function temporaryDirectory(prefix: string) {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('workspace knowledge scanning keeps bounded text and excludes secrets, generated and binary files', async () => {
  const root = temporaryDirectory('echa-knowledge-scan-');
  try {
    mkdirSync(join(root, '.data'));
    mkdirSync(join(root, 'node_modules', 'library'), { recursive: true });
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, 'secrets'));
    mkdirSync(join(root, 'private'));
    mkdirSync(join(root, 'keys'));
    mkdirSync(join(root, 'config'));
    mkdirSync(join(root, 'docs'));
    writeFileSync(join(root, 'README.md'), 'This project uses a careful release checklist.');
    writeFileSync(join(root, '.env'), 'API_KEY=never-index-this-value');
    writeFileSync(join(root, 'credentials.json'), '{"token":"never-index-this-value"}');
    writeFileSync(join(root, 'package.json'), '{"api_key":"this-is-a-long-secret-value"}');
    writeFileSync(join(root, 'secrets', 'README.md'), 'Secret folders are never indexed.');
    writeFileSync(join(root, 'private', 'notes.md'), 'Private folders are never indexed.');
    writeFileSync(join(root, 'keys', 'config.json'), '{"mode":"local"}');
    writeFileSync(join(root, 'config', 'settings.json'), '{"API_TOKEN":"very-long-sensitive-token-value"}');
    writeFileSync(join(root, 'docs', 'auth.md'), 'Authorization: Bearer echaSensitiveBearerTokenValue123456');
    writeFileSync(join(root, 'id_rsa.pub'), 'private credential material');
    writeFileSync(join(root, 'image.bin'), Buffer.from([0, 1, 2, 0, 255]));
    writeFileSync(join(root, '.data', 'private.md'), 'Do not index local private data.');
    writeFileSync(join(root, 'node_modules', 'library', 'README.md'), 'Generated dependency content.');
    writeFileSync(join(root, 'src', 'policy.ts'), 'export const mode = "local-only";');
    writeFileSync(join(root, 'oversized.md'), 'x'.repeat(300_000));

    const documents = await scanWorkspaceDocuments(root);
    assert.deepEqual(documents.map(document => document.path), ['README.md', 'src/policy.ts']);
    assert.ok(documents.every(document => /^[a-f0-9]{64}$/.test(document.sha256)));
    assert.ok(documents.every(document => document.bytes > 0 && document.content.length > 0));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('short credentials and private directory variants never enter the project index', async () => {
  const directory = temporaryDirectory('echa-knowledge-sensitive-');
  const root = join(directory, 'workspace');
  mkdirSync(root);
  mkdirSync(join(root, '.private'));
  mkdirSync(join(root, 'my-private'));
  writeFileSync(join(root, '.private', 'hidden.md'), 'dot private marker hiddenvalue');
  writeFileSync(join(root, 'my-private', 'hidden.md'), 'named private marker hiddenvalue');
  writeFileSync(join(root, 'auth.md'), 'password: "x"; Authorization: Basic YTpi; Bearer z; api_token=q');
  writeFileSync(join(root, 'notes.md'), 'A safe searchable workspace note.');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Sensitive content');
    await synchronizeProjectKnowledge(store, project.id, root);
    assert.deepEqual(store.searchKnowledgeDocuments(project.id, 'dot private marker'), []);
    assert.deepEqual(store.searchKnowledgeDocuments(project.id, 'named private marker'), []);
    const leaked = store.db.prepare(`SELECT COUNT(*) AS count FROM knowledge_documents
      WHERE relative_path IN ('auth.md','.private/hidden.md','my-private/hidden.md')
      OR content LIKE '%hiddenvalue%' OR content LIKE '%YTpi%'`).get() as { count: number };
    assert.equal(Number(leaked.count), 0);
    assert.equal(store.searchKnowledgeDocuments(project.id, 'safe searchable')[0]?.path, 'notes.md');
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('workspace knowledge excludes hard-linked files even when their path is inside the workspace', async () => {
  const directory = temporaryDirectory('echa-knowledge-hardlink-');
  const root = join(directory, 'workspace');
  mkdirSync(root);
  const external = join(directory, 'outside.md');
  writeFileSync(external, 'External hard link content must never be indexed.');
  linkSync(external, join(root, 'linked.md'));
  try {
    assert.deepEqual(await scanWorkspaceDocuments(root), []);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('schema 10 projects migrate through schema 28 with generations without losing project data', () => {
  const directory = temporaryDirectory('echa-knowledge-migration-');
  const database = join(directory, 'echa.db');
  let store: Store | undefined;
  try {
    store = new Store(database);
    const project = store.createProject('Migrating project');
    const conversation = store.createConversation(project.id, 'Saved conversation');
    store.addMessage(project.id, conversation.id, 'user', 'Keep this history');
    store.db.exec('DROP TRIGGER IF EXISTS memory_semantic_invalidate; DROP TRIGGER IF EXISTS memory_semantic_conversation_privacy; DROP TRIGGER IF EXISTS memory_semantic_message_delete; DROP TABLE IF EXISTS memory_semantic_vectors; DROP INDEX IF EXISTS memories_project_id_unique; DROP INDEX codex_runs_single_active_task; DROP INDEX codex_runs_project_task_attempt; DROP TABLE codex_runs; DROP INDEX tasks_id_project; DROP TABLE message_feedback_operations; DROP TABLE message_feedback; DROP TABLE message_attachments; DROP TABLE conversation_attachments; DROP TRIGGER knowledge_documents_ai; DROP TRIGGER knowledge_documents_ad; DROP TRIGGER knowledge_documents_au; DROP TABLE knowledge_fts; DROP TABLE IF EXISTS knowledge_semantic_chunks; DROP TABLE IF EXISTS knowledge_semantic_indexes; DROP TABLE knowledge_documents; DROP TABLE knowledge_roots; DROP TABLE task_workspace_bindings; DROP TABLE project_plugins; DROP TABLE task_run_leases; DROP TABLE task_plan_step_runs; DROP TABLE task_plan_revisions; DROP INDEX conversations_temporary_expiry; DROP INDEX conversations_project_lifecycle; DROP TRIGGER IF EXISTS active_message_search_message_insert; DROP TRIGGER IF EXISTS active_message_search_message_update; DROP TRIGGER IF EXISTS active_message_search_conversation_update; DROP TRIGGER IF EXISTS active_message_search_insert; DROP TRIGGER IF EXISTS active_message_search_delete; DROP TABLE IF EXISTS active_message_search_fts; DROP TABLE IF EXISTS active_message_search_documents; ALTER TABLE conversations DROP COLUMN expires_at; ALTER TABLE conversations DROP COLUMN is_temporary; ALTER TABLE conversations DROP COLUMN deleted_at; DROP INDEX conversations_project_archive_created; ALTER TABLE conversations DROP COLUMN archived_at; DROP TABLE message_citations; DROP INDEX IF EXISTS agent_assignment_conflict_reviews_current; DROP TABLE IF EXISTS agent_assignment_conflict_reviews; DROP TABLE IF EXISTS agent_supervisor_child_retries; DROP TABLE IF EXISTS agent_supervisor_run_child_snapshots; DROP TABLE IF EXISTS agent_assignment_attempt_counters; ALTER TABLE agent_supervisor_run_children DROP COLUMN plan_revision; DROP INDEX IF EXISTS agent_supervisor_syntheses_one_active; DROP INDEX IF EXISTS agent_supervisor_syntheses_source; DROP TABLE IF EXISTS agent_supervisor_syntheses; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_one_approved; DROP INDEX IF EXISTS agent_supervisor_parent_recoveries_source; DROP TABLE IF EXISTS agent_supervisor_parent_recoveries; DROP INDEX IF EXISTS project_artifacts_project_created; DROP TABLE IF EXISTS project_artifacts; PRAGMA user_version=10;');
    store.close(); store = new Store(database);
    assert.equal((store.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, DATABASE_SCHEMA_VERSION);
    assert.equal(store.getProject(project.id)?.name, 'Migrating project');
    assert.equal(store.listMessages(project.id, conversation.id)?.[0]?.content, 'Keep this history');
    assert.deepEqual(store.getKnowledgeIndex(project.id), { rootPath: null, documentCount: 0, indexedAt: null });
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('FTS5 project index persists incremental updates and reconciles deleted files', async () => {
  const directory = temporaryDirectory('echa-knowledge-index-');
  const root = join(directory, 'workspace');
  const database = join(directory, 'echa.db');
  mkdirSync(root);
  writeFileSync(join(root, 'README.md'), 'The release channel uses staged verification.');
  writeFileSync(join(root, 'notes.txt'), 'The retired launch path used legacy checks.');
  let store: Store | undefined;
  try {
    store = new Store(database);
    const project = store.createProject('Knowledge index');
    const other = store.createProject('Separate knowledge');
    const first = await synchronizeProjectKnowledge(store, project.id, root);
    const firstGeneration = store.getKnowledgeSyncGeneration(project.id);
    assert.equal(typeof firstGeneration, 'string');
    assert.deepEqual({ indexed: first.indexed, updated: first.updated, unchanged: first.unchanged, deleted: first.deleted },
      { indexed: 2, updated: 0, unchanged: 0, deleted: 0 });
    assert.equal(store.searchKnowledgeDocuments(project.id, 'release staged')[0]?.path, 'README.md');
    assert.deepEqual(store.searchKnowledgeDocuments(other.id, 'release'), []);

    writeFileSync(join(root, 'README.md'), 'The shipping process now uses verified containers.');
    unlinkSync(join(root, 'notes.txt'));
    writeFileSync(join(root, 'architecture.md'), 'The verified deployment runs locally.');
    const second = await synchronizeProjectKnowledge(store, project.id, root);
    assert.deepEqual({ indexed: second.indexed, updated: second.updated, unchanged: second.unchanged, deleted: second.deleted },
      { indexed: 1, updated: 1, unchanged: 0, deleted: 1 });
    assert.deepEqual(store.searchKnowledgeDocuments(project.id, 'retired legacy'), []);
    assert.equal(store.searchKnowledgeDocuments(project.id, 'verified containers')[0]?.path, 'README.md');
    assert.equal(store.getKnowledgeIndex(project.id)?.documentCount, 2);
    const secondGeneration = store.getKnowledgeSyncGeneration(project.id);
    assert.notEqual(secondGeneration, firstGeneration, 'Every successful snapshot uses a unique generation even when timestamps collide.');
    assert.throws(() => store.syncKnowledgeDocuments(project.id, root, [], firstGeneration ?? null), /KNOWLEDGE_SYNC_CONFLICT/,
      'An older in-flight scan must not overwrite a newer index snapshot.');
    assert.equal(store.searchKnowledgeDocuments(project.id, 'verified containers')[0]?.path, 'README.md');

    store.close(); store = new Store(database);
    assert.equal(store.searchKnowledgeDocuments(project.id, 'deployment locally')[0]?.path, 'architecture.md');
  } finally { store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('knowledge search binds its line window to the strongest matching source version', async () => {
  const directory = temporaryDirectory('echa-knowledge-location-');
  const root = join(directory, 'workspace');
  mkdirSync(root);
  const lines = Array.from({ length: 50 }, (_, index) => index === 30
    ? 'The unique citation marker appears in this verified source line.'
    : `Source context line ${index + 1}.`);
  writeFileSync(join(root, 'guide.md'), lines.join('\n'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Source location');
    await synchronizeProjectKnowledge(store, project.id, root);
    const result = store.searchKnowledgeDocuments(project.id, 'unique citation marker')[0];
    assert.ok(result);
    assert.match(result.sourceId, /^[1-9][0-9]{0,15}$/);
    assert.equal(result.startLine, 23);
    assert.equal(result.endLine, 50);
    const source = await readVerifiedKnowledgeSource(root, result.path, result.sha256,
      { startLine: result.startLine, endLine: result.endLine }, undefined, root);
    assert.ok(source);
    assert.equal(source.startLine, result.startLine);
    assert.equal(source.endLine, result.endLine);
    assert.ok(source.content.includes(lines[30]!));
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('knowledge preview locations follow FTS token boundaries and diacritic folding', async () => {
  const directory = temporaryDirectory('echa-knowledge-token-location-');
  const root = join(directory, 'workspace');
  mkdirSync(root);
  const tokenLines = Array.from({ length: 80 }, (_, index) => `Source context line ${index + 1}.`);
  tokenLines[0] = 'cartography is an unrelated token.';
  tokenLines[69] = 'art appears as a whole token at the intended source location.';
  const diacriticLines = Array.from({ length: 80 }, (_, index) => `Reference context line ${index + 1}.`);
  diacriticLines[0] = 'cafeteria is not the requested token.';
  diacriticLines[69] = 'café appears as a whole token at the intended source location.';
  writeFileSync(join(root, 'lexical.md'), tokenLines.join('\n'));
  writeFileSync(join(root, 'diacritic.md'), diacriticLines.join('\n'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('FTS source locations');
    await synchronizeProjectKnowledge(store, project.id, root);

    const tokenResult = store.searchKnowledgeDocuments(project.id, 'art')[0];
    assert.ok(tokenResult);
    assert.equal(tokenResult.path, 'lexical.md');
    assert.equal(tokenResult.startLine, 62);
    assert.equal(tokenResult.endLine, 80);
    const tokenSource = await readVerifiedKnowledgeSource(root, tokenResult.path, tokenResult.sha256,
      { startLine: tokenResult.startLine, endLine: tokenResult.endLine }, undefined, root);
    assert.ok(tokenSource?.content.includes(tokenLines[69]!));

    const diacriticResult = store.searchKnowledgeDocuments(project.id, 'cafe')[0];
    assert.ok(diacriticResult);
    assert.equal(diacriticResult.path, 'diacritic.md');
    assert.equal(diacriticResult.startLine, 62);
    assert.equal(diacriticResult.endLine, 80);
    const diacriticSource = await readVerifiedKnowledgeSource(root, diacriticResult.path, diacriticResult.sha256,
      { startLine: diacriticResult.startLine, endLine: diacriticResult.endLine }, undefined, root);
    assert.ok(diacriticSource?.content.includes(diacriticLines[69]!));
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('overlapping workspace syncs on a project fail fast while preserving the active sync', async () => {
  const directory = temporaryDirectory('echa-knowledge-overlap-');
  const root = join(directory, 'workspace');
  mkdirSync(root);
  writeFileSync(join(root, 'notes.md'), 'Only the active scan writes this knowledge.');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Overlapping sync');
    const active = synchronizeProjectKnowledge(store, project.id, root);
    await assert.rejects(synchronizeProjectKnowledge(store, project.id, root), /KNOWLEDGE_SYNC_IN_PROGRESS/);
    await active;
    assert.equal(store.searchKnowledgeDocuments(project.id, 'active scan')[0]?.path, 'notes.md');
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('failed and truncated scans preserve the last complete project index', async () => {
  const directory = temporaryDirectory('echa-knowledge-truncated-');
  const root = join(directory, 'workspace');
  mkdirSync(root);
  writeFileSync(join(root, 'kept.md'), 'A complete prior index remains searchable.');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Truncated scan');
    await synchronizeProjectKnowledge(store, project.id, root);
    writeFileSync(join(root, 'one.md'), 'A new document.');
    writeFileSync(join(root, 'two.md'), 'Another new document.');
    await assert.rejects(synchronizeProjectKnowledge(store, project.id, root, { limits: { maxFiles: 1 } }), /KNOWLEDGE_SCAN_LIMIT/);
    await assert.rejects(scanWorkspaceDocuments(root, { limits: { maxEntries: 1 } }), /KNOWLEDGE_SCAN_LIMIT/);
    assert.equal(store.searchKnowledgeDocuments(project.id, 'complete prior')[0]?.path, 'kept.md');
    assert.deepEqual(store.searchKnowledgeDocuments(project.id, 'new document'), []);

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(synchronizeProjectKnowledge(store, project.id, root, { signal: controller.signal }), /AbortError/);
    assert.equal(store.getKnowledgeIndex(project.id)?.documentCount, 1);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('search withholds changed or inaccessible source content until the index is refreshed', async () => {
  const directory = temporaryDirectory('echa-knowledge-stale-');
  const root = join(directory, 'workspace');
  mkdirSync(root);
  const file = join(root, 'plan.md');
  writeFileSync(file, 'Old private planning detail is indexed.');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Stale data');
    await synchronizeProjectKnowledge(store, project.id, root);
    const indexed = store.searchKnowledgeDocuments(project.id, 'private planning');
    assert.equal(indexed.length, 1);
    writeFileSync(file, 'The current plan has changed.');
    const verified = await verifyKnowledgeSearchResults(root, indexed);
    assert.deepEqual(verified.results, []);
    assert.equal(verified.staleCount, 1);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('deleted and internally relinked sources cannot retain their original citation identity', async t => {
  const directory = temporaryDirectory('echa-knowledge-relinked-');
  const root = join(directory, 'workspace');
  mkdirSync(root);
  const original = join(root, 'original.md'), replacement = join(root, 'replacement.md');
  const content = 'Unique source material for the freshness check.';
  writeFileSync(original, content); writeFileSync(replacement, content);
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Source freshness');
    await synchronizeProjectKnowledge(store, project.id, root);
    const result = store.searchKnowledgeDocuments(project.id, 'freshness check').find(item => item.path === 'original.md');
    assert.ok(result);
    assert.ok(await readVerifiedKnowledgeSource(root, result.path, result.sha256, {}, undefined, root));
    unlinkSync(original);
    assert.equal(await readVerifiedKnowledgeSource(root, result.path, result.sha256, {}, undefined, root), null);
    assert.equal((await verifyKnowledgeSearchResults(root, [result], undefined, root)).staleCount, 1);
    try { symlinkSync(replacement, original, 'file'); }
    catch (error) {
      if (error instanceof Error && 'code' in error && ['EPERM', 'EACCES', 'ENOTSUP'].includes(String(error.code))) {
        t.diagnostic('File symlink creation unavailable; deletion coverage completed.'); return;
      }
      throw error;
    }
    assert.equal(await readVerifiedKnowledgeSource(root, result.path, result.sha256, {}, undefined, root), null);
    assert.deepEqual(await verifyKnowledgeSearchResults(root, [result], undefined, root), { results: [], staleCount: 1 });
    await synchronizeProjectKnowledge(store, project.id, root);
    assert.equal(store.searchKnowledgeDocuments(project.id, 'freshness check').some(item => item.path === 'original.md'), false);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('changing an authorized workspace replaces the prior root and clearing deletes its project index', async () => {
  const directory = temporaryDirectory('echa-knowledge-roots-');
  const firstRoot = join(directory, 'first');
  const secondRoot = join(directory, 'second');
  mkdirSync(firstRoot); mkdirSync(secondRoot);
  writeFileSync(join(firstRoot, 'one.md'), 'Original library entry.');
  writeFileSync(join(secondRoot, 'two.md'), 'Replacement library entry.');
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Replace library root');
    await synchronizeProjectKnowledge(store, project.id, firstRoot);
    await synchronizeProjectKnowledge(store, project.id, secondRoot);
    assert.deepEqual(store.searchKnowledgeDocuments(project.id, 'original library'), []);
    assert.equal(store.searchKnowledgeDocuments(project.id, 'replacement library')[0]?.path, 'two.md');
    assert.equal(store.clearKnowledgeIndex(project.id), true);
    assert.equal(store.getKnowledgeIndex(project.id)?.documentCount, 0);
    assert.deepEqual(store.searchKnowledgeDocuments(project.id, 'replacement library'), []);
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('authenticated knowledge API validates workspace scope, serves current matches and clears the project index', async () => {
  const directory = temporaryDirectory('echa-knowledge-api-');
  const root = join(directory, 'workspace');
  const outside = join(directory, 'outside');
  mkdirSync(root); mkdirSync(outside);
  writeFileSync(join(root, 'design.md'), 'A verified local design decision.\nThe source has a second line for checked locations.');
  writeFileSync(join(outside, 'private.md'), 'An external path must stay excluded.');
  const priorRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:');
  const project = store.createProject('Knowledge API');
  const other = store.createProject('Other project');
  const token = 'k'.repeat(32);
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = `/v1/projects/${project.id}/knowledge`;
  try {
    assert.equal((await app.request(`${base}/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'bad' })).status, 401);
    const malformed = await app.request(`${base}/sync`, { method: 'POST', headers, body: JSON.stringify({ workspaceRoot: root, unexpected: true }) });
    assert.equal(malformed.status, 400);
    const synced = await app.request(`${base}/sync`, { method: 'POST', headers, body: JSON.stringify({ workspaceRoot: root }) });
    assert.equal(synced.status, 200);
    assert.equal((await synced.json() as { index: { documentCount: number } }).index.documentCount, 1);

    assert.equal((await app.request(`${base}/sources`)).status, 401, 'Indexed source metadata requires authentication.');
    const listingResponse = await app.request(`${base}/sources`, { headers });
    assert.equal(listingResponse.status, 200);
    assert.equal(listingResponse.headers.get('cache-control'), 'private, no-store');
    const listing = await listingResponse.json() as { projectId: string; sources: Array<Record<string, unknown>>; truncated: boolean };
    assert.equal(listing.projectId, project.id);
    assert.equal(listing.truncated, false);
    assert.equal(listing.sources.length, 1);
    assert.deepEqual(Object.keys(listing.sources[0]!).sort(), ['bytes', 'indexedAt', 'modifiedAt', 'path', 'sha256', 'sourceId']);
    assert.equal(listing.sources[0]?.path, 'design.md');
    assert.ok(!JSON.stringify(listing).includes(root), 'Source metadata never exposes an absolute workspace path.');
    assert.ok(!JSON.stringify(listing).includes('A verified local design decision'), 'Source metadata never includes indexed content.');
    const otherListing = await app.request(`/v1/projects/${other.id}/knowledge/sources`, { headers });
    assert.deepEqual(await otherListing.json(), { projectId: other.id, sources: [], truncated: false });

    const search = await app.request(`${base}/search?q=verified%20design`, { headers });
    assert.equal(search.status, 200);
    const searchBody = await search.json() as { results: Array<{ sourceId: string; path: string; sha256: string; startLine: number; endLine: number }>; needsSync: boolean };
    const source = searchBody.results[0];
    assert.equal(source?.path, 'design.md');
    assert.ok(source && /^[1-9][0-9]{0,15}$/.test(source.sourceId));
    assert.ok(source && /^[a-f0-9]{64}$/.test(source.sha256));
    const sourceRoute = `${base}/sources/${source!.sourceId}?sha256=${source!.sha256}&startLine=${source!.startLine}&endLine=${source!.endLine}`;
    const opened = await app.request(sourceRoute, { headers });
    assert.equal(opened.status, 200);
    const openedBody = await opened.json() as { source: { sourceId: string; path: string; sha256: string; startLine: number; endLine: number; lineCount: number; content: string } };
    assert.deepEqual({ sourceId: openedBody.source.sourceId, path: openedBody.source.path, sha256: openedBody.source.sha256,
      startLine: openedBody.source.startLine, endLine: openedBody.source.endLine, lineCount: openedBody.source.lineCount,
      content: openedBody.source.content }, {
      sourceId: source!.sourceId, path: 'design.md', sha256: source!.sha256, startLine: 1, endLine: 2, lineCount: 2,
      content: 'A verified local design decision.\nThe source has a second line for checked locations.'
    });
    assert.ok(!JSON.stringify(openedBody).includes(root), 'A source response must never disclose the absolute workspace path.');
    const selectedLine = await app.request(`${base}/sources/${source!.sourceId}?sha256=${source!.sha256}&startLine=2&endLine=2`, { headers });
    assert.equal((await selectedLine.json() as { source: { startLine: number; endLine: number; content: string } }).source.content,
      'The source has a second line for checked locations.');
    assert.equal((await app.request(`${base}/sources/${source!.sourceId}?sha256=${source!.sha256}&startLine=0`, { headers })).status, 400);
    assert.equal((await app.request(`${base}/sources/${source!.sourceId}?sha256=${source!.sha256}&startLine=1&endLine=201`, { headers })).status, 400);
    assert.equal((await app.request(`${base}/sources/${source!.sourceId}?sha256=${source!.sha256}&startLine=99&endLine=99`, { headers })).status, 400);
    assert.equal((await app.request(`${base}/sources/${source!.sourceId}`, { headers })).status, 400, 'Opening requires the exact indexed source version.');
    assert.equal((await app.request(`/v1/projects/${other.id}/knowledge/sources/${source!.sourceId}?sha256=${source!.sha256}`, { headers })).status, 404,
      'A source handle cannot cross project boundaries.');
    assert.equal((await app.request(`${base}/sources/https%3A%2F%2Fevil.test?sha256=${source!.sha256}`, { headers })).status, 400,
      'The source endpoint accepts indexed handles, not model-supplied URLs.');
    assert.deepEqual((await app.request(`/v1/projects/${other.id}/knowledge/search?q=design`, { headers }).then(response => response.json()) as { results: unknown[] }).results, []);

    writeFileSync(join(root, 'design.md'), 'Current design content has changed.');
    const staleListing = await app.request(`${base}/sources`, { headers }).then(response => response.json()) as { sources: Array<{ sourceId: string; sha256: string }> };
    assert.equal(staleListing.sources[0]?.sha256, source!.sha256, 'The list is explicitly an index snapshot and may be stale.');
    assert.equal((await app.request(sourceRoute, { headers })).status, 410, 'Changed content must invalidate the cited indexed version.');
    const stale = await app.request(`${base}/search?q=verified%20design`, { headers });
    const staleBody = await stale.json() as { results: unknown[]; needsSync: boolean; staleCount: number };
    assert.equal(staleBody.results.length, 0);
    assert.equal(staleBody.needsSync, true);
    assert.equal(staleBody.staleCount, 1);

    await app.request(`${base}/sync`, { method: 'POST', headers, body: JSON.stringify({ workspaceRoot: root }) });
    assert.equal((await app.request(sourceRoute, { headers })).status, 410, 'A reindexed source must not silently resolve an older citation version.');
    const refreshedSearch = await app.request(`${base}/search?q=current%20design`, { headers });
    const refreshedSource = (await refreshedSearch.json() as { results: Array<{ sourceId: string; sha256: string }> }).results[0];
    assert.ok(refreshedSource);
    const refreshedSourceRoute = `${base}/sources/${refreshedSource.sourceId}?sha256=${refreshedSource.sha256}`;

    unlinkSync(join(root, 'design.md'));
    let symlinkCreated = false;
    try {
      symlinkSync(join(outside, 'private.md'), join(root, 'design.md'));
      symlinkCreated = true;
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && ['EPERM', 'EACCES', 'ENOTSUP'].includes(String(error.code)))) throw error;
    }
    if (symlinkCreated) {
      assert.equal((await app.request(refreshedSourceRoute, { headers })).status, 410, 'A source replaced by an outside symlink must be withheld.');
    } else {
      store.db.prepare('UPDATE knowledge_documents SET relative_path=? WHERE project_id=? AND id=?')
        .run('../outside/private.md', project.id, Number(refreshedSource.sourceId));
      assert.equal((await app.request(refreshedSourceRoute, { headers })).status, 410, 'An invalid stored source path must fail closed.');
    }

    await app.request(`${base}/sync`, { method: 'POST', headers, body: JSON.stringify({ workspaceRoot: root }) });
    assert.equal((await app.request(refreshedSourceRoute, { headers })).status, 404, 'Deleted sources must stop resolving.');

    assert.equal((await app.request(`${base}/sync`, { method: 'POST', headers, body: JSON.stringify({ workspaceRoot: outside }) })).status, 403);
    assert.deepEqual(await (await app.request(base, { method: 'DELETE', headers })).json(), { cleared: true });
    assert.equal((await app.request(base, { headers })).status, 200);
    assert.deepEqual(await (await app.request(`${base}/sources`, { headers })).json(), { projectId: project.id, sources: [], truncated: false });
  } finally {
    app.dispose(); store.close();
    if (priorRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = priorRoot;
    rmSync(directory, { recursive: true, force: true });
  }
});

test('project knowledge source listing is bounded and omits corrupt paths', async () => {
  const directory = temporaryDirectory('echa-knowledge-source-list-');
  const root = join(directory, 'workspace');
  mkdirSync(root);
  const previousRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  const store = new Store(':memory:');
  const project = store.createProject('Bounded metadata');
  const token = 'l'.repeat(32);
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    store.syncKnowledgeDocuments(project.id, root, [], null);
    const indexedAt = new Date().toISOString();
    const insert = store.db.prepare(`INSERT INTO knowledge_documents(project_id,relative_path,sha256,content,byte_length,modified_at,indexed_at)
      VALUES(?,?,?,?,?,?,?)`);
    const sha256 = 'a'.repeat(64);
    for (let index = 0; index < 102; index++) {
      const path = index === 0 ? 'C:private/drive-relative.md' : index === 1 ? 'docs/a\nprivate.md'
        : `docs/source-${String(index - 2).padStart(3, '0')}.md`;
      insert.run(project.id, path, sha256, 'private indexed body', 20, indexedAt, indexedAt);
    }
    const response = await app.request(`/v1/projects/${project.id}/knowledge/sources`, { headers });
    assert.equal(response.status, 200);
    const result = await response.json() as { sources: Array<Record<string, unknown>>; truncated: boolean };
    assert.equal(result.sources.length, 98, 'Both unsafe rows inside the bounded query window are omitted.');
    assert.equal(result.truncated, true);
    assert.ok(result.sources.every(source => /^docs\/source-/.test(String(source.path))));
    assert.ok(result.sources.every(source => typeof source.path === 'string' && !String(source.path).includes(root)));
    assert.ok(!JSON.stringify(result).includes('private indexed body'));
    assert.ok(!JSON.stringify(result).includes(root));
    assert.equal((await app.request('/v1/projects/missing/knowledge/sources', { headers })).status, 404);
  } finally {
    app.dispose();
    store.close();
    if (previousRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousRoot;
    rmSync(directory, { recursive: true, force: true });
  }
});
