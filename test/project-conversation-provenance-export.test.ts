import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { projectExportSchema } from '../src/privacy-contracts.js';
import { Store } from '../src/storage.js';

test('portable export retains scoped conversation provenance and ordered attachment links', () => {
  const store = new Store(':memory:');
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    const parent = store.createConversation(a.id, 'Parent'), branch = store.createConversation(a.id, 'Branch', parent.id);
    const foreign = store.createConversation(b.id, 'Foreign'), temporary = store.createConversation(a.id, 'Temporary', null, true);
    const deleted = store.createConversation(a.id, 'Deleted');
    const messages = [parent, branch, foreign, temporary, deleted].map(c => store.addMessage(c.projectId, c.id, 'assistant', 'Content'));
    const citation = store.db.prepare('INSERT INTO message_citations(message_id,ordinal,source_id,source_hash,start_line,end_line) VALUES(?,?,?,?,?,?)');
    const feedback = store.db.prepare('INSERT INTO message_feedback(message_id,rating,updated_at) VALUES(?,?,?)');
    for (const message of messages) {
      citation.run(message.id, 0, '1', 'a'.repeat(64), 1, 2);
      feedback.run(message.id, 'positive', new Date().toISOString());
    }
    const bytes = Buffer.from('Private attachment');
    const attachment = store.createConversationAttachment(a.id, parent.id, bytes, { name: 'notes.txt', format: 'text', byteLength: bytes.length,
      chunks: [{ index: 0, text: bytes.toString(), references: [{ kind: 'line', line: 1 }] }] }, 'upload').attachment;
    store.db.prepare('INSERT INTO message_attachments(message_id,ordinal,attachment_id) VALUES(?,?,?)').run(messages[0]!.id, 0, attachment.id);
    store.deleteConversation(a.id, deleted.id);
    const result = store.exportProject(a.id)!;
    assert.equal(Value.Check(projectExportSchema, result), true);
    assert.deepEqual(result.conversationLinks, [{ conversationId: branch.id, parentId: parent.id }]);
    assert.deepEqual(result.messageCitations.map(row => row.messageId).sort(), messages.slice(0, 2).map(m => m.id).sort());
    assert.equal(result.messageFeedback.length, 2);
    assert.deepEqual(result.messageAttachmentLinks, [{ messageId: messages[0]!.id, ordinal: 0, attachmentId: attachment.id }]);
    assert.doesNotMatch(JSON.stringify(result), /Private attachment/u);
    assert.equal(store.exportProject(b.id)?.messageCitations.length, 1);
  } finally { store.close(); }
});
