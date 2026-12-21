import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ingestRemoteResearchSource } from '../src/remote-research-source.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

test('publisher declaration persists with its source version across restart and never overwrites an existing snapshot', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'echa-publication-'));
  const path = join(directory, 'test.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Publication evidence');
    const policy = store.getProjectPrivacyPolicy(project.id)!;
    store.setProjectPrivacyPolicy(project.id, policy.revision, 'cloud-assisted');
    const ingest = (date: string) => ingestRemoteResearchSource(project.id, 'https://news.example.org/report', true, {
      projectPrivacy: () => 'cloud-assisted', resolve: async () => ['8.8.8.8'],
      request: async () => ({ status: 200, contentType: 'text/html', lastModified: 'Wed, 01 Jan 2025 00:00:00 GMT',
        body: Buffer.from(`<html><head><title>Report</title><meta property="article:published_time" content="${date}"></head><body><p>Stable report text.</p></body></html>`) })
    });
    const revision = store.getProjectPrivacyPolicy(project.id)!.revision;
    const first = await ingest('2024-05-10');
    const saved = new RemoteResearchStore(store).save(project.id, first, revision);
    assert.equal(saved.publishedAt, '2024-05-10T00:00:00.000Z');
    assert.equal(saved.publicationBasis, 'publisher-meta');
    const second = await ingest('2024-06-10');
    assert.equal(second.sha256, first.sha256);
    const duplicate = new RemoteResearchStore(store).save(project.id, second, revision);
    assert.deepEqual(duplicate, saved);
    store.close(); store = new Store(path);
    assert.deepEqual(new RemoteResearchStore(store).list(project.id), [saved]);
  } finally { store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
});
