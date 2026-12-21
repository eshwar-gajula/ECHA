import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

test('historical snapshots with invalid metadata or newly recognized secrets are withheld from all reads', () => {
  const store = new Store(':memory:'), project = store.createProject('Research'), sources = new RemoteResearchStore(store);
  const text = 'A public research statement.', fetchedAt = '2025-01-01T00:00:00.000Z';
  const original = { url: 'https://docs.example.org/guide', title: 'Guide', text, sha256: hash(text),
    fetchedAt, modifiedAt: null, publishedAt: null, excerpts: [text] };
  try {
    const saved = sources.save(project.id, original, 0), id = Number(saved.sourceId);
    for (const [column, value] of [
      ['url', 'http://127.0.0.1/private'], ['url', 'https://docs.example.org/guide?' + ['token', 'hidden'].join('=')],
      ['title', 'sk-' + 'a'.repeat(32)], ['title', 'Guide\nInjected heading'],
      ['fetched_at', 'not-a-date'], ['modified_at', '2099-01-01T00:00:00.000Z']
    ] as const) {
      const previous = store.db.prepare(`SELECT ${column} AS value FROM remote_research_sources WHERE id=?`).get(id)?.value;
      store.db.prepare(`UPDATE remote_research_sources SET ${column}=? WHERE id=?`).run(value, id);
      assert.equal(sources.readReportSource(project.id, saved.sourceId), undefined, column);
      assert.equal(sources.readFullVerified(project.id, saved.sourceId), undefined, column);
      assert.equal(sources.read(project.id, saved.sourceId, saved.sha256), undefined, column);
      assert.deepEqual(sources.list(project.id), [], column);
      assert.deepEqual(sources.search(project.id, 'public'), [], column);
      store.db.prepare(`UPDATE remote_research_sources SET ${column}=? WHERE id=?`).run(previous ?? null, id);
    }
    const secret = 'sk-' + 'b'.repeat(32);
    store.db.prepare('UPDATE remote_research_sources SET content=?,sha256=?,byte_length=? WHERE id=?')
      .run(secret, hash(secret), Buffer.byteLength(secret), id);
    assert.equal(sources.readReportSource(project.id, saved.sourceId), undefined);
    assert.deepEqual(sources.list(project.id), []);
    assert.throws(() => sources.save(project.id, { ...original, title: 'Guide\nInjected' }, 0), /SOURCE_INVALID/u);
  } finally { store.close(); }
});
