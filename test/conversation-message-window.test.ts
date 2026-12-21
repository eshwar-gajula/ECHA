import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';
import { readConversationMessageWindow, readConversationMessagesAfter } from '../src/conversation-message-window.js';

test('target window is bounded and forward paging reaches the latest messages without gaps', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Window');
    const chat = store.createConversation(project.id, 'History');
    const insert = store.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)');
    const ids = Array.from({ length: 135 }, () => randomUUID());
    store.db.exec('BEGIN');
    for (let i = 0; i < ids.length; i++) insert.run(ids[i]!, chat.id, 'user', `Message ${i}`, null,
      new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString());
    store.db.exec('COMMIT');
    const window = readConversationMessageWindow(store.db, project.id, chat.id, ids[40]!);
    assert.ok(window);
    assert.deepEqual(window.rows.map(row => row.id), ids.slice(16, 66));
    assert.equal(window.nextBefore, ids[16]);
    assert.equal(window.nextAfter, ids[65]);
    const all = [...window.rows.map(row => row.id)];
    let cursor: string | null = window.nextAfter;
    while (cursor) {
      const page = readConversationMessagesAfter(store.db, project.id, chat.id, cursor);
      assert.ok(page);
      all.push(...page.rows.map(row => row.id)); cursor = page.nextAfter;
    }
    assert.deepEqual(all, ids.slice(16));
    const first = readConversationMessageWindow(store.db, project.id, chat.id, ids[0]!);
    assert.equal(first?.nextBefore, null);
    const last = readConversationMessageWindow(store.db, project.id, chat.id, ids.at(-1)!);
    assert.equal(last?.nextAfter, null);
  } finally { store.close(); }
});

test('authenticated window routes return hydrated messages and enforce project and lifecycle scope', async () => {
  const store = new Store(':memory:');
  const token = 'conversation-window-test-token-with-length';
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}` };
  try {
    const project = store.createProject('API window');
    const other = store.createProject('Other');
    const chat = store.createConversation(project.id, 'Chat');
    const user = store.addMessage(project.id, chat.id, 'user', 'Question');
    const assistant = store.addMessage(project.id, chat.id, 'assistant', 'Answer');
    store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run('2026-01-01T00:00:00.000Z', user.id);
    store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run('2026-01-01T00:00:01.000Z', assistant.id);
    const base = `/v1/projects/${project.id}/conversations/${chat.id}/messages`;
    const route = `${base}/${user.id}/window`;
    assert.equal((await app.request(route)).status, 401);
    const response = await app.request(route, { headers });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    const window = await response.json() as { messages: Array<{ id: string; citations: unknown[] }>; nextBefore: string | null; nextAfter: string | null };
    assert.deepEqual(window.messages.map(message => message.id), [user.id, assistant.id]);
    assert.deepEqual(window.messages[0]?.citations, []);
    assert.equal(window.nextBefore, null);
    assert.equal(window.nextAfter, null);
    const after = await app.request(`${base}/after/${user.id}`, { headers });
    assert.equal(after.status, 200);
    assert.deepEqual((await after.json() as { messages: Array<{ id: string }> }).messages.map(message => message.id), [assistant.id]);
    assert.equal((await app.request(`${base}/after/missing`, { headers })).status, 400);
    assert.equal((await app.request(route.replace(project.id, other.id), { headers })).status, 404);
    assert.equal((await app.request(`${base}/after/${user.id}`)).status, 401);
    store.setConversationArchived(project.id, chat.id, true);
    assert.equal((await app.request(route, { headers })).status, 404);
    assert.equal((await app.request(`${base}/after/${user.id}`, { headers })).status, 404);
  } finally { app.dispose(); store.close(); }
});

test('message windows deny cross-project, other-conversation and private lifecycle access', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Project');
    const other = store.createProject('Other');
    const chat = store.createConversation(project.id, 'Chat');
    const message = store.addMessage(project.id, chat.id, 'user', 'Private');
    const second = store.createConversation(project.id, 'Second');
    const temp = store.createConversation(project.id, 'Temporary', undefined, true);
    const temporary = store.addMessage(project.id, temp.id, 'user', 'Temporary');
    assert.equal(readConversationMessageWindow(store.db, other.id, chat.id, message.id), undefined);
    assert.equal(readConversationMessageWindow(store.db, project.id, second.id, message.id), undefined);
    assert.equal(readConversationMessageWindow(store.db, project.id, temp.id, temporary.id), undefined);
    assert.equal(readConversationMessagesAfter(store.db, project.id, temp.id, temporary.id), undefined);
    assert.throws(() => readConversationMessagesAfter(store.db, project.id, second.id, message.id), /INVALID_MESSAGE_CURSOR/);
    store.setConversationArchived(project.id, chat.id, true);
    assert.equal(readConversationMessageWindow(store.db, project.id, chat.id, message.id), undefined);
    store.setConversationArchived(project.id, chat.id, false);
    store.deleteConversation(project.id, chat.id);
    assert.equal(readConversationMessagesAfter(store.db, project.id, chat.id, message.id), undefined);
  } finally { store.close(); }
});
