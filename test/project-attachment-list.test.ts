import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { randomUUID } from 'node:crypto';
import { createApi } from '../src/api.js';
import { listProjectAttachments, projectAttachmentListSchema } from '../src/project-attachment-list.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { Store } from '../src/storage.js';
import { exportProjectWorkspace, workspaceExportResponseSchema } from '../src/project-workspace-export.js';

test('project attachment metadata pages preserve scope, lifecycle and bound message identity', async () => {
  const store = new Store(':memory:');
  const token = 'attachment-list-test-token-000000000000';
  const app = createApi(store, token);
  const headers = { authorization: `Bearer ${token}` };
  const url = (projectId: string, query = '') => `/v1/projects/${projectId}/attachments${query}`;
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const active = store.createConversation(a.id, 'Active'), archived = store.createConversation(a.id, 'Archived');
    const deleted = store.createConversation(a.id, 'Deleted'), temporary = store.createConversation(a.id, 'Temporary', null, true);
    const foreign = store.createConversation(b.id, 'Foreign');
    const upload = (project: string, conversation: string, name: string) => {
      const bytes = Buffer.from('Private source content');
      return store.createConversationAttachment(project, conversation, bytes, { name, format: 'text', byteLength: bytes.length,
        chunks: [{ index: 0, text: bytes.toString(), references: [{ kind: 'line', line: 1 }] }] }, name).attachment;
    };
    const first = upload(a.id, active.id, 'first.txt'), second = upload(a.id, archived.id, 'second.txt');
    const expired = upload(a.id, active.id, 'expired.txt');
    upload(a.id, deleted.id, 'deleted.txt'); upload(a.id, temporary.id, 'temporary.txt'); upload(b.id, foreign.id, 'foreign.txt');
    const message = store.addMessage(a.id, active.id, 'user', 'Read this', 'bound-message', undefined, [first.id]);
    store.db.prepare('UPDATE conversation_attachments SET created_at=? WHERE id IN (?,?)').run('2000-01-01T00:00:00.000Z', first.id, expired.id);
    store.setConversationArchived(a.id, archived.id, true); store.deleteConversation(a.id, deleted.id);
    assert.equal((await app.request(url(a.id))).status, 401);
    assert.equal((await app.request(url('missing'), { headers })).status, 404);
    for (const query of ['?limit=0', '?limit=101', '?limit=1&limit=2', '?cursor=bad', '?extra=1']) {
      assert.equal((await app.request(url(a.id, query), { headers })).status, 400, query);
    }
    const page = await (await app.request(url(a.id, '?limit=1'), { headers })).json() as ReturnType<typeof listProjectAttachments>;
    assert.equal(Value.Check(projectAttachmentListSchema, page), true);
    assert.ok(page.nextCursor);
    assert.equal((await app.request(url(b.id, `?cursor=${page.nextCursor}`), { headers })).status, 400);
    const rest = await (await app.request(url(a.id, `?limit=1&cursor=${page.nextCursor}`), { headers })).json() as ReturnType<typeof listProjectAttachments>;
    const rows = [...page.attachments, ...rest.attachments];
    assert.equal(rest.nextCursor, null);
    assert.deepEqual(rows.map(row => row.id).sort(), [first.id, second.id].sort());
    assert.equal(rows.find(row => row.id === first.id)?.messageId, message.id);
    assert.equal(rows.find(row => row.id === first.id)?.conversationView, 'active');
    assert.equal(rows.find(row => row.id === second.id)?.conversationView, 'archived');
    assert.equal(rows.find(row => row.id === second.id)?.messageId, null);
    assert.doesNotMatch(JSON.stringify(rows), /Private source content|chunks|raw_bytes|foreign\.txt|expired\.txt/u);
    const snapshot = exportProjectWorkspace(store, a.id, { sections: ['attachments'] });
    assert.equal(Value.Check(workspaceExportResponseSchema, snapshot), true);
    assert.deepEqual(snapshot?.attachments?.map(row => row.id).sort(), [first.id, second.id].sort());
    assert.doesNotMatch(JSON.stringify(snapshot), /Private source content|foreign\.txt|expired\.txt/u);
    const operation = generateGatewayOpenApi().paths['/v1/projects/{projectId}/attachments']?.get;
    assert.ok(operation);
    const response = operation.responses[200] as { content: { 'application/json': { schema: unknown } } };
    assert.deepEqual(response.content['application/json'].schema, projectAttachmentListSchema);
  } finally { app.dispose(); store.close(); }
});

test('workspace attachment export caps metadata at 500 and redacts names', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Bounded files'), conversation = store.createConversation(project.id, 'Files');
    const secret = 'fixture-private-token-123456789';
    const insert = store.db.prepare(`INSERT INTO conversation_attachments
      (id,project_id,conversation_id,name,format,byte_length,sha256,raw_bytes,chunks_json,idempotency_key,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
    for (let index = 0; index < 501; index++) insert.run(randomUUID(), project.id, conversation.id,
      `${secret}-${index}.txt`, 'text', 1, 'a'.repeat(64), Buffer.from('x'), '[]', `key-${index}`, new Date().toISOString());
    const snapshot = exportProjectWorkspace(store, project.id, { sections: ['attachments'] }, [secret])!;
    assert.equal(Value.Check(workspaceExportResponseSchema, snapshot), true);
    assert.equal(snapshot.attachments?.length, 500);
    assert.equal(snapshot.truncated.attachments, true);
    assert.equal(JSON.stringify(snapshot).includes(secret), false);
  } finally { store.close(); }
});
