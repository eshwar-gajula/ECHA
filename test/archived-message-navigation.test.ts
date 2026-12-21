import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('archived message windows and subsequent pages remain project and lifecycle scoped', async () => {
  const store = new Store(':memory:'), token = 'archived-navigation-test-token-000000';
  const app = createApi(store, token), headers = { authorization: `Bearer ${token}` };
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const archived = store.createConversation(a.id, 'Archive'), active = store.createConversation(a.id, 'Active');
    const deleted = store.createConversation(a.id, 'Trash'), temporary = store.createConversation(a.id, 'Temporary', null, true);
    const insert = store.db.prepare('INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES(?,?,?,?,?)');
    const ids = Array.from({ length: 130 }, (_, i) => {
      const id = randomUUID(); insert.run(id, archived.id, 'user', `Message ${i}`, new Date(Date.UTC(2020, 0, 1, 0, 0, i)).toISOString()); return id;
    });
    const otherIds = [active, deleted, temporary].map(c => { const id = randomUUID(); insert.run(id, c.id, 'user', 'Hidden', new Date().toISOString()); return id; });
    store.setConversationArchived(a.id, archived.id, true); store.deleteConversation(a.id, deleted.id);
    const base = `/v1/projects/${a.id}/conversations/${archived.id}/messages`;
    const request = (path: string) => app.request(path, { headers });
    const windowPath = `${base}/${ids[30]}/window`;
    assert.equal((await app.request(`${windowPath}?view=archived`)).status, 401);
    assert.equal((await request(windowPath)).status, 404);
    const window = await (await request(`${windowPath}?view=archived`)).json() as { messages: Array<{ id: string }>; nextBefore: string | null; nextAfter: string | null };
    assert.equal(window.messages.length, 50); assert.ok(window.nextBefore); assert.ok(window.nextAfter);
    assert.ok(window.messages.some(message => message.id === ids[30]));
    const page = await (await request(`${base}/after/${window.nextAfter}?view=archived`)).json() as { messages: Array<{ id: string }>; nextAfter: string | null };
    assert.equal(page.messages.length, 50); assert.ok(page.nextAfter);
    const last = await (await request(`${base}/after/${page.nextAfter}?view=archived`)).json() as { messages: Array<{ id: string }>; nextAfter: string | null };
    assert.equal(last.nextAfter, null); assert.equal(last.messages.at(-1)?.id, ids.at(-1));
    assert.equal((await request(windowPath.replace(a.id, b.id) + '?view=archived')).status, 404);
    for (const view of ['trash', 'temporary', 'archived&view=active', '']) {
      assert.equal((await request(`${windowPath}?view=${view}`)).status, 400);
      assert.equal((await request(`${base}/after/${ids[30]}?view=${view}`)).status, 400);
    }
    for (const [index, conversation] of [active, deleted, temporary].entries()) {
      const path = `/v1/projects/${a.id}/conversations/${conversation.id}/messages`;
      assert.equal((await request(`${path}/${otherIds[index]}/window?view=archived`)).status, 404);
      assert.equal((await request(`${path}/after/${otherIds[index]}?view=archived`)).status, 404);
    }
    assert.equal((await request(`${base}/after/${otherIds[0]}?view=archived`)).status, 400);
    store.setConversationArchived(a.id, archived.id, false);
    assert.equal((await request(`${windowPath}?view=archived`)).status, 404);
    assert.equal((await request(windowPath)).status, 200);
    const paths = generateGatewayOpenApi().paths;
    assert.ok(paths['/v1/projects/{projectId}/conversations/{conversationId}/messages/{messageId}/window']?.get);
    assert.ok(paths['/v1/projects/{projectId}/conversations/{conversationId}/messages/after/{messageId}']?.get);
  } finally { app.dispose(); store.close(); }
});
