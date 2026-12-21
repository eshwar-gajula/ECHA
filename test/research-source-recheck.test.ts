import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { ingestRemoteResearchSource, type RemoteResearchSource } from '../src/remote-research-source.js';
import { recheckResearchSource } from '../src/research-source-recheck.js';
import { Store } from '../src/storage.js';

const url = 'https://nodejs.org/reference';
function snapshot(text: string): RemoteResearchSource {
  return { url, title: 'Reference', text, excerpts: [text], sha256: createHash('sha256').update(text).digest('hex'),
    fetchedAt: '2025-01-01T00:00:00.000Z', modifiedAt: null, publishedAt: null, publicationBasis: 'unknown' };
}

test('recheck compares safely fetched content and preserves immutable citation snapshots', async () => {
  const store = new Store(':memory:'), project = store.createProject('A'), remote = new RemoteResearchStore(store);
  const saved = remote.save(project.id, { ...snapshot('Original reference.'), title: 'nodejs.org' }, 0);
  let content = 'Original reference.', calls = 0;
  const ingest: typeof ingestRemoteResearchSource = (id, address, consent, deps, signal) =>
    ingestRemoteResearchSource(id, address, consent, { ...deps, resolve: async () => ['8.8.8.8'], request: async input => {
      calls++; assert.equal(input.url.href, url);
      return { status: 200, contentType: 'text/plain', body: Buffer.from(content) };
    } }, signal);
  try {
    const same = await recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, true, undefined, ingest);
    assert.equal(same.status, 'unchanged');
    assert.deepEqual(same.metadataChanges, []);
    content = 'Updated reference.';
    const changed = await recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, true, undefined, ingest);
    assert.equal(changed.status, 'changed'); assert.notEqual(changed.observedSha256, saved.sha256);
    assert.equal(remote.list(project.id).length, 1);
    assert.equal(remote.readFullVerified(project.id, saved.sourceId), 'Original reference.');
    assert.equal(calls, 2);
    await assert.rejects(recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, false, undefined, ingest), /CONSENT/u);
    assert.equal(calls, 2);
  } finally { store.close(); }
});

test('recheck surfaces changed publisher metadata when extracted text is identical', async () => {
  const store = new Store(':memory:'), project = store.createProject('Metadata'), remote = new RemoteResearchStore(store);
  const original = { ...snapshot('Original reference.'), title: 'Old title', publishedAt: '2024-01-01T00:00:00.000Z',
    publicationBasis: 'publisher-meta' as const, modifiedAt: '2024-02-01T00:00:00.000Z' };
  const saved = remote.save(project.id, original, 0);
  const ingest: typeof ingestRemoteResearchSource = async () => ({ ...original, title: 'New title',
    publishedAt: '2024-01-02T00:00:00.000Z', publicationBasis: 'article-jsonld', modifiedAt: null,
    fetchedAt: '2025-02-01T00:00:00.000Z' });
  try {
    const result = await recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, true, undefined, ingest);
    assert.equal(result.status, 'unchanged');
    assert.deepEqual(result.metadataChanges, ['title', 'publication', 'modified']);
    assert.equal(remote.readReportSource(project.id, saved.sourceId)?.title, 'Old title');
    assert.equal(remote.readReportSource(project.id, saved.sourceId)?.publishedAt, original.publishedAt);
    const unchanged = await recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, true, undefined,
      async () => ({ ...original, fetchedAt: '2025-03-01T00:00:00.000Z' }));
    assert.deepEqual(unchanged.metadataChanges, [], 'fetch time alone is not a metadata change');
    const basisChange = await recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, true, undefined,
      async () => ({ ...original, publicationBasis: 'article-jsonld' }));
    assert.deepEqual(basisChange.metadataChanges, ['publication']);
  } finally { store.close(); }
});

test('recheck rejects deleted or foreign sources and withholds results after privacy revocation', async () => {
  const store = new Store(':memory:'), project = store.createProject('A'), other = store.createProject('B');
  const remote = new RemoteResearchStore(store), saved = remote.save(project.id, snapshot('Reference.'), 0);
  let calls = 0;
  const ingest: typeof ingestRemoteResearchSource = async () => {
    calls++; store.setProjectPrivacyPolicy(project.id, 0, 'local-only'); return snapshot('Changed.');
  };
  try {
    await assert.rejects(recheckResearchSource(store, remote, other.id, saved.sourceId, saved.sha256, true, undefined, ingest), /STALE/u);
    assert.equal(calls, 0);
    await assert.rejects(recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, true, undefined, ingest), /PRIVACY_DENIED/u);
    assert.equal(calls, 1);
    assert.equal(remote.readFullVerified(project.id, saved.sourceId), 'Reference.');
  } finally { store.close(); }
});

test('authenticated recheck rejects malformed, nonconsenting and local-only requests before network access', async () => {
  const store = new Store(':memory:'), project = store.createProject('A'), remote = new RemoteResearchStore(store);
  const saved = remote.save(project.id, snapshot('Reference.'), 0);
  store.setProjectPrivacyPolicy(project.id, 0, 'local-only');
  const token = randomBytes(32).toString('hex'), app = createApi(store, token);
  const path = `/v1/projects/${project.id}/research/sources/${saved.sourceId}/recheck`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const send = (body: unknown) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) });
  try {
    assert.equal((await app.request(path, { method: 'POST' })).status, 401);
    assert.equal((await send({ sha256: saved.sha256, consent: false })).status, 400);
    assert.equal((await send({ sha256: saved.sha256, consent: true })).status, 403);
  } finally { app.dispose(); store.close(); }
});

test('a source removed during recheck cannot disclose the newly observed hash', async () => {
  const store = new Store(':memory:'), project = store.createProject('A'), remote = new RemoteResearchStore(store);
  const saved = remote.save(project.id, snapshot('Reference.'), 0);
  const ingest: typeof ingestRemoteResearchSource = async () => {
    remote.delete(project.id, saved.sourceId);
    return snapshot('New content.');
  };
  try {
    await assert.rejects(recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, true, undefined, ingest), /STALE/u);
  } finally { store.close(); }
});

test('access barriers preserve saved content and cancellation prevents a recheck', async () => {
  const store = new Store(':memory:'), project = store.createProject('A'), remote = new RemoteResearchStore(store);
  const saved = remote.save(project.id, snapshot('Reference.'), 0);
  let calls = 0;
  const ingest: typeof ingestRemoteResearchSource = async () => { calls++; throw new Error('RESEARCH_ACCESS_RESTRICTED'); };
  const controller = new AbortController(); controller.abort();
  try {
    await assert.rejects(recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, true, controller.signal, ingest));
    assert.equal(calls, 0);
    await assert.rejects(recheckResearchSource(store, remote, project.id, saved.sourceId, saved.sha256, true, undefined, ingest), /ACCESS_RESTRICTED/u);
    assert.equal(remote.readFullVerified(project.id, saved.sourceId), 'Reference.');
  } finally { store.close(); }
});
