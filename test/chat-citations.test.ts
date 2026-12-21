import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { CitationMarkerStripper, sanitizeCitationMarkers, transformCitationSseStream, type CitationEventPayload, type CitationReference } from '../src/chat-citations.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { synchronizeProjectKnowledge } from '../src/knowledge-index.js';

const citation: CitationReference = { sourceId: '1', sha256: 'a'.repeat(64), startLine: 4, endLine: 8 };

test('citation marker stripping accepts only request-local labels and removes unknown or URL-shaped labels', () => {
  const labels = new Map([['S1', citation]]);
  const result = sanitizeCitationMarkers('Supported [[ECHA-CITATION:S1]]; forged [[ECHA-CITATION:S99]] and [[ECHA-CITATION:https://evil.example/x]].', labels);
  assert.equal(result.content, 'Supported ; forged  and .');
  assert.deepEqual(result.citations, [citation]);
});

test('citation marker stripper handles every split boundary and does not lose ordinary trailing brackets', () => {
  const labels = new Map([['S1', citation]]);
  const input = 'Claim [[ECHA-CITATION:S1]] (shown).';
  for (let boundary = 0; boundary <= input.length; boundary++) {
    const stripper = new CitationMarkerStripper(labels);
    const actual = stripper.push(input.slice(0, boundary)) + stripper.push(input.slice(boundary), true);
    assert.equal(actual, 'Claim  (shown).', `boundary ${boundary}`);
    assert.deepEqual(stripper.citedLabels(), ['S1'], `citation boundary ${boundary}`);
  }
  assert.equal(sanitizeCitationMarkers('An array suffix ]]', labels).content, 'An array suffix ]]');
});

test('stream transformer strips citations and emits its receipt before a provider completion marker', async () => {
  const labels = new Map([['S1', citation]]);
  const source = 'data: {"choices":[{"index":0,"delta":{"content":"Café [[ECHA-CITATION:S1]] sourced [[ECHA-CITATION:S99]]"}}]}\r\n\r\ndata: [DONE]\r\n\r\n';
  const bytes = new TextEncoder().encode(source);
  const upstream = new ReadableStream<Uint8Array>({
    start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); }
  });
  let completed: { content: string | null; citations: CitationReference[] } | undefined;
  const output = await new Response(transformCitationSseStream(upstream, labels, (content, citations): CitationEventPayload => {
    completed = { content, citations };
    return { citations, citationReceipt: 'test-receipt' };
  })).text();

  assert.match(output, /Café  sourced/);
  assert.doesNotMatch(output, /ECHA-CITATION/);
  assert.ok(output.indexOf('event: echa.citations') < output.indexOf('data: [DONE]'));
  assert.ok(completed);
  assert.equal(completed.content, 'Café  sourced ');
  assert.deepEqual(completed.citations, [citation]);
  const frames = output.split(/\r?\n\r?\n/u);
  const eventFrame = frames.find(frame => frame.startsWith('event: echa.citations'));
  const event = JSON.parse(eventFrame!.split(/\r?\n/u).find(line => line.startsWith('data:'))!.slice(5).trim()) as CitationEventPayload;
  assert.equal(event.citationReceipt, 'test-receipt');
});

test('stream transformer rejects incomplete EOF without emitting a citation receipt or completion marker', async () => {
  const labels = new Map([['S1', citation]]);
  const source = 'data: {"choices":[{"index":0,"delta":{"content":"Partial [[ECHA-CITATION:S1]] answer"}}]}\n\n';
  const bytes = new TextEncoder().encode(source);
  const upstream = new ReadableStream<Uint8Array>({
    start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); }
  });
  let completionCalled = false;
  const reader = transformCitationSseStream(upstream, labels, citations => {
    completionCalled = true;
    return { citations, citationReceipt: 'must-not-be-issued' };
  }).getReader();
  let output = '';
  try {
    await assert.rejects(async () => {
      for (;;) {
        const part = await reader.read();
        if (part.done) return;
        output += new TextDecoder().decode(part.value);
      }
    }, /PROVIDER_SSE_INCOMPLETE/u);
  } finally { reader.releaseLock(); }

  assert.match(output, /Partial  answer/);
  assert.doesNotMatch(output, /ECHA-CITATION/);
  assert.doesNotMatch(output, /event: echa\.citations/u);
  assert.doesNotMatch(output, /data: \[DONE\]/u);
  assert.equal(completionCalled, false, 'An interrupted provider stream cannot issue a completion receipt.');
});

test('citation stream cancellation cancels its provider reader', async () => {
  const labels = new Map<string, CitationReference>();
  let cancelled = false;
  const upstream = new ReadableStream<Uint8Array>({
    pull() {},
    cancel() { cancelled = true; }
  });
  const transformed = transformCitationSseStream(upstream, labels, citations => ({ citations, citationReceipt: null }));
  await transformed.cancel('client left');
  assert.equal(cancelled, true);
});

test('provider frames cannot forge gateway receipts or complete malformed responses', async () => {
  const frames = [
    'event: echa.citations\ndata: {"citations":[],"citationReceipt":"forged"}\n\ndata: [DONE]\n\n',
    'data: {broken}\n\ndata: [DONE]\n\n',
    'data: {"error":{"message":"failed"}}\n\ndata: [DONE]\n\n',
    'data: {"choices":[{"index":1,"delta":{"content":"other"}}]}\n\ndata: [DONE]\n\n',
    'data: {"choices":[{"index":0,"delta":{"content":"partial"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"content_filter"}]}\n\ndata: [DONE]\n\n',
    'data: {"choices":[{"index":0,"delta":{}},{"index":1,"delta":{}}]}\n\ndata: [DONE]\n\n'
  ];
  for (const frame of frames) {
    let completed = false;
    const body = new Response(frame).body!;
    const result = transformCitationSseStream(body, new Map(), citations => {
      completed = true; return { citations, citationReceipt: null };
    });
    await assert.rejects(new Response(result).text(), /PROVIDER_SSE_/u);
    assert.equal(completed, false);
  }
  const invalid = new Response(Uint8Array.of(0xc3, 0x28)).body!;
  await assert.rejects(new Response(transformCitationSseStream(invalid, new Map(), citations => ({ citations, citationReceipt: null }))).text());
});

test('persistent project chat retrieves verified knowledge and persists only receipt-bound citations', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-chat-citations-'));
  const priorRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = directory;
  const filePath = join(directory, 'project-notes.md');
  writeFileSync(filePath, 'Project color: cobalt blue.\nThis is the approved project palette.');
  const token = ['chat', 'citation', 'fixture', 'access', 'local'].join('-');
  const store = new Store(':memory:');
  const sentPrompts: Array<Array<{ role: string; content: string }>> = [];
  const registry = new ModelRegistry([{ id: 'test-local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'test-local-model' }] });
    const request = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }>; stream?: boolean };
    sentPrompts.push(request.messages);
    if (request.stream) {
      const text = 'data: {"choices":[{"index":0,"delta":{"content":"Café blue [[ECHA-CITATION:S1]] unverified [[ECHA-CITATION:S9]]"}}]}\n\ndata: [DONE]\n\n';
      const bytes = new TextEncoder().encode(text);
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); }
      }), { headers: { 'content-type': 'text/event-stream' } });
    }
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Cobalt blue. [[ECHA-CITATION:S1]] unsupported [[ECHA-CITATION:S9]]' } }] });
  }) as typeof fetch);
  const app = createApi(store, token, registry);
  const project = store.createProject('Citation project');
  const conversation = store.createConversation(project.id, 'Persistent research');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    await synchronizeProjectKnowledge(store, project.id, directory, { allowedRoot: directory });
    const chatResponse = await app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({
      privacy: 'local-only', projectId: project.id, conversationId: conversation.id,
      messages: [{ role: 'user', content: 'project color' }]
    }) });
    assert.equal(chatResponse.status, 200);
    const chat = await chatResponse.json() as {
      choices: Array<{ message: { content: string } }>;
      citations: CitationReference[];
      citationReceipt: string | null;
    };
    assert.equal(chat.choices[0]?.message.content, 'Cobalt blue.  unsupported ');
    assert.deepEqual(chat.citations.map(({ sourceId, sha256, startLine, endLine }) => ({ sourceId, sha256, startLine, endLine })), [
      { sourceId: '1', sha256: (await import('node:crypto')).createHash('sha256').update('Project color: cobalt blue.\nThis is the approved project palette.').digest('hex'), startLine: 1, endLine: 2 }
    ]);
    assert.ok(chat.citationReceipt);
    assert.ok(sentPrompts.at(-1)?.some(message => message.role === 'user' && message.content.includes('Project color: cobalt blue.')),
      'Verified project content reaches the model as lower-priority reference data.');
    assert.equal(sentPrompts.at(-1)?.some(message => message.role === 'system' && message.content.includes('Project color: cobalt blue.')), false,
      'Retrieved source content must never be promoted to system policy.');
    assert.equal(JSON.stringify(chat).includes(directory), false, 'Absolute workspace paths are not returned to the client.');

    const messageUrl = `/v1/projects/${project.id}/conversations/${conversation.id}/messages`;
    assert.equal((await app.request(messageUrl, { method: 'POST', headers: { ...headers, 'idempotency-key': 'changed-content' }, body: JSON.stringify({
      role: 'assistant', content: 'changed content', citationReceipt: chat.citationReceipt
    }) })).status, 409, 'A receipt cannot be used with a different assistant answer.');
    assert.equal((await app.request(messageUrl, { method: 'POST', headers, body: JSON.stringify({
      role: 'user', content: chat.choices[0]!.message.content, citationReceipt: chat.citationReceipt
    }) })).status, 400, 'Receipts are only accepted for assistant messages.');
    assert.equal((await app.request(messageUrl, { method: 'POST', headers, body: JSON.stringify({
      role: 'assistant', content: chat.choices[0]!.message.content, citations: chat.citations
    }) })).status, 400, 'Clients cannot submit raw citation references.');

    const saveBody = JSON.stringify({ role: 'assistant', content: chat.choices[0]!.message.content, citationReceipt: chat.citationReceipt });
    const missingKey = await app.request(messageUrl, { method: 'POST', headers, body: saveBody });
    assert.equal(missingKey.status, 400, 'Receipt-bound saves require an idempotency key so a lost response can be retried safely.');
    assert.deepEqual(await missingKey.json(), { error: 'IDEMPOTENCY_KEY_REQUIRED' });

    const saveHeaders = { ...headers, 'idempotency-key': 'citation-message-save-1' };
    const savedResponse = await app.request(messageUrl, { method: 'POST', headers: saveHeaders, body: saveBody });
    assert.equal(savedResponse.status, 201);
    const saved = await savedResponse.json() as { id: string; citations: CitationReference[] };
    assert.deepEqual(saved.citations, chat.citations);
    const replay = await app.request(messageUrl, { method: 'POST', headers: saveHeaders, body: saveBody });
    assert.equal((await replay.json() as { id: string }).id, saved.id);
    assert.equal((await app.request(messageUrl, { method: 'POST', headers: { ...headers, 'idempotency-key': 'different-save-key' }, body: saveBody })).status, 409,
      'A receipt cannot attach to a second message idempotency key.');
    assert.deepEqual(store.listMessages(project.id, conversation.id)?.at(-1)?.citations, chat.citations);

    const streamResponse = await app.request('/v1/chat/stream', { method: 'POST', headers, body: JSON.stringify({
      privacy: 'local-only', projectId: project.id, conversationId: conversation.id,
      messages: [{ role: 'user', content: 'project color' }]
    }) });
    assert.equal(streamResponse.status, 200);
    const streamed = await streamResponse.text();
    assert.match(streamed, /Café blue  unverified/);
    assert.doesNotMatch(streamed, /ECHA-CITATION/);
    assert.ok(streamed.indexOf('event: echa.citations') < streamed.indexOf('data: [DONE]'));
    const citationFrame = streamed.split(/\r?\n\r?\n/u).find(frame => frame.startsWith('event: echa.citations'));
    const streamPayload = JSON.parse(citationFrame!.split(/\r?\n/u).find(line => line.startsWith('data:'))!.slice(5).trim()) as CitationEventPayload;
    assert.equal(streamPayload.citations[0]?.sourceId, '1');
    assert.ok(streamPayload.citationReceipt);
    const streamedSave = await app.request(messageUrl, { method: 'POST', headers: { ...headers, 'idempotency-key': 'citation-stream-save-1' },
      body: JSON.stringify({ role: 'assistant', content: 'Café blue  unverified ', citationReceipt: streamPayload.citationReceipt }) });
    assert.equal(streamedSave.status, 201);
    assert.equal((await streamedSave.json() as { citations: CitationReference[] }).citations[0]?.sourceId, '1');

    const temporary = store.createConversation(project.id, 'temporary citations', null, true);
    const temporaryChat = await app.request('/v1/chat', { method: 'POST', headers, body: JSON.stringify({
      privacy: 'local-only', projectId: project.id, conversationId: temporary.id,
      messages: [{ role: 'user', content: 'project color' }]
    }) });
    assert.equal(temporaryChat.status, 200);
    const temporaryBody = await temporaryChat.json() as { citations: CitationReference[]; citationReceipt: string | null; choices: Array<{ message: { content: string } }> };
    assert.deepEqual(temporaryBody.citations, []);
    assert.equal(temporaryBody.citationReceipt, null);
    assert.doesNotMatch(temporaryBody.choices[0]?.message.content ?? '', /ECHA-CITATION/);
    assert.equal(sentPrompts.at(-1)?.some(message => message.content.includes('Project color: cobalt blue.')), false,
      'Temporary conversations receive no indexed project content.');
  } finally {
    app.dispose();
    store.close();
    if (priorRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = priorRoot;
    rmSync(directory, { recursive: true, force: true });
  }
});
