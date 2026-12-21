import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage.js';
import { analyzeMemoryMessage, extractMemoryCandidates, MemoryPipeline } from '../src/memory-pipeline.js';

test('extracts stable project facts and preferences with confidence and normalized subjects', () => {
  const candidates = extractMemoryCandidates('I prefer concise answers. This project uses React. We decided to use SQLite.');
  assert.deepEqual(candidates.map(({ type, content, key }) => ({ type, content, key })), [
    { type: 'preference', content: 'concise answers', key: 'response-style' },
    { type: 'project', content: 'React', key: 'project:frontend-framework' },
    { type: 'decision', content: 'SQLite', key: 'decision:database' }
  ]);
  assert.ok(candidates.every(candidate => candidate.confidence >= 0.75 && candidate.confidence <= 1));
  const explicit = extractMemoryCandidates('Remember that I prefer Python for code.');
  assert.deepEqual(explicit.map(({ type, key, confidence }) => ({ type, key, confidence })), [
    { type: 'preference', key: 'programming-language', confidence: 0.98 }
  ]);
});

test('excludes transient, secret-bearing and non-eligible messages', () => {
  assert.deepEqual(extractMemoryCandidates('I prefer concise answers for now.'), []);
  assert.deepEqual(extractMemoryCandidates('I prefer concise answers. My API key is ' + 'sk-' + 'example-secret-value.'), []);
  assert.deepEqual(extractMemoryCandidates('Please run this test once.'), []);
});

test('keeps contextual response preferences distinct and supersedes only within the same context', async () => {
  const store = new Store(':memory:');
  const pipeline = new MemoryPipeline(store);
  try {
    const project = store.createProject('Scoped preferences');
    const conversation = store.createConversation(project.id, 'Preferences');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
    store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers for code reviews.');
    await pipeline.flush();
    const original = store.listMemories(project.id)![0]!;
    store.addMessage(project.id, conversation.id, 'user', 'I prefer detailed answers for research.');
    await pipeline.flush();
    store.addMessage(project.id, conversation.id, 'user', 'I prefer detailed answers for code reviews.');
    await pipeline.flush();
    const active = store.listMemories(project.id)!;
    assert.equal(active.length, 2);
    assert.ok(active.some(item => item.content === 'detailed answers for research' && item.supersedesId === null));
    assert.ok(active.some(item => item.content === 'detailed answers for code reviews' && item.supersedesId === original.id));
  } finally { pipeline.dispose(); store.close(); }
});

test('bounds keys for long Unicode preference and project topics', () => {
  const long = '界'.repeat(180);
  const candidates = extractMemoryCandidates(`I prefer ${long} settings. This project uses ${long} framework.`);
  assert.equal(candidates.length, 2);
  assert.ok(candidates.every(candidate => candidate.key.length <= 128 && candidate.key.includes('sha256:')));
  assert.deepEqual(extractMemoryCandidates(`I prefer ${long} settings.`)[0]?.key, candidates[0]?.key);
});

test('recognized standalone credentials never become durable automatic memories', async () => {
  const credentials = ['ghp_' + 'a'.repeat(32), 'github_pat_' + 'b'.repeat(32),
    'xoxb-' + 'c'.repeat(32), 'AKIA' + 'A'.repeat(16), '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----\nfixture'];
  const store = new Store(':memory:');
  const pipeline = new MemoryPipeline(store);
  try {
    const project = store.createProject('Credential exclusion');
    const conversation = store.createConversation(project.id, 'Memory privacy');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
    const messages = credentials.map(credential => {
      const content = `I prefer concise answers ${credential}`;
      assert.deepEqual(analyzeMemoryMessage(content), { candidates: [], reason: 'sensitive' });
      return store.addMessage(project.id, conversation.id, 'user', content);
    });
    await pipeline.flush();
    assert.deepEqual(store.listMemories(project.id), []);
    for (const message of messages) {
      assert.equal(store.getMemoryCaptureJob(project.id, message.id)?.status, 'skipped');
      assert.equal(store.getMemoryCaptureJob(project.id, message.id)?.reason, 'sensitive');
    }
    const events = JSON.stringify(store.events(project.id));
    for (const credential of credentials) assert.ok(!events.includes(credential));
  } finally { pipeline.dispose(); store.close(); }
});

test('automatic capture is opt-in, project scoped, deduplicated and supersedes contradictions', async () => {
  const store = new Store(':memory:');
  const pipeline = new MemoryPipeline(store);
  try {
    const project = store.createProject('Memory pipeline');
    const other = store.createProject('Other project');
    const conversation = store.createConversation(project.id, 'Preferences');
    const optedOut = store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers.');
    await pipeline.flush();
    assert.deepEqual(store.listMemories(project.id), []);

    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
    const first = store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers.');
    await pipeline.flush();
    const firstMemory = store.listMemories(project.id)?.[0];
    assert.equal(firstMemory?.content, 'concise answers');
    assert.equal(firstMemory?.sourceMessageId, first.id);
    assert.equal(firstMemory?.memoryType, 'preference');

    store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers.');
    await pipeline.flush();
    assert.equal(store.listMemories(project.id)?.length, 1);

    store.addMessage(project.id, conversation.id, 'user', 'I prefer detailed answers.');
    await pipeline.flush();
    const active = store.listMemories(project.id) ?? [];
    assert.equal(active.length, 1);
    assert.equal(active[0]?.content, 'detailed answers');
    assert.equal(active[0]?.supersedesId, firstMemory?.id);
    assert.deepEqual(store.listMemories(other.id), []);
    assert.equal(store.getMemoryCaptureJob(project.id, optedOut.id), undefined);
  } finally { pipeline.dispose(); store.close(); }
});

test('processing resumes after restart without duplicate memories', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-memory-recovery-'));
  const path = join(directory, 'memory.db');
  let store: Store | undefined;
  let pipeline: MemoryPipeline | undefined;
  try {
    store = new Store(path);
    const project = store.createProject('Recover memory jobs');
    const conversation = store.createConversation(project.id, 'Durability');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
    const message = store.addMessage(project.id, conversation.id, 'user', 'This project uses React.');
    assert.equal(store.claimNextMemoryCaptureJob()?.messageId, message.id);
    store.close(); store = undefined;

    store = new Store(path);
    pipeline = new MemoryPipeline(store);
    await pipeline.flush();
    const memories = store.listMemories(project.id) ?? [];
    assert.equal(memories.length, 1);
    assert.equal(memories[0]?.content, 'React');
    assert.equal(store.memoryCaptureStatus(project.id)?.completed, 1);
  } finally { pipeline?.dispose(); store?.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('disabling automatic capture discards pending jobs before extraction', async () => {
  const store = new Store(':memory:');
  const pipeline = new MemoryPipeline(store);
  try {
    const project = store.createProject('Disable capture');
    const conversation = store.createConversation(project.id, 'Privacy');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
    const message = store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers.');
    store.setMemorySettings(project.id, { autoCaptureEnabled: false, retentionDays: 365 });
    await pipeline.flush();
    assert.deepEqual(store.listMemories(project.id), []);
    assert.equal(store.getMemoryCaptureJob(project.id, message.id)?.status, 'skipped');
    assert.equal(store.getMemoryCaptureJob(project.id, message.id)?.reason, 'disabled');
  } finally { pipeline.dispose(); store.close(); }
});

test('capture failures retry at most three times and retain a sanitized failure state', async () => {
  const store = new Store(':memory:');
  const pipeline = new MemoryPipeline(store);
  try {
    const project = store.createProject('Bounded memory retries');
    const conversation = store.createConversation(project.id, 'Retry policy');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 365 });
    const message = store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers.');
    const complete = store.completeMemoryCaptureJob.bind(store);
    store.completeMemoryCaptureJob = () => { throw new Error('private failure detail must not be persisted'); };
    pipeline.kick();
    await pipeline.flush();
    store.completeMemoryCaptureJob = complete;
    const failed = store.getMemoryCaptureJob(project.id, message.id);
    assert.equal(failed?.status, 'failed');
    assert.equal(failed?.reason, 'processing-failed');
    assert.equal(store.memoryCaptureStatus(project.id)?.failed, 1);
    assert.equal(store.events(project.id).some(event => JSON.stringify(event.payload).includes('private failure detail')), false);
  } finally { pipeline.dispose(); store.close(); }
});

test('automatic memories expire under project retention while manual notes remain until forgotten', async () => {
  const store = new Store(':memory:');
  const pipeline = new MemoryPipeline(store);
  try {
    const project = store.createProject('Memory retention');
    const conversation = store.createConversation(project.id, 'Retention');
    store.setMemorySettings(project.id, { autoCaptureEnabled: true, retentionDays: 30 });
    store.addMessage(project.id, conversation.id, 'user', 'I prefer concise answers.');
    pipeline.kick(); await pipeline.flush();
    const automatic = store.listMemories(project.id)?.find(memory => memory.memoryType === 'preference');
    assert.ok(automatic?.expiresAt);
    const manual = store.createMemory(project.id, 'A manual project note', 'user-note');
    assert.equal(manual.expiresAt, null);

    store.db.prepare('UPDATE memories SET expires_at=? WHERE project_id=? AND memory_type=?')
      .run(new Date(Date.now() - 60_000).toISOString(), project.id, 'preference');
    const visible = store.listMemories(project.id) ?? [];
    assert.equal(visible.some(memory => memory.id === automatic?.id), false);
    assert.equal(visible.some(memory => memory.id === manual.id), true);
    assert.equal(store.events(project.id).some(event => event.type === 'memory.expired'), true);
  } finally { pipeline.dispose(); store.close(); }
});
