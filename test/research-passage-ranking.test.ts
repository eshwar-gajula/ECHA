import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { compareResearchPassageRanks, rankResearchPassage, researchPassageTerms } from '../src/research-passage-ranking.js';
import { RemoteResearchStore } from '../src/remote-research-store.js';
import { Store } from '../src/storage.js';

test('matches whole canonical Unicode tokens and scores adjacent lines without crossing distant sections', () => {
  assert.deepEqual(researchPassageTerms('CAFÉ cafe\u0301 rate RATE'), ['café', 'rate']);
  const terms = researchPassageTerms('rate latency');
  assert.equal(rankResearchPassage(['corporate latencyless'], terms), null);
  const nearby = rankResearchPassage(['Rate measured', 'Latency measured'], terms);
  const distant = rankResearchPassage(['Rate measured', '', '', '', '', 'Latency measured'], terms);
  assert.ok(nearby && distant);
  assert.equal(nearby.coverage, 2); assert.equal(distant.coverage, 1);
  assert.ok(compareResearchPassageRanks(nearby, distant) < 0);
  assert.equal(rankResearchPassage(['Cafe\u0301'], researchPassageTerms('café'))?.coverage, 1);
});

test('saved remote retrieval ranks nearby evidence, excludes substring matches and respects project and hash boundaries', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Research'), other = store.createProject('Other');
    const remote = new RemoteResearchStore(store);
    function save(projectId: string, title: string, text: string) {
      return remote.save(projectId, { url: 'https://docs.example.org/' + title, title, text,
        sha256: createHash('sha256').update(text).digest('hex'), excerpts: [text], fetchedAt: new Date().toISOString(),
        modifiedAt: null, publishedAt: null }, 0);
    }
    const good = save(project.id, 'nearby', 'Introduction\nRate measured\nLatency measured');
    save(project.id, 'substring', 'Corporate latencyless measurements');
    save(project.id, 'distant', 'Rate measured\n\n\n\n\nLatency measured');
    save(other.id, 'private', 'Rate latency measured');
    const matches = remote.search(project.id, 'rate latency');
    assert.equal(matches.length, 2); assert.equal(matches[0]?.sourceId, good.sourceId);
    assert.equal(remote.read(project.id, good.sourceId, good.sha256, 2, 3)?.content, 'Rate measured\nLatency measured');
    assert.equal(remote.read(other.id, good.sourceId, good.sha256), undefined);
    store.db.prepare('UPDATE remote_research_sources SET content=? WHERE id=?').run('Rate latency tampered', Number(good.sourceId));
    assert.ok(remote.search(project.id, 'rate latency').every(item => item.sourceId !== good.sourceId));
  } finally { store.close(); }
});
