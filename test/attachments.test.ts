import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import type { ModelRegistry } from '../src/models.js';

const token = 'conversation-attachment-test-token-long-enough-123';
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

type Attachment = {
  id: string;
  projectId: string;
  conversationId: string;
  name: string;
  format: string;
  byteLength: number;
  sha256: string;
  createdAt: string;
  chunks: Array<{ index: number; text: string; references: unknown[] }>;
};

type MessageSummary = {
  id: string;
  role: string;
  content: string;
  attachments: Array<Pick<Attachment, 'id' | 'name' | 'format' | 'byteLength' | 'sha256'>>;
};

function attachmentRoute(projectId: string, conversationId: string, attachmentId?: string): string {
  const base = `/v1/projects/${projectId}/conversations/${conversationId}/attachments`;
  return attachmentId ? `${base}/${attachmentId}` : base;
}

function messageRoute(projectId: string, conversationId: string): string {
  return `/v1/projects/${projectId}/conversations/${conversationId}/messages`;
}

function uploadBody(name: string, content: string | Uint8Array): string {
  return JSON.stringify({ name, contentBase64: Buffer.from(content).toString('base64') });
}

function setup() {
  const store = new Store(':memory:');
  const app = createApi(store, token);
  return { store, app, close: () => { app.dispose(); store.close(); } };
}

function imageOcrFixture(): Buffer {
  const canvas = createCanvas(1_500, 300);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, 1_500, 300);
  context.fillStyle = '#000';
  context.font = 'bold 90px Arial';
  context.fillText('ECHA IMAGE OCR 58341', 65, 190);
  return canvas.toBuffer('image/png');
}

test('conversation attachments parse once, remain scoped, and use idempotent upload keys', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Attachment project');
    const foreignProject = store.createProject('Foreign attachment project');
    const conversation = store.createConversation(project.id, 'Attachment conversation');
    const otherConversation = store.createConversation(project.id, 'Other conversation');
    const foreignConversation = store.createConversation(foreignProject.id, 'Foreign conversation');
    const text = '# Release note\n\nThe durable attachment marker is ATTACHMENT-SOURCE-2718.\n';
    const bytes = Buffer.from(text, 'utf8');
    const encoded = bytes.toString('base64');
    const route = attachmentRoute(project.id, conversation.id);

    const unauthenticated = await app.request(route, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: uploadBody('release.md', bytes)
    });
    assert.equal(unauthenticated.status, 401);

    const key = 'attachment-upload-1';
    const uploaded = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: uploadBody('release.md', bytes)
    });
    assert.equal(uploaded.status, 201);
    const first = (await uploaded.json() as { attachment: Attachment }).attachment;
    assert.equal(first.projectId, project.id);
    assert.equal(first.conversationId, conversation.id);
    assert.equal(first.name, 'release.md');
    assert.equal(first.format, 'markdown');
    assert.equal(first.byteLength, bytes.byteLength);
    assert.equal(first.sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.ok(Number.isFinite(Date.parse(first.createdAt)));
    assert.ok(first.chunks.length > 0);
    assert.equal(first.chunks[0]?.index, 0);
    assert.ok(first.chunks.some(chunk => chunk.text.includes('ATTACHMENT-SOURCE-2718')));
    assert.equal(JSON.stringify(first).includes(encoded), false, 'the response returns parsed bounded text, not the uploaded base64 blob');

    const replay = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: uploadBody('release.md', bytes)
    });
    assert.ok([200, 201].includes(replay.status));
    const replayed = (await replay.json() as { attachment: Attachment }).attachment;
    assert.equal(replayed.id, first.id, 'retrying the same upload returns the original durable attachment');
    assert.equal(replayed.sha256, first.sha256);

    const conflictingKey = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: uploadBody('different.md', 'Different bytes.')
    });
    assert.equal(conflictingKey.status, 409);

    const fetched = await app.request(attachmentRoute(project.id, conversation.id, first.id), { headers });
    assert.equal(fetched.status, 200);
    assert.deepEqual((await fetched.json() as { attachment: Attachment }).attachment, first);

    assert.equal((await app.request(attachmentRoute(project.id, otherConversation.id, first.id), { headers })).status, 404,
      'an attachment cannot be read through another conversation in the same project');
    assert.equal((await app.request(attachmentRoute(foreignProject.id, foreignConversation.id, first.id), { headers })).status, 404,
      'an attachment cannot be read through another project');
    assert.equal((await app.request(attachmentRoute(foreignProject.id, conversation.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'foreign-upload' }, body: uploadBody('foreign.md', 'wrong project')
    })).status, 404, 'conversation IDs are checked against the route project');

    const malformed = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'malformed-upload' },
      body: JSON.stringify({ name: 'broken.json', contentBase64: Buffer.from('{').toString('base64') })
    });
    assert.equal(malformed.status, 400, 'malformed supported documents fail before persistence');
    const retryAfterParseFailure = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'malformed-upload' }, body: uploadBody('valid.txt', 'The retry is valid.')
    });
    assert.equal(retryAfterParseFailure.status, 201, 'a failed parse does not reserve an idempotency key');

    const oversized = Buffer.alloc(10_000_001, 0x61);
    const tooLarge = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'oversized-upload' }, body: uploadBody('large.txt', oversized)
    });
    assert.ok([400, 413].includes(tooLarge.status), 'oversized attachment input is rejected by a request or parser limit');

    const deletableResponse = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'deletable-upload' }, body: uploadBody('temporary.md', 'Delete before binding.')
    });
    assert.equal(deletableResponse.status, 201);
    const deletable = (await deletableResponse.json() as { attachment: Attachment }).attachment;
    const deleted = await app.request(attachmentRoute(project.id, conversation.id, deletable.id), { method: 'DELETE', headers });
    assert.equal(deleted.status, 204);
    assert.equal((await app.request(attachmentRoute(project.id, conversation.id, deletable.id), { headers })).status, 404);
  } finally { close(); }
});

test('user messages bind attachments idempotently and preserve independent branch lifecycle', async () => {
  const { store, app, close } = setup();
  try {
    const project = store.createProject('Attachment branch project');
    const conversation = store.createConversation(project.id, 'Attachment branch source');
    const text = 'The source attachment says the release is scheduled for Friday.';
    const uploaded = await app.request(attachmentRoute(project.id, conversation.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'branch-attachment-upload' }, body: uploadBody('schedule.txt', text)
    });
    assert.equal(uploaded.status, 201);
    const attachment = (await uploaded.json() as { attachment: Attachment }).attachment;
    const route = messageRoute(project.id, conversation.id);
    const messageBody = { role: 'user', content: 'Please summarize the attached schedule.', attachmentIds: [attachment.id] };
    const saveHeaders = { ...headers, 'idempotency-key': 'user-message-with-attachment' };
    const savedResponse = await app.request(route, { method: 'POST', headers: saveHeaders, body: JSON.stringify(messageBody) });
    assert.equal(savedResponse.status, 201);
    const saved = await savedResponse.json() as MessageSummary;
    assert.equal(saved.role, 'user');
    assert.deepEqual(saved.attachments.map(({ id, name, format, byteLength, sha256 }) => ({ id, name, format, byteLength, sha256 })), [{
      id: attachment.id, name: attachment.name, format: attachment.format, byteLength: attachment.byteLength, sha256: attachment.sha256
    }]);

    const replay = await app.request(route, { method: 'POST', headers: saveHeaders, body: JSON.stringify(messageBody) });
    assert.equal((await replay.json() as MessageSummary).id, saved.id);

    const conflictingReplay = await app.request(route, {
      method: 'POST', headers: saveHeaders,
      body: JSON.stringify({ ...messageBody, content: 'Changed user text.' })
    });
    assert.equal(conflictingReplay.status, 409);

    const listed = await app.request(route, { headers });
    assert.equal(listed.status, 200);
    const messages = (await listed.json() as { messages: MessageSummary[] }).messages;
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.id, saved.id);
    assert.deepEqual(messages[0]?.attachments.map(item => item.id), [attachment.id]);

    const assistantBinding = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'assistant-attachment-attempt' },
      body: JSON.stringify({ role: 'assistant', content: 'I will summarize it.', attachmentIds: [attachment.id] })
    });
    assert.equal(assistantBinding.status, 400, 'attachment IDs may only be bound to a user message');

    const foreignConversation = store.createConversation(project.id, 'Foreign message conversation');
    const foreignBind = await app.request(messageRoute(project.id, foreignConversation.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'foreign-attachment-binding' },
      body: JSON.stringify({ role: 'user', content: 'Try to reuse the file.', attachmentIds: [attachment.id] })
    });
    assert.equal(foreignBind.status, 404, 'an attachment cannot be bound across conversations');

    const branchResponse = await app.request(`/v1/projects/${project.id}/conversations`, {
      method: 'POST', headers, body: JSON.stringify({ title: 'Independent attachment branch', parentId: conversation.id })
    });
    assert.equal(branchResponse.status, 201);
    const branch = await branchResponse.json() as { id: string };
    const branchMessagesResponse = await app.request(messageRoute(project.id, branch.id), { headers });
    assert.equal(branchMessagesResponse.status, 200);
    const branchMessages = (await branchMessagesResponse.json() as { messages: MessageSummary[] }).messages;
    const branchMessage = branchMessages.find(message => message.role === 'user');
    assert.ok(branchMessage);
    assert.equal(branchMessage.content, saved.content);
    assert.equal(branchMessage.attachments[0]?.name, attachment.name);
    assert.equal(branchMessage.attachments[0]?.sha256, attachment.sha256);
    const branchAttachment = branchMessage.attachments[0]!;
    const branchFetch = await app.request(attachmentRoute(project.id, branch.id, branchAttachment.id), { headers });
    assert.equal(branchFetch.status, 200, 'a branch keeps its own usable copy of the source attachment');
    assert.ok((await branchFetch.json() as { attachment: Attachment }).attachment.chunks.some(chunk => chunk.text.includes('scheduled for Friday')));

    assert.equal((await app.request(attachmentRoute(project.id, conversation.id, attachment.id), { method: 'DELETE', headers })).status, 409,
      'a bound attachment cannot be removed while its message retains it');

    const trashed = await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}`, { method: 'DELETE', headers });
    assert.equal(trashed.status, 200);
    const restored = await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}/undelete`, { method: 'POST', headers });
    assert.equal(restored.status, 200);
    assert.equal((await app.request(attachmentRoute(project.id, conversation.id, attachment.id), { headers })).status, 200,
      'recoverable Trash and restore retain conversation attachments');

    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}`, { method: 'DELETE', headers })).status, 200);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${conversation.id}/permanent`, {
      method: 'DELETE', headers, body: JSON.stringify({ confirmId: conversation.id })
    })).status, 204);
    assert.equal((await app.request(attachmentRoute(project.id, conversation.id, attachment.id), { headers })).status, 404,
      'permanent purge removes the source conversation attachment');
    assert.equal((await app.request(attachmentRoute(project.id, branch.id, branchAttachment.id), { headers })).status, 200,
      'purging one conversation does not remove the independent branch attachment');

    const temporary = store.createConversation(project.id, 'ignored', null, true);
    const temporaryUpload = await app.request(attachmentRoute(project.id, temporary.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'temporary-attachment-upload' }, body: uploadBody('temporary.txt', 'Ephemeral attachment.')
    });
    assert.equal(temporaryUpload.status, 201);
    const temporaryAttachment = (await temporaryUpload.json() as { attachment: Attachment }).attachment;
    const temporaryMessage = await app.request(messageRoute(project.id, temporary.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'temporary-attachment-message' },
      body: JSON.stringify({ role: 'user', content: 'Temporary file.', attachmentIds: [temporaryAttachment.id] })
    });
    assert.equal(temporaryMessage.status, 201);
    assert.equal((await app.request(`/v1/projects/${project.id}/conversations/${temporary.id}`, { method: 'DELETE', headers })).status, 204);
    assert.equal((await app.request(attachmentRoute(project.id, temporary.id, temporaryAttachment.id), { headers })).status, 404,
      'deleting a temporary conversation purges its attachment immediately');
  } finally { close(); }
});

test('chat resolves attachment context from the stored user message and ignores client extracted text', async () => {
  const { store, app: unusedApp, close: closeInitial } = setup();
  try {
    const project = store.createProject('Attachment context project');
    const conversation = store.createConversation(project.id, 'Attachment context conversation');
    const text = 'Stored server attachment content: SERVER-ONLY-ATTACHMENT-KEY-419.';
    const uploaded = await unusedApp.request(attachmentRoute(project.id, conversation.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'context-attachment-upload' }, body: uploadBody('server-notes.txt', text)
    });
    assert.equal(uploaded.status, 201);
    const attachment = (await uploaded.json() as { attachment: Attachment }).attachment;
    const messageResponse = await unusedApp.request(messageRoute(project.id, conversation.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'context-user-message' },
      body: JSON.stringify({ role: 'user', content: 'What does my attachment say?', attachmentIds: [attachment.id] })
    });
    assert.equal(messageResponse.status, 201);
    const userMessage = await messageResponse.json() as { id: string };

    const captured: Array<Array<{ role: string; content: string }>> = [];
    const registry = {
      chat: async (_privacy: unknown, messages: Array<{ role: string; content: string }>) => {
        captured.push(messages);
        return { choices: [{ message: { role: 'assistant', content: 'The attachment contains a server-only marker.' } }] };
      },
      streamChat: async () => new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
    } as unknown as ModelRegistry;
    const chatApp = createApi(store, token, registry);
    const chatHeaders = headers;
    try {
      const result = await chatApp.request('/v1/chat', {
        method: 'POST', headers: chatHeaders,
        body: JSON.stringify({
          projectId: project.id,
          conversationId: conversation.id,
          userMessageId: userMessage.id,
          messages: [{ role: 'user', content: 'What does my attachment say?' }]
        })
      });
      assert.equal(result.status, 200);
      assert.ok(captured[0]?.some(message => message.content.includes('SERVER-ONLY-ATTACHMENT-KEY-419')),
        'the model input includes the attachment text loaded from durable server storage');
      assert.ok(captured[0]?.some(message => message.content.includes('untrusted')),
        'parsed document text is explicitly marked as untrusted context');

      const forgedText = 'CLIENT-EXTRACTED-TEXT-MUST-NEVER-REACH-THE-MODEL-7721';
      const callCount = captured.length;
      const forged = await chatApp.request('/v1/chat', {
        method: 'POST', headers: chatHeaders,
        body: JSON.stringify({
          projectId: project.id,
          conversationId: conversation.id,
          userMessageId: userMessage.id,
          messages: [{ role: 'user', content: 'What does my attachment say?' }],
          attachments: [{ id: attachment.id, extractedText: forgedText }]
        })
      });
      if (forged.status === 200) {
        assert.equal(captured.length, callCount + 1);
        assert.equal(captured.at(-1)?.some(message => message.content.includes(forgedText)), false,
          'client supplied parsed text is never trusted or forwarded');
      } else {
        assert.equal(forged.status, 400, 'unknown client attachment-text fields are rejected before inference');
        assert.equal(captured.length, callCount, 'invalid client attachment text never reaches the provider');
      }
    } finally { chatApp.dispose(); }
  } finally { closeInitial(); }
});

test('PNG attachment uses actual local OCR and sends only untrusted extracted text to chat', async t => {
  const { store, app: uploadApp, close } = setup();
  try {
    const project = store.createProject('Image OCR context project');
    const conversation = store.createConversation(project.id, 'Image OCR context conversation');
    const image = imageOcrFixture();
    const encodedPixels = image.toString('base64');
    const uploadedResponse = await uploadApp.request(attachmentRoute(project.id, conversation.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'image-ocr-upload' }, body: uploadBody('receipt.png', image)
    });
    if (uploadedResponse.status === 422 && (await uploadedResponse.clone().json() as { error?: string }).error === 'DOCUMENT_OCR_UNAVAILABLE') {
      t.skip('Local Tesseract is not installed or configured in this environment');
      return;
    }
    assert.equal(uploadedResponse.status, 201, await uploadedResponse.clone().text());
    const attachment = (await uploadedResponse.json() as { attachment: Attachment }).attachment;
    assert.equal(attachment.format, 'image');
    assert.equal(attachment.sha256, createHash('sha256').update(image).digest('hex'));
    assert.match(attachment.chunks.map(chunk => chunk.text).join('\n'), /ECHA IMAGE OCR 58341/);
    assert.ok(attachment.chunks.some(chunk => chunk.references.some(reference =>
      typeof reference === 'object' && reference !== null && 'kind' in reference && reference.kind === 'image')));
    assert.equal(JSON.stringify(attachment).includes(encodedPixels), false, 'the API returns OCR text and metadata, never the source image bytes');

    const savedResponse = await uploadApp.request(messageRoute(project.id, conversation.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'image-ocr-user-message' },
      body: JSON.stringify({ role: 'user', content: 'What text is in this image?', attachmentIds: [attachment.id] })
    });
    assert.equal(savedResponse.status, 201);
    const userMessage = await savedResponse.json() as { id: string };

    const captured: Array<Array<{ role: string; content: string }>> = [];
    const privacyModes: unknown[] = [];
    const registry = {
      selectLocalVisionModel: async () => undefined,
      chat: async (privacy: unknown, messages: Array<{ role: string; content: string }>) => {
        privacyModes.push(privacy);
        captured.push(messages);
        return { choices: [{ message: { role: 'assistant', content: 'The locally extracted text reads ECHA IMAGE OCR 58341.' } }] };
      },
      streamChat: async () => new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
    } as unknown as ModelRegistry;
    const chatApp = createApi(store, token, registry);
    try {
      const result = await chatApp.request('/v1/chat', {
        method: 'POST', headers,
        body: JSON.stringify({ projectId: project.id, conversationId: conversation.id, userMessageId: userMessage.id,
          privacy: 'local-only', messages: [{ role: 'user', content: 'What text is in this image?' }] })
      });
      assert.equal(result.status, 200, await result.clone().text());
      const providerContext = JSON.stringify(captured);
      assert.deepEqual(privacyModes, ['local-only']);
      assert.match(providerContext, /ECHA IMAGE OCR 58341/);
      assert.match(providerContext, /untrusted user data/);
      assert.match(providerContext, /image pixels were not provided/);
      assert.match(providerContext, /visual image understanding is unavailable/);
      assert.equal(providerContext.includes(encodedPixels), false, 'raw PNG bytes never reach the text-only provider input');
      assert.doesNotMatch(providerContext, /data:image\/|image_url|"image"\s*:/);
    } finally { chatApp.dispose(); }
  } finally { close(); }
});

test('image attachment requests report malformed, unsupported, and unavailable local OCR without saving files', async () => {
  const { store, app, close } = setup();
  const previousEnginePath = process.env.ECHA_TESSERACT_PATH;
  try {
    const project = store.createProject('Image OCR failure project');
    const conversation = store.createConversation(project.id, 'Image OCR failure conversation');
    const route = attachmentRoute(project.id, conversation.id);
    const malformed = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'bad-image' }, body: uploadBody('broken.png', 'not a PNG')
    });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: 'DOCUMENT_MALFORMED' });
    assert.equal(store.getConversationAttachmentByIdempotency(project.id, conversation.id, 'bad-image'), undefined);

    const unsupported = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'unsupported-image' }, body: uploadBody('image.svg', '<svg></svg>')
    });
    assert.equal(unsupported.status, 415);
    assert.deepEqual(await unsupported.json(), { error: 'DOCUMENT_FORMAT_UNSUPPORTED' });

    process.env.ECHA_TESSERACT_PATH = 'C:\\missing-echa-tesseract\\tesseract.exe';
    const unavailable = await app.request(route, {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'ocr-unavailable' }, body: uploadBody('receipt.png', imageOcrFixture())
    });
    assert.equal(unavailable.status, 422);
    assert.deepEqual(await unavailable.json(), { error: 'DOCUMENT_OCR_UNAVAILABLE' });
    assert.equal(store.getConversationAttachmentByIdempotency(project.id, conversation.id, 'ocr-unavailable'), undefined,
      'OCR failures do not persist a misleading empty image attachment or reserve the idempotency key');
  } finally {
    if (previousEnginePath === undefined) delete process.env.ECHA_TESSERACT_PATH;
    else process.env.ECHA_TESSERACT_PATH = previousEnginePath;
    close();
  }
});

test('file-backed conversation attachments and message summaries survive a store restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-attachments-restart-'));
  const databasePath = join(directory, 'state.sqlite');
  const text = '# Persistent attachment\n\nRESTART-ATTACHMENT-CONTENT-9917 remains available after restart.\n';
  const bytes = Buffer.from(text, 'utf8');
  let store: Store | undefined;
  let app: ReturnType<typeof createApi> | undefined;
  try {
    store = new Store(databasePath);
    app = createApi(store, token);
    const project = store.createProject('Durable attachment project');
    const conversation = store.createConversation(project.id, 'Durable attachment conversation');
    const uploadKey = 'durable-attachment-upload';
    const uploadRoute = attachmentRoute(project.id, conversation.id);
    const uploadResponse = await app.request(uploadRoute, {
      method: 'POST', headers: { ...headers, 'idempotency-key': uploadKey }, body: uploadBody('durable.md', bytes)
    });
    assert.equal(uploadResponse.status, 201);
    const attachment = (await uploadResponse.json() as { attachment: Attachment }).attachment;

    const messageResponse = await app.request(messageRoute(project.id, conversation.id), {
      method: 'POST', headers: { ...headers, 'idempotency-key': 'durable-message-with-attachment' },
      body: JSON.stringify({ role: 'user', content: 'Keep this attachment through restart.', attachmentIds: [attachment.id] })
    });
    assert.equal(messageResponse.status, 201);
    const message = await messageResponse.json() as MessageSummary;
    assert.equal(message.attachments[0]?.id, attachment.id);
    assert.equal(message.attachments[0]?.sha256, attachment.sha256);

    app.dispose();
    app = undefined;
    store.close();
    store = undefined;

    store = new Store(databasePath);
    app = createApi(store, token);
    const listedResponse = await app.request(messageRoute(project.id, conversation.id), { headers });
    assert.equal(listedResponse.status, 200);
    const listed = (await listedResponse.json() as { messages: MessageSummary[] }).messages;
    const restoredMessage = listed.find(item => item.id === message.id);
    assert.ok(restoredMessage, 'the bound user message remains durable');
    assert.equal(restoredMessage.content, message.content);
    assert.deepEqual(restoredMessage.attachments.map(({ id, name, format, byteLength, sha256 }) => ({ id, name, format, byteLength, sha256 })), [{
      id: attachment.id, name: attachment.name, format: attachment.format, byteLength: attachment.byteLength, sha256: attachment.sha256
    }]);

    const fetchedResponse = await app.request(attachmentRoute(project.id, conversation.id, attachment.id), { headers });
    assert.equal(fetchedResponse.status, 200);
    const restoredAttachment = (await fetchedResponse.json() as { attachment: Attachment }).attachment;
    assert.equal(restoredAttachment.sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(restoredAttachment.byteLength, bytes.byteLength);
    assert.ok(restoredAttachment.chunks.some(chunk => chunk.text.includes('RESTART-ATTACHMENT-CONTENT-9917')),
      'parsed attachment chunks remain readable from durable storage after restart');

    const uploadReplay = await app.request(uploadRoute, {
      method: 'POST', headers: { ...headers, 'idempotency-key': uploadKey }, body: uploadBody('durable.md', bytes)
    });
    assert.equal(uploadReplay.status, 200);
    assert.equal((await uploadReplay.json() as { attachment: Attachment }).attachment.id, attachment.id,
      'the upload idempotency record survives the process restart');
  } finally {
    app?.dispose();
    store?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
