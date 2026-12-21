import assert from 'node:assert/strict';
import test from 'node:test';
import { eventCorrelationId } from '../src/event-correlation.js';
import { Store } from '../src/storage.js';

test('workflow events correlate to their stable owner and reject unusable identifiers', () => {
  const cases: Array<[string, unknown, string]> = [
    ['task.created', { id: 'task' }, 'task'], ['task.transitioned', { id: 'task' }, 'task'],
    ['tool.claimed', { id: 'effect', taskId: 'task' }, 'task'],
    ['agent.assignment-created', { id: 'assignment', parentTaskId: 'parent', childTaskId: 'child' }, 'parent'],
    ['message.created', { id: 'message', conversationId: 'conversation' }, 'conversation'],
    ['conversation.created', { id: 'conversation' }, 'conversation'],
    ['artifact.created', { id: 'artifact', conversationId: 'conversation' }, 'artifact'],
    ['artifact.updated', { id: 'artifact' }, 'artifact'], ['memory.capture-finished', { jobId: 'job', messageId: 'message' }, 'job'],
    ['image-asset.created', { id: 'image' }, 'image'], ['image-asset.deleted', { id: 'image' }, 'image'],
    ['unknown.event', { taskId: '' }, 'event'], ['task.created', { id: 'bad\nvalue' }, 'event'],
    ['task.created', { id: 'x'.repeat(129) }, 'event'], ['unknown.event', null, 'event']
  ];
  for (const [type, payload, expected] of cases) assert.equal(eventCorrelationId(type, payload, 'event'), expected, type);
});

test('stored conversation and message events replay with the same conversation correlation', () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Correlation');
    const conversation = store.createConversation(project.id, 'Conversation');
    store.addMessage(project.id, conversation.id, 'user', 'Hello');
    const events = store.events(project.id);
    const created = events.find(event => event.type === 'conversation.created')!;
    const message = events.find(event => event.type === 'message.created')!;
    assert.equal(created.correlationId, conversation.id);
    assert.equal(message.correlationId, conversation.id);
    assert.notEqual(created.id, message.id);
    assert.ok(message.sequence > created.sequence);
    assert.deepEqual(store.events(project.id, created.sequence), events.filter(event => event.sequence > created.sequence));
  } finally { store.close(); }
});
