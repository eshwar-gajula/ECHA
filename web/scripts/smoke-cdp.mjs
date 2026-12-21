import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync, spawn } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { terminateWindowsProfileProcesses } from '../../dist/cdp.js';
import { parseDocument } from '../../dist/documents.js';
import { cleanupSmokeBrowser } from './smoke-browser-cleanup.mjs';
import { verifyReviewedVoiceTask } from './smoke-reviewed-voice-task.mjs';
import { verifyRemoteNumericWorker } from './smoke-remote-numeric-cdp.mjs';

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = resolve(webDir, '..');
const temp = mkdtempSync(join(tmpdir(), 'echa-web-smoke-'));
const evidenceDir = resolve(process.env.ECHA_CDP_EVIDENCE_DIR ?? (process.argv.includes('--remote-numeric-worker-only')
  ? join(rootDir, '.data', 'cdp-remote-numeric-worker') : process.argv.includes('--research-recheck-metadata-only')
  ? join(rootDir, '.data', 'cdp-research-recheck-metadata') : process.argv.includes('--research-quote-context-only')
  ? join(rootDir, '.data', 'cdp-research-quote-context') : process.argv.includes('--research-numeric-only')
  ? join(rootDir, '.data', 'cdp-research-numeric') : process.argv.includes('--voice-output-lifecycle-only')
  ? join(rootDir, '.data', 'cdp-voice-output-lifecycle') : process.argv.includes('--semantic-memory-race-only')
  ? join(rootDir, '.data', 'cdp-semantic-memory-race') : process.argv.includes('--knowledge-search-draft-only')
  ? join(rootDir, '.data', 'cdp-knowledge-search-draft') : process.argv.includes('--knowledge-background-invalidation-only')
  ? join(rootDir, '.data', 'cdp-knowledge-background-invalidation') : process.argv.includes('--research-local-plan-only')
  ? join(rootDir, '.data', 'cdp-research-local-plan') : process.argv.includes('--new-task-navigation-only')
  ? join(rootDir, '.data', 'cdp-new-task-navigation') : process.argv.includes('--activity-current-work-only')
  ? join(rootDir, '.data', 'cdp-activity-current-work') : process.argv.includes('--home-task-drafts-only')
  ? join(rootDir, '.data', 'cdp-home-task-drafts') : process.argv.includes('--wake-followup-only')
  ? join(rootDir, '.data', 'cdp-wake-followup') : process.argv.includes('--knowledge-refresh-only')
  ? join(rootDir, '.data', 'cdp-knowledge-refresh') : process.argv.includes('--event-cursor-inbox-focus-only')
  ? join(rootDir, '.data', 'cdp-event-cursor-inbox-focus') : process.argv.includes('--activity-stream-recovery-only')
  ? join(rootDir, '.data', 'cdp-activity-stream-recovery') : process.argv.includes('--activity-filter-focus-only')
  ? join(rootDir, '.data', 'cdp-activity-filter-focus') : process.argv.includes('--media-controls-only')
  ? join(rootDir, '.data', 'cdp-media-controls') : process.argv.includes('--research-navigation-only')
  ? join(rootDir, '.data', 'cdp-research-navigation') : process.argv.includes('--skip-link-only')
  ? join(rootDir, '.data', 'cdp-skip-link') : process.argv.includes('--message-copy-only')
  ? join(rootDir, '.data', 'cdp-message-copy') : process.argv.includes('--voice-recovery-only')
  ? join(rootDir, '.data', 'cdp-voice-recovery') : process.argv.includes('--research-citation-audit-only')
  ? join(rootDir, '.data', 'cdp-research-citation-audit') : process.argv.includes('--conversation-drafts-only')
  ? join(rootDir, '.data', 'cdp-conversation-drafts') : process.argv.includes('--diagnostic-traces-only')
  ? join(rootDir, '.data', 'cdp-diagnostic-traces') : join(webDir, 'evidence')));
const workspaceBase = resolve(rootDir, 'workspaces');
const smokeWorkspaceName = `.echa-cdp-smoke-${randomBytes(12).toString('hex')}`;
const smokeWorkspace = join(workspaceBase, smokeWorkspaceName);
const token = randomBytes(32).toString('hex');
const processes = [];
const localServers = [];
let smokeWorkspaceCreated = false;
let cleanupBackgroundDaemon = async () => {};
let cleanupBrowser = async () => {};
let releaseLocalInferenceGate = () => {};
let citationProviderContext = { messageCount: 0, hasFixture: false, hasSourceLabel: false, hasAttachmentContext: false,
  hasImagePayload: false, reasoningEffort: null, model: null, toolNames: [], abortedRequests: 0, retryCalls: {}, recoveryPacketSeen: false,
  hasLatestRetryEvidence: false, synthesisNoTools: false, synthesisParentContextSeen: false,
  synthesisConflictPreserved: false, synthesisSpecialistToolSeen: false };

async function inspectDownloadedPdf(path) {
  const bytes = new Uint8Array(readFileSync(path));
  const loadingTask = getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: false });
  const document = await loadingTask.promise;
  try {
    const pages = [];
    let visiblePixels = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const text = await page.getTextContent();
      pages.push(text.items.map(item => 'str' in item ? item.str : '').join(' '));
      const viewport = page.getViewport({ scale: 1 });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const canvasContext = canvas.getContext('2d');
      await page.render({ canvas, canvasContext, viewport }).promise;
      const pixels = canvasContext.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let index = 0; index < pixels.length; index += 64) {
        if (pixels[index] < 245 || pixels[index + 1] < 245 || pixels[index + 2] < 245) visiblePixels += 1;
      }
    }
    return { text: pages.join('\n'), pageCount: document.numPages, visiblePixels };
  } finally {
    await loadingTask.destroy();
  }
}

function start(command, args, cwd, env = {}) {
  // The isolated knowledge test must not inherit provider credentials or local service configuration.
  const isolatedBackend = (process.argv.includes('--knowledge-refresh-only') || process.argv.includes('--wake-followup-only') || process.argv.includes('--research-local-plan-only') || process.argv.includes('--knowledge-background-invalidation-only') || process.argv.includes('--knowledge-search-draft-only') || process.argv.includes('--semantic-memory-race-only') || process.argv.includes('--voice-output-lifecycle-only')) && args[0] === 'dist/main.js';
  const inherited = isolatedBackend ? Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)'].includes(key.toUpperCase()))) : process.env;
  const child = spawn(command, args, { cwd, env: { ...inherited, ...env }, stdio: 'ignore', windowsHide: true });
  processes.push(child);
  return child;
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise(resolve => server.close(resolve));
  return address.port;
}

async function listenHttp(server) {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return address.port;
}

async function startCitationTestProvider(fixtureMarker, { attachmentOnly = false, reasoningOnly = false, chatCapabilityOnly = false,
  forbiddenImagePayload = '',
  slowEngineering = false, supervisorOnly = false, supervisorConflictOnly = false, supervisorRetryOnly = false,
  supervisorRecoveryOnly = false, supervisorSynthesisOnly = false, browserFormOnly = false, browserLinkOnly = false,
  browserDownloadOnly = false, inboxQuestionOnly = false, inboxFocusOnly = false, developerFilesOnly = false, projectDecisionsOnly = false, projectRepositoryOnly = false } = {}) {
  const browserFormState = { calls: 0, sawApprovedPage: false, valueLeaked: false, destinationLeaked: false,
    sideEffectToolAdvertised: false, expectedValue: '', expectedDestination: '' };
  const browserLinkState = { calls: 0, sawApprovedPage: false, destinationLeaked: false,
    sideEffectToolAdvertised: false, expectedDestination: '' };
  const browserDownloadState = { calls: 0, fileNameLeaked: false, destinationLeaked: false,
    contentLeaked: false, browserToolAdvertised: false, expectedFileName: '', expectedDestination: '', expectedContent: '' };
  const inboxQuestionState = { calls: 0, answerContextSeen: false, requestModels: [], streamModes: [] };
  const developerFilesState = { calls: 0, abortedCalls: 0, requestModels: [] };
  const server = createHttpServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    response.setHeader('content-type', 'application/json');
    if (request.method === 'POST' && pathname === '/api/show') {
      response.writeHead(200);
      response.end(JSON.stringify({ capabilities: ['completion', 'tools'] }));
      return;
    }
    if (request.method === 'GET' && pathname === '/v1/models') {
      response.writeHead(200);
      const data = projectRepositoryOnly
        ? [{ id: 'echa-repository-test-model', object: 'model', capabilities: ['chat', 'tools'] }]
        : browserFormOnly
        ? [{ id: 'echa-browser-form-test-model', object: 'model', capabilities: ['chat', 'tools'] }]
        : browserLinkOnly
        ? [{ id: 'echa-browser-link-test-model', object: 'model', capabilities: ['chat', 'tools'] }]
        : browserDownloadOnly
        ? [{ id: 'echa-browser-download-test-model', object: 'model', capabilities: ['chat', 'tools'] }]
        : inboxQuestionOnly
        ? [{ id: 'echa-inbox-question-test-model', object: 'model', capabilities: ['chat', 'tools'] }]
        : developerFilesOnly
        ? [{ id: 'echa-developer-files-test-model', object: 'model', capabilities: ['chat', 'tools'] }]
        : chatCapabilityOnly
        ? [{ id: 'echa-non-chat-test-model', object: 'model', capabilities: [] }]
        : supervisorOnly || supervisorConflictOnly || supervisorRetryOnly || supervisorRecoveryOnly || supervisorSynthesisOnly
        ? [{ id: 'echa-supervisor-test-model', object: 'model', capabilities: supervisorSynthesisOnly ? ['chat', 'tools', 'structured-output'] : ['chat', 'tools'] }]
        : reasoningOnly
        ? [
            { id: 'echa-reasoning-test-model', object: 'model', capabilities: ['chat', 'reasoning-effort'], reasoningEfforts: ['low', 'high'] },
            { id: 'echa-automatic-test-model', object: 'model', capabilities: ['chat', 'reasoning-effort'] },
            { id: 'echa-legacy-test-model', object: 'model' },
            { id: 'echa-non-chat-test-model', object: 'model', capabilities: ['vision'] }
          ]
        : [{ id: 'echa-citation-test-model', object: 'model' }];
      response.end(JSON.stringify({ data }));
      return;
    }
    if (request.method !== 'POST' || pathname !== '/v1/chat/completions') {
      response.writeHead(404);
      response.end(JSON.stringify({ error: 'NOT_FOUND' }));
      return;
    }
    const chunks = [];
    let bytes = 0;
    request.on('data', chunk => {
      bytes += chunk.byteLength;
      if (bytes > 2_000_000) {
        response.writeHead(413);
        response.end(JSON.stringify({ error: 'REQUEST_TOO_LARGE' }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const serializedMessages = JSON.stringify(Array.isArray(body.messages) ? body.messages : []);
        if (developerFilesOnly) {
          developerFilesState.calls++;
          developerFilesState.requestModels.push(typeof body.model === 'string' ? body.model : null);
          assert.equal(body.model, 'echa-developer-files-test-model', 'The Developer workspace integration fixture uses its explicitly named local test adapter.');
          assert.equal(body.stream, false, 'The bounded Developer task uses the non-streaming Harness tool turn.');
          const toolNames = Array.isArray(body.tools) ? body.tools.flatMap(tool => tool?.function?.name ? [tool.function.name] : []) : [];
          assert.ok(toolNames.includes('task_recordCompletion'), 'The task exposes the normal completion review tool to its model adapter.');
          let recordedAbort = false;
          const recordAbort = () => {
            if (recordedAbort) return;
            recordedAbort = true;
            clearTimeout(delayTimer);
            developerFilesState.abortedCalls++;
          };
          const delayTimer = setTimeout(() => {
            if (response.destroyed) return;
            response.writeHead(200);
            response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'The bounded Developer workspace integration task completed.' } }] }));
          }, 180_000);
          request.on('aborted', recordAbort);
          response.on('close', () => { if (!response.writableEnded) recordAbort(); });
          return;
        }
        if (inboxQuestionOnly) {
          const names = Array.isArray(body.tools) ? body.tools.flatMap(tool => tool?.function?.name ? [tool.function.name] : []) : [];
          inboxQuestionState.calls++;
          inboxQuestionState.requestModels.push(body.model);
          inboxQuestionState.streamModes.push(body.stream);
          assert.equal(body.model, 'echa-inbox-question-test-model', 'The task uses the advertised local integration model.');
          assert.equal(body.stream, false, 'Tool decisions use the bounded non-streaming Harness request.');
          let functionCall;
          if (inboxQuestionState.calls === 1 || inboxQuestionState.calls === 3 || (inboxFocusOnly && inboxQuestionState.calls === 2)) {
            assert.ok(names.includes('task_askUser'), 'The bounded Harness advertises its native clarification action.');
            assert.ok(!serializedMessages.includes('Use the stable release branch only.'), 'The answer is absent before it is supplied.');
            functionCall = { name: 'task_askUser', arguments: JSON.stringify({ question: 'Which release branch should ECHA use?' }) };
          } else if (!inboxFocusOnly && inboxQuestionState.calls === 2) {
            inboxQuestionState.answerContextSeen = serializedMessages.includes('Which release branch should ECHA use?') &&
              serializedMessages.includes('Use the stable release branch only.');
            assert.ok(inboxQuestionState.answerContextSeen, 'Only the resumed task receives its persisted question and answer context.');
            assert.ok(names.includes('task_recordCompletion'), 'The resumed task can request independent completion review.');
            functionCall = { name: 'task_recordCompletion', arguments: JSON.stringify({
              evidence: 'The saved release branch choice was used; independent review is still required.'
            }) };
          } else {
            throw new Error('Inbox clarification smoke received an unexpected model call.');
          }
          response.writeHead(200);
          response.end(JSON.stringify({ id: 'echa-inbox-question-test-response', object: 'chat.completion', created: 1,
            model: 'echa-inbox-question-test-model', choices: [{ index: 0, message: { role: 'assistant', content: null,
              tool_calls: [{ id: `call_${randomBytes(8).toString('hex')}`, type: 'function', function: functionCall }] }, finish_reason: 'tool_calls' }] }));
          return;
        }
        if (browserFormOnly || browserLinkOnly) {
          const state = browserFormOnly ? browserFormState : browserLinkState;
          const resultMarker = browserFormOnly ? 'ECHA_APPROVED_FORM_ACCEPTED' : 'ECHA_APPROVED_LINK_RESULT';
          state.calls++;
          state.sawApprovedPage ||= serializedMessages.includes(resultMarker);
          if ('valueLeaked' in state) state.valueLeaked ||= Boolean(state.expectedValue && serializedMessages.includes(state.expectedValue));
          state.destinationLeaked ||= Boolean(state.expectedDestination && serializedMessages.includes(state.expectedDestination));
          const names = Array.isArray(body.tools) ? body.tools.flatMap(tool => tool?.function?.name ? [tool.function.name] : []) : [];
          state.sideEffectToolAdvertised ||= names.some(name => /submitForm|navigateLink|browser_click|browser_submit/iu.test(name));
          assert.ok(names.includes('browser_readPage'), 'The model receives only the browser read tool for page inspection.');
          assert.ok(names.includes('task_recordCompletion'), 'The model receives the ordinary evidence request tool.');
          const functionCall = state.sawApprovedPage
            ? { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: browserFormOnly
              ? 'The result page confirms the one reviewed local form submission.'
              : 'The reviewed local link opened and its visible result was inspected.' }) }
            : { name: 'browser_readPage', arguments: '{}' };
          const sendActionResponse = () => {
            if (response.destroyed) return;
            response.writeHead(200);
            response.end(JSON.stringify({ id: 'echa-browser-form-test-response', object: 'chat.completion', created: 1,
              model: browserFormOnly ? 'echa-browser-form-test-model' : 'echa-browser-link-test-model', choices: [{ index: 0, message: { role: 'assistant', content: null,
                tool_calls: [{ id: `call_${randomBytes(8).toString('hex')}`, type: 'function', function: functionCall }] }, finish_reason: 'tool_calls' }] }));
          };
          if (browserLinkOnly && state.sawApprovedPage) setTimeout(sendActionResponse, 400);
          else sendActionResponse();
          return;
        }
        if (browserDownloadOnly) {
          const serialized = JSON.stringify(body);
          browserDownloadState.calls++;
          browserDownloadState.destinationLeaked ||= Boolean(browserDownloadState.expectedDestination &&
            serialized.includes(browserDownloadState.expectedDestination));
          browserDownloadState.fileNameLeaked ||= Boolean(browserDownloadState.expectedFileName &&
            serialized.includes(browserDownloadState.expectedFileName));
          browserDownloadState.contentLeaked ||= Boolean(browserDownloadState.expectedContent &&
            serialized.includes(browserDownloadState.expectedContent));
          const names = Array.isArray(body.tools) ? body.tools.flatMap(tool => tool?.function?.name ? [tool.function.name] : []) : [];
          browserDownloadState.browserToolAdvertised ||= names.some(name => /browser|download/iu.test(name));
          assert.deepEqual(names, ['task_recordCompletion'], 'The download flow exposes no browser or file-read tool to the model.');
          response.writeHead(200);
          response.end(JSON.stringify({ id: 'echa-browser-download-test-response', object: 'chat.completion', created: 1,
            model: 'echa-browser-download-test-model', choices: [{ index: 0, message: { role: 'assistant', content: null,
              tool_calls: [{ id: `call_${randomBytes(8).toString('hex')}`, type: 'function', function: {
                name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The exact reviewed local file was prepared for human saving.' })
              } }] }, finish_reason: 'tool_calls' }] }));
          return;
        }
        const hasRetrievedFixture = serializedMessages.includes(fixtureMarker) && serializedMessages.includes('[S1]');
        const retryKind = supervisorRetryOnly
          ? serializedMessages.includes('ECHA_RETRY_TARGET') ? 'target'
            : serializedMessages.includes('ECHA_RETRY_SIBLING') ? 'sibling' : 'unknown'
          : null;
        const retryCalls = { ...citationProviderContext.retryCalls };
        if (retryKind) retryCalls[retryKind] = (retryCalls[retryKind] ?? 0) + 1;
        citationProviderContext = {
          messageCount: Array.isArray(body.messages) ? body.messages.length : 0,
          hasFixture: serializedMessages.includes(fixtureMarker),
          hasSourceLabel: serializedMessages.includes('[S1]'),
          hasAttachmentContext: serializedMessages.includes(fixtureMarker),
          hasImagePayload: Boolean(forbiddenImagePayload) && serializedMessages.includes(forbiddenImagePayload),
          reasoningEffort: typeof body.reasoning_effort === 'string' ? body.reasoning_effort : null,
          model: typeof body.model === 'string' ? body.model : null,
          toolNames: Array.isArray(body.tools) ? body.tools.flatMap(tool => tool?.function?.name ? [tool.function.name] : []) : [],
          abortedRequests: citationProviderContext.abortedRequests,
          retryCalls,
          recoveryPacketSeen: citationProviderContext.recoveryPacketSeen || serializedMessages.includes('Human-approved parent recovery packet'),
          hasLatestRetryEvidence: citationProviderContext.hasLatestRetryEvidence ||
            serializedMessages.includes('Deterministic local test adapter completed the retried bounded task'),
          synthesisNoTools: supervisorSynthesisOnly && body.response_format ? !Array.isArray(body.tools) : citationProviderContext.synthesisNoTools,
          synthesisSpecialistToolSeen: citationProviderContext.synthesisSpecialistToolSeen ||
            (supervisorSynthesisOnly && Array.isArray(body.tools) && body.tools.some(tool => tool?.function?.name === 'task_recordCompletion')),
          synthesisParentContextSeen: citationProviderContext.synthesisParentContextSeen || serializedMessages.includes('Human-reviewed structured synthesis draft'),
          synthesisConflictPreserved: citationProviderContext.synthesisConflictPreserved ||
            (serializedMessages.includes('Human-reviewed structured synthesis draft') && serializedMessages.includes('release.version'))
        };
        if (slowEngineering && body.stream !== true) {
          let recordedAbort = false;
          const recordAbort = () => {
            if (recordedAbort) return;
            recordedAbort = true;
            clearTimeout(delayTimer);
            citationProviderContext.abortedRequests += 1;
          };
          const delayTimer = setTimeout(() => {
            if (response.destroyed) return;
            response.writeHead(200);
            response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Delayed Engineering provider response.' } }] }));
          }, 20_000);
          request.on('aborted', recordAbort);
          response.on('close', () => { if (!response.writableEnded) recordAbort(); });
          return;
        }
        const content = attachmentOnly
          ? citationProviderContext.hasAttachmentContext ? `The saved attachment contains ${fixtureMarker}.` : 'Deterministic attachment test provider response.'
          : hasRetrievedFixture ? `The indexed fixture states ${fixtureMarker}.[[ECHA-CITATION:S1]]` : 'Deterministic citation test provider response.';
        if (supervisorRetryOnly && retryKind === 'target' && retryCalls.target === 1) {
          response.writeHead(400);
          response.end(JSON.stringify({ error: 'DETERMINISTIC_FIRST_ATTEMPT_FAILURE' }));
          return;
        }
        if (supervisorSynthesisOnly && body.response_format) {
          const userContent = Array.isArray(body.messages) ? body.messages.find(message => message?.role === 'user')?.content : '';
          const packetStart = typeof userContent === 'string' ? userContent.lastIndexOf('\n{') : -1;
          assert.ok(packetStart >= 0, 'structured local synthesis input includes its bounded JSON packet');
          const packet = JSON.parse(userContent.slice(packetStart + 1));
          const reportId = packet.children?.[0]?.latestReport?.id;
          assert.ok(reportId, 'synthesis packet includes a current source report ID');
          response.writeHead(200);
          response.end(JSON.stringify({ id: 'echa-synthesis-test-response', object: 'chat.completion', created: 1,
            model: 'echa-supervisor-test-model', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({
              summary: 'Two independently reviewed specialists reported conflicting release values.',
              findings: [{ statement: 'The first specialist reported a candidate release value.', reportIds: [reportId] }],
              unresolvedConflictKeys: [], missingEvidence: ['Check the primary release source.']
            }) }, finish_reason: 'stop' }] }));
          return;
        }
        if (supervisorOnly || supervisorConflictOnly || supervisorRetryOnly || supervisorRecoveryOnly || supervisorSynthesisOnly) {
          if (!citationProviderContext.toolNames.includes('task_recordCompletion')) {
            response.writeHead(400);
            response.end(JSON.stringify({ error: 'EXPECTED_TASK_COMPLETION_TOOL' }));
            return;
          }
          const claimValue = supervisorConflictOnly
            ? serializedMessages.includes('3.2.1') ? '3.2.1' : serializedMessages.includes('3.3.0') ? '3.3.0' : null
            : supervisorRecoveryOnly ? '3.2.1'
              : supervisorSynthesisOnly ? serializedMessages.includes('ECHA_SYNTHESIS_TARGET') ? '3.2.1'
                : serializedMessages.includes('ECHA_SYNTHESIS_SIBLING') ? '3.3.0' : null
              : null;
          if ((supervisorConflictOnly || supervisorSynthesisOnly) && !claimValue) {
            response.writeHead(400);
            response.end(JSON.stringify({ error: 'EXPECTED_CONFLICT_FIXTURE_VALUE' }));
            return;
          }
          const evidence = supervisorRetryOnly && retryKind === 'target' && retryCalls.target > 1
            ? 'Deterministic local test adapter completed the retried bounded task; independent review is still required.'
            : 'Deterministic local test adapter completed the bounded task; independent review is still required.';
          const completion = { evidence,
            claims: claimValue ? [{ key: 'release.version', value: claimValue, support: `Test adapter reported ${claimValue}; this is not source verification.` }] : [] };
          response.writeHead(200);
          response.end(JSON.stringify({ id: 'echa-supervisor-test-response', object: 'chat.completion', created: 1,
            model: 'echa-supervisor-test-model', choices: [{ index: 0, message: { role: 'assistant', content: null,
              tool_calls: [{ id: `call_${randomBytes(8).toString('hex')}`, type: 'function', function: {
                name: 'task_recordCompletion', arguments: JSON.stringify(completion)
              } }] }, finish_reason: 'tool_calls' }] }));
          return;
        }
        if (body.stream === true) {
          response.setHeader('content-type', 'text/event-stream');
          response.writeHead(200);
          response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content } }] })}\n\ndata: [DONE]\n\n`);
          return;
        }
        response.writeHead(200);
        response.end(JSON.stringify({ id: 'echa-citation-test-response', object: 'chat.completion', created: 1,
          model: 'echa-citation-test-model', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
      } catch {
        response.writeHead(400);
        response.end(JSON.stringify({ error: 'INVALID_JSON' }));
      }
    });
  });
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { reject(new Error('Citation test provider did not bind a TCP port.')); return; }
      resolve(address.port);
    });
  });
  localServers.push(server);
  return { server, baseUrl: `http://127.0.0.1:${port}/v1`, browserFormState, browserLinkState, browserDownloadState,
    inboxQuestionState, developerFilesState };
}

async function waitFor(check, label, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const value = await check(); if (value) return value; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`${label} unavailable${last instanceof Error ? `: ${last.message}` : ''}`);
}

async function startLocalOllamaInferenceGate() {
  const ollamaOrigin = 'http://127.0.0.1:11411';
  const state = { requestStarted: false, inferenceCompleted: false, responseReleased: false, model: null, startedAt: null, inference: null };
  let releaseHeldResponse;
  const heldResponseReleased = new Promise(resolve => { releaseHeldResponse = resolve; });
  let nextHold = null;
  let heldNext = null;
  let nextStarted = false;
  const server = createHttpServer(async (request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (!((request.method === 'GET' && ['/v1/models', '/api/tags', '/api/version'].includes(pathname)) ||
          (request.method === 'POST' && ['/v1/chat/completions', '/api/show'].includes(pathname)))) {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end('{"error":"LOCAL_ROUTE_NOT_ALLOWED"}');
      return;
    }
    const chunks = [];
    let bytes = 0;
    try {
      if (request.method === 'POST') {
        for await (const chunk of request) {
          bytes += chunk.byteLength;
          if (bytes > 8_000_000) {
            response.writeHead(413, { 'content-type': 'application/json' });
            response.end('{"error":"REQUEST_TOO_LARGE"}');
            return;
          }
          chunks.push(chunk);
        }
      }
      const requestBody = request.method === 'POST' ? Buffer.concat(chunks) : null;
      let requestMetadata = null;
      if (requestBody) {
        const parsed = JSON.parse(requestBody.toString('utf8'));
        requestMetadata = { model: typeof parsed.model === 'string' ? parsed.model : 'unknown', stream: parsed.stream === true };
      }
      const startedAt = Date.now();
      const isFirstInference = pathname === '/v1/chat/completions' && !state.requestStarted;
      const holdThis = pathname === '/v1/chat/completions' && nextHold && !nextStarted;
      if (holdThis) nextStarted = true;
      if (isFirstInference) {
        state.requestStarted = true;
        state.model = requestMetadata?.model ?? 'unknown';
        state.startedAt = startedAt;
      }
      const upstream = await fetch(`${ollamaOrigin}${request.url}`, {
        method: request.method,
        headers: request.method === 'POST' ? { 'content-type': 'application/json' } : undefined,
        body: requestBody,
        signal: AbortSignal.timeout(180_000)
      });
      let payload = Buffer.from(await upstream.arrayBuffer());
      // Restrict the smoke catalog to the one model under test. Its live
      // metadata is still verified through /api/show before inference.
      if (pathname === '/v1/models' && upstream.ok) {
        const catalog = JSON.parse(payload.toString('utf8'));
        catalog.data = catalog.data.filter(model => model.id === 'qwen2.5:1.5b');
        payload = Buffer.from(JSON.stringify(catalog));
      }
      if (holdThis) await heldNext;
      if (isFirstInference) {
        let responseMetadata = {};
        try {
          const parsed = JSON.parse(payload.toString('utf8'));
          const message = parsed?.choices?.[0]?.message;
          responseMetadata = {
            finishReason: typeof parsed?.choices?.[0]?.finish_reason === 'string' ? parsed.choices[0].finish_reason : null,
            toolNames: Array.isArray(message?.tool_calls)
              ? message.tool_calls.flatMap(call => typeof call?.function?.name === 'string' ? [call.function.name] : [])
              : []
          };
        } catch { /* Record only sanitized response metadata. */ }
        state.inferenceCompleted = true;
        state.inference = { model: state.model, status: upstream.status,
          elapsedMs: Date.now() - state.startedAt, stream: requestMetadata?.stream ?? false, ...responseMetadata };
        if (!state.responseReleased) await heldResponseReleased;
      }
      if (response.destroyed) return;
      response.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
        'cache-control': 'no-store'
      });
      response.end(payload);
    } catch {
      if (response.destroyed) return;
      response.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end('{"error":"LOCAL_OLLAMA_UNAVAILABLE"}');
    }
  });
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { reject(new Error('Local Ollama gate did not bind a TCP port.')); return; }
      resolve(address.port);
    });
  });
  localServers.push(server);
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`, state,
    waitForStart: (timeout = 30_000) => waitFor(() => state.requestStarted ? { model: state.model, startedAt: state.startedAt } : null,
      'real local Ollama inference start', timeout),
    waitForCompletion: (timeout = 180_000) => waitFor(() => state.inferenceCompleted ? state.inference : null,
      'real local Ollama inference through ECHA', timeout),
    release() {
      state.responseReleased = true;
      releaseHeldResponse();
    },
    holdNext() {
      nextStarted = false;
      heldNext = new Promise(resolve => { nextHold = resolve; });
    },
    waitForNext: (timeout = 60_000) => waitFor(() => nextStarted, 'reviewed voice task inference', timeout),
    releaseNext() { nextHold?.(); nextHold = null; }
  };
}

async function stopOwnedProcess(child) {
  if (child.exitCode !== null) return;
  const waitForExit = () => child.exitCode !== null ? Promise.resolve(true) : new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), 5000);
    timer.unref();
    child.once('exit', () => { clearTimeout(timer); resolve(true); });
  });
  child.kill('SIGTERM');
  if (await waitForExit()) return;
  child.kill('SIGKILL');
  if (!await waitForExit()) throw new Error('The isolated ECHA API did not stop.');
}

async function cdpConnect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP WebSocket open timed out after 10 seconds.')), 10_000);
    timer.unref?.();
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', event => { clearTimeout(timer); reject(new Error(`CDP WebSocket connection failed: ${event.message ?? 'unknown error'}`)); }, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const eventHandlers = new Set();
  socket.addEventListener('message', event => {
    const data = JSON.parse(String(event.data));
    if (!data.id) {
      for (const handler of eventHandlers) handler(data.method, data.params ?? {}, data.sessionId);
      return;
    }
    const item = pending.get(data.id);
    if (!item) return;
    pending.delete(data.id);
    if (data.error) item.reject(new Error(`${item.method}: ${data.error.message}`));
    else item.resolve(data.result);
  });
  const rejectPending = reason => {
    for (const [id, item] of pending) {
      pending.delete(id);
      item.reject(new Error(`${item.method}: CDP socket closed before a response (${reason}).`));
    }
  };
  socket.addEventListener('close', event => rejectPending(`close code ${event.code}`));
  socket.addEventListener('error', () => rejectPending('socket error'));
  return {
    onEvent(handler) { eventHandlers.add(handler); return () => eventHandlers.delete(handler); },
    send(method, params = {}, timeoutMs = 10_000, sessionId) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method}: CDP response timed out after ${timeoutMs} ms.`));
        }, timeoutMs);
        timer.unref?.();
        pending.set(id, {
          method,
          resolve(value) { clearTimeout(timer); resolve(value); },
          reject(error) { clearTimeout(timer); reject(error); }
        });
        const message = { id, method, params, ...(sessionId ? { sessionId } : {}) };
        try { socket.send(JSON.stringify(message)); }
        catch (error) {
          pending.delete(id);
          clearTimeout(timer);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },
    close() { socket.close(); }
  };
}

async function main() {
  const production = process.argv.includes('--production');
  const knowledgeRefreshOnly = process.argv.includes('--knowledge-refresh-only');
  const knowledgeBackgroundInvalidationOnly = process.argv.includes('--knowledge-background-invalidation-only');
  const knowledgeSearchDraftOnly = process.argv.includes('--knowledge-search-draft-only');
  const researchLocalPlanOnly = process.argv.includes('--research-local-plan-only');
  const wakeFollowupOnly = process.argv.includes('--wake-followup-only');
  const localVoiceOnly = process.argv.includes('--local-voice-only');
  const voiceRecoveryOnly = process.argv.includes('--voice-recovery-only');
  const messageCopyOnly = process.argv.includes('--message-copy-only');
  const skipLinkOnly = process.argv.includes('--skip-link-only');
  const researchNavigationOnly = process.argv.includes('--research-navigation-only');
  const mediaControlsOnly = process.argv.includes('--media-controls-only');
  const activityFilterFocusOnly = process.argv.includes('--activity-filter-focus-only');
  const activityStreamRecoveryOnly = process.argv.includes('--activity-stream-recovery-only');
  const voiceDuringTaskOnly = process.argv.includes('--voice-during-task-only');
  const spokenTurnOnly = process.argv.includes('--spoken-turn-only');
  const localTtsOnly = process.argv.includes('--local-tts-only');
  const imageVisionOnly = process.argv.includes('--image-vision-only');
  const browserScreenshotOnly = process.argv.includes('--browser-screenshot-only');
  const browserFormOnly = process.argv.includes('--browser-form-only');
  const browserLinkOnly = process.argv.includes('--browser-link-only');
  const browserDownloadOnly = process.argv.includes('--browser-download-only');
  const dotsAgentJourneyOnly = process.argv.includes('--dots-agent-journey-only');
  const eventCursorInboxFocusOnly = process.argv.includes('--event-cursor-inbox-focus-only');
  const inboxQuestionOnly = process.argv.includes('--inbox-questions-only') || process.argv.includes('--activity-current-work-only') || dotsAgentJourneyOnly || process.argv.includes('--project-decisions-only') || eventCursorInboxFocusOnly;
  const developerFilesOnly = process.argv.includes('--developer-files-only');
  const developerInferenceOnly = process.argv.includes('--developer-inference-only');
  const projectContentsOnly = process.argv.includes('--project-contents-only');
  const projectAgentsOnly = process.argv.includes('--project-agents-only');
  const projectPrivacyOnly = process.argv.includes('--project-privacy-only');
  const projectPermissionsOnly = process.argv.includes('--project-permissions-only');
  const projectRepositoryOnly = process.argv.includes('--project-repository-only');
  const projectAttachmentsOnly = process.argv.includes('--project-attachments-only');
  const projectModelPreferenceOnly = process.argv.includes('--project-model-preference-only');
  const projectDecisionsOnly = process.argv.includes('--project-decisions-only');
  const dataControlsOnly = process.argv.includes('--data-controls-only');
  const memoryCorrectionOnly = process.argv.includes('--memory-correction-only');
  const semanticMemoryRaceOnly = process.argv.includes('--semantic-memory-race-only');
  const generativeUiOnly = process.argv.includes('--generative-ui-only');
  const generativeUiLiveOnly = process.argv.includes('--generative-ui-live-only');
  const artifactOnly = process.argv.includes('--artifact-only');
  const artifactVerificationTimingOnly = process.argv.includes('--artifact-verification-timing-only');
  const artifactSecretScanOnly = process.argv.includes('--artifact-secret-scan-only');
  const localSpeechPrivacy = localVoiceOnly || localTtsOnly || voiceDuringTaskOnly || spokenTurnOnly || wakeFollowupOnly;
  const citationOnly = process.argv.includes('--citation-only');
  const attachmentOnly = process.argv.includes('--attachment-only');
  const imageAttachmentOnly = process.argv.includes('--image-attachment-only');
  const attachmentDropOnly = process.argv.includes('--attachment-drop-only');
  const feedbackOnly = process.argv.includes('--feedback-only');
  const reasoningControlsOnly = process.argv.includes('--reasoning-controls-only');
  const chatCapabilityOnly = process.argv.includes('--chat-capability-only');
  const conversationModesOnly = process.argv.includes('--conversation-modes-only');
  const conversationDraftsOnly = process.argv.includes('--conversation-drafts-only');
  const durableResearchReportOnly = process.argv.includes('--durable-research-report-only');
  const researchReportOnly = process.argv.includes('--research-report-only') || durableResearchReportOnly;
  const researchPreviewOnly = process.argv.includes('--research-preview-only');
  const researchNumericOnly = process.argv.includes('--research-numeric-only');
  const researchQuoteContextOnly = process.argv.includes('--research-quote-context-only');
  const researchRecheckMetadataOnly = process.argv.includes('--research-recheck-metadata-only');
  const researchCitationAuditOnly = process.argv.includes('--research-citation-audit-only') || researchReportOnly || researchPreviewOnly || researchNumericOnly || researchQuoteContextOnly || researchRecheckMetadataOnly;
  const supervisorOnly = process.argv.includes('--supervisor-only');
  const supervisorConflictOnly = process.argv.includes('--supervisor-conflict-only');
  const supervisorRetryOnly = process.argv.includes('--supervisor-retry-only');
  const supervisorRecoveryOnly = process.argv.includes('--supervisor-recovery-only');
  const supervisorSynthesisOnly = process.argv.includes('--supervisor-synthesis-only');
  const taskCancelOnly = process.argv.includes('--task-cancel-only');
  const projectsLayoutOnly = process.argv.includes('--projects-layout-only');
  const workspaceFiltersOnly = process.argv.includes('--workspace-filters-only');
  const connectedAppsOnly = process.argv.includes('--connected-apps-only');
  const personalWorkspaceOnly = process.argv.includes('--personal-workspace-only') || developerFilesOnly;
  const personalAgentDaemonInferenceOnly = process.argv.includes('--personal-agent-daemon-inference-only');
  const notificationReceiptOnly = process.argv.includes('--notification-receipt-only');
  const personalAgentsOnly = process.argv.includes('--personal-agents-only') || personalAgentDaemonInferenceOnly || notificationReceiptOnly;
  const codexEngineOnly = process.argv.includes('--codex-engine-only');
  const windowsUiaOnly = process.argv.includes('--windows-uia-only');
  const citationTest = process.argv.includes('--diagnostic-traces-only') || process.argv.includes('--citation-test') || citationOnly || attachmentOnly || imageAttachmentOnly || attachmentDropOnly || reasoningControlsOnly || projectModelPreferenceOnly || chatCapabilityOnly || conversationModesOnly || generativeUiOnly || supervisorOnly || supervisorConflictOnly || supervisorRetryOnly || supervisorRecoveryOnly || supervisorSynthesisOnly || browserFormOnly || browserLinkOnly || browserDownloadOnly || inboxQuestionOnly || developerFilesOnly || projectRepositoryOnly;
  mkdirSync(workspaceBase, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });
  const realRoot = realpathSync(rootDir);
  const realWorkspaceBase = realpathSync(workspaceBase);
  assert.equal(relative(realRoot, realWorkspaceBase).toLowerCase(), 'workspaces', 'CDP fixture workspace must remain inside this repository.');
  mkdirSync(smokeWorkspace);
  smokeWorkspaceCreated = true;
  mkdirSync(join(smokeWorkspace, 'src'), { recursive: true });
  const knowledgeFile = join(smokeWorkspace, 'knowledge-fixture.md');
  writeFileSync(join(smokeWorkspace, 'src', 'index.ts'), 'export const greeting = "ECHA workspace fixture";\n');
  if (developerFilesOnly) {
    writeFileSync(join(smokeWorkspace, 'preview.html'), '<!doctype html><html><body><button onclick="this.textContent=\'Preview clicked\'">Preview ready</button></body></html>');
    const gitFixture = (...args) => execFileSync('git', ['-c', 'core.hooksPath=' + join(smokeWorkspace, 'no-hooks'),
      '-c', 'user.name=ECHA Test', '-c', 'user.email=echa-test@example.invalid', ...args], { cwd: smokeWorkspace, stdio: 'ignore' });
    gitFixture('init');
    writeFileSync(join(smokeWorkspace, 'src', 'index.ts'), 'export const greeting = "Original committed fixture";\n');
    gitFixture('add', '--', 'src/index.ts'); gitFixture('commit', '-m', 'Fixture');
    writeFileSync(join(smokeWorkspace, 'src', 'index.ts'), 'export const greeting = "ECHA workspace fixture";\n');
  }
  writeFileSync(join(smokeWorkspace, '.env'), 'ECHA_FIXTURE_SECRET=not-for-display\n');
  if (projectRepositoryOnly) execFileSync('git', ['init', '--quiet', smokeWorkspace], { stdio: 'ignore' });
  const beforeMarker = `echaindexbefore${randomBytes(6).toString('hex')}`;
  const afterMarker = `echaindexafter${randomBytes(6).toString('hex')}`;
  writeFileSync(knowledgeFile, `The smoke fixture contains ${beforeMarker} for the ECHA project library.\n`);
  const imageAttachmentBytes = imageAttachmentOnly || imageVisionOnly ? (() => {
    const canvas = imageVisionOnly ? createCanvas(512, 512) : createCanvas(1_800, 320);
    const context = canvas.getContext('2d');
    if (imageVisionOnly) {
      context.fillStyle = '#1769aa'; context.fillRect(0, 0, 512, 512);
      context.fillStyle = '#e63946'; context.beginPath(); context.arc(256, 256, 118, 0, Math.PI * 2); context.fill();
      context.fillStyle = '#ffca3a'; context.beginPath(); context.moveTo(90, 90); context.lineTo(170, 90); context.lineTo(130, 160); context.closePath(); context.fill();
    } else {
      context.fillStyle = '#fff'; context.fillRect(0, 0, 1_800, 320);
      context.fillStyle = '#000'; context.font = 'bold 82px Arial'; context.fillText(afterMarker, 40, 210);
    }
    return canvas.toBuffer('image/png');
  })() : null;
  const apiPort = await freePort();
  const webPort = production ? null : await freePort();
  const cdpPort = await freePort();
  const publicVoiceFixture = join(rootDir, '.data', 'echa-local-speech', 'jfk.wav');
  // The browser loops its WAV input. Add a pause so the local VAD can emit
  // a complete phrase before the next loop starts.
  const voiceFixture = wakeFollowupOnly ? join(temp, 'wake-followup.wav') : voiceDuringTaskOnly || spokenTurnOnly ? join(temp, 'speech-with-pause.wav') : publicVoiceFixture;
  if (wakeFollowupOnly) {
    assert.equal(process.platform, 'win32', 'The synthetic wake fixture uses Windows local speech synthesis.');
    // Generate a non-private, offline fixture. The system voice may pronounce ECHA differently.
    const script = [
      'Add-Type -AssemblyName System.Speech',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      '$s.SetOutputToWaveFile($env:ECHA_SMOKE_WAV)',
      '$p = New-Object System.Speech.Synthesis.PromptBuilder',
      '$p.AppendText("Hey Echa")', '$p.AppendBreak([TimeSpan]::FromSeconds(5))',
      '$p.AppendText("Review the report")', '$p.AppendBreak([TimeSpan]::FromSeconds(3))',
      '$s.Speak($p)', '$s.Dispose()'
    ].join('; ');
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { env: { ...process.env, ECHA_SMOKE_WAV: voiceFixture }, stdio: 'ignore', timeout: 30_000 });
  }
  if (voiceDuringTaskOnly || spokenTurnOnly) {
    const input = readFileSync(publicVoiceFixture);
    assert.equal(input.toString('ascii', 0, 4), 'RIFF');
    assert.equal(input.toString('ascii', 8, 12), 'WAVE');
    let format, samples;
    for (let offset = 12; offset + 8 <= input.length;) {
      const tag = input.toString('ascii', offset, offset + 4), size = input.readUInt32LE(offset + 4);
      assert.ok(offset + 8 + size <= input.length, 'WAV chunk must be complete');
      if (tag === 'fmt ') format = input.subarray(offset + 8, offset + 8 + size);
      if (tag === 'data') samples = input.subarray(offset + 8, offset + 8 + size);
      offset += 8 + size + (size % 2);
    }
    assert.ok(format && samples && format.length >= 16 && format.readUInt16LE(0) === 1 &&
      format.readUInt16LE(14) === 16, 'The voice fixture must be 16-bit PCM.');
    const pause = Buffer.alloc(format.readUInt32LE(8) * 2);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0); header.writeUInt32LE(36 + samples.length + pause.length, 4);
    header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16); format.copy(header, 20, 0, 16);
    header.write('data', 36); header.writeUInt32LE(samples.length + pause.length, 40);
    writeFileSync(voiceFixture, Buffer.concat([header, samples, pause]));
  }
  if (localSpeechPrivacy && !existsSync(publicVoiceFixture)) throw new Error('Run `pnpm --dir web exec node scripts/verify-local-stt.mjs` to download the public voice fixture first.');
  const apiOrigin = `http://127.0.0.1:${apiPort}`;
  const webOrigin = production ? apiOrigin : `http://127.0.0.1:${webPort}`;
  let apiEnv;
  let apiProcess;
  cleanupBackgroundDaemon = async () => {
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    try {
      let response;
      try {
        response = await fetch(`${apiOrigin}/v1/system/background-daemon`, {
          method: 'PUT', headers, body: JSON.stringify({ enabled: false })
        });
      } catch {
        if (!apiEnv || !apiProcess) return;
        if (apiProcess.exitCode === null && !apiProcess.killed) await stopOwnedProcess(apiProcess);
        apiProcess = start(process.execPath, ['dist/main.js'], rootDir, apiEnv);
        await waitFor(async () => (await fetch(`${apiOrigin}/health`)).ok, 'ECHA API for daemon cleanup', 10_000);
        response = await fetch(`${apiOrigin}/v1/system/background-daemon`, {
          method: 'PUT', headers, body: JSON.stringify({ enabled: false })
        });
      }
      if (!response.ok) return;
      await waitFor(async () => {
        const status = await (await fetch(`${apiOrigin}/v1/system/background-daemon`, { headers })).json();
        return !status.enabled && !status.running;
      }, 'background daemon cleanup', 8_000).catch(() => {});
    } catch { /* The isolated API may have exited before cleanup. */ }
  };
  const imagePayloadProbe = imageAttachmentBytes ? imageAttachmentBytes.toString('base64').slice(64, 192) : '';
  const citationProvider = citationTest ? await startCitationTestProvider(afterMarker, { attachmentOnly: attachmentOnly || attachmentDropOnly || imageAttachmentOnly,
    forbiddenImagePayload: imagePayloadProbe,
    reasoningOnly: reasoningControlsOnly || projectModelPreferenceOnly, chatCapabilityOnly, slowEngineering: conversationModesOnly, supervisorOnly, supervisorConflictOnly, supervisorRetryOnly,
    supervisorRecoveryOnly, supervisorSynthesisOnly, browserFormOnly, browserLinkOnly, browserDownloadOnly, inboxQuestionOnly, inboxFocusOnly: eventCursorInboxFocusOnly, developerFilesOnly, projectDecisionsOnly, projectRepositoryOnly }) : null;
  const localInferenceGate = voiceDuringTaskOnly ? await startLocalOllamaInferenceGate() : null;
  const researchSearchRequests = [];
  let researchSearchOrigin;
  let semanticEmbeddingOrigin;
  if (semanticMemoryRaceOnly) {
    // Deterministic local protocol fixture for UI lifecycle tests. It does not
    // establish production embedding quality or model inference capability.
    const model = 'echa-smoke-embedding:local';
    const server = createHttpServer(async (request, response) => {
      const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      let body = '';
      for await (const chunk of request) body += chunk;
      response.setHeader('content-type', 'application/json');
      if (path === '/api/tags' && request.method === 'GET') {
        response.end(JSON.stringify({ models: [{ name: model, model, digest: 'a'.repeat(64) }] }));
      } else if (path === '/api/show' && request.method === 'POST') {
        response.end(JSON.stringify({ capabilities: ['embedding'] }));
      } else if (path === '/api/embed' && request.method === 'POST') {
        const input = JSON.parse(body).input;
        response.end(JSON.stringify({ model, embeddings: input.map(() => [1, 0.5, 0.25]) }));
      } else { response.writeHead(404); response.end('{}'); }
    });
    semanticEmbeddingOrigin = `http://127.0.0.1:${await listenHttp(server)}`;
    localServers.push(server);
  }
  if (researchLocalPlanOnly) {
    const server = createHttpServer((request, response) => {
      researchSearchRequests.push({ method: request.method, path: new URL(request.url ?? '/', 'http://127.0.0.1').pathname });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ results: [] }));
    });
    researchSearchOrigin = `http://127.0.0.1:${await listenHttp(server)}`;
    localServers.push(server);
  }
  releaseLocalInferenceGate = () => localInferenceGate?.release();
  apiEnv = { ECHA_API_TOKEN: token, ECHA_DB_PATH: join(temp, 'echa.db'), ECHA_PORT: String(apiPort),
    ...(semanticMemoryRaceOnly ? { ECHA_OLLAMA_EMBEDDING_URL: semanticEmbeddingOrigin, ECHA_OLLAMA_EMBEDDING_MODEL: 'echa-smoke-embedding:local', ECHA_OLLAMA_URL: 'http://127.0.0.1:1/v1', TEMP: temp, TMP: temp } : {}),
    ...(researchLocalPlanOnly ? { ECHA_SEARXNG_ORIGIN: researchSearchOrigin, ECHA_OLLAMA_URL: 'http://127.0.0.1:1/v1', TEMP: temp, TMP: temp } : {}),
    ...(knowledgeRefreshOnly || wakeFollowupOnly || knowledgeBackgroundInvalidationOnly || knowledgeSearchDraftOnly || process.argv.includes('--voice-output-lifecycle-only') ? { ECHA_WORKSPACE_ROOT: smokeWorkspace, ECHA_OLLAMA_URL: 'http://127.0.0.1:1/v1', TEMP: temp, TMP: temp } : {}),
    ...(projectRepositoryOnly ? { ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'echa-repository-test-model': { capabilities: ['chat', 'tools'] } }) } : {}),
    ...(citationProvider ? { ECHA_OLLAMA_URL: citationProvider.baseUrl } : {}),
    ...(browserFormOnly ? { ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'echa-browser-form-test-model': { capabilities: ['chat', 'tools'] } }) } : {}),
    ...(browserLinkOnly ? { ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'echa-browser-link-test-model': { capabilities: ['chat', 'tools'] } }) } : {}),
    ...(browserDownloadOnly ? { ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'echa-browser-download-test-model': { capabilities: ['chat', 'tools'] } }) } : {}),
    ...(inboxQuestionOnly ? { ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'echa-inbox-question-test-model': { capabilities: ['chat', 'tools'] } }) } : {}),
    ...(developerFilesOnly ? { ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'echa-developer-files-test-model': { capabilities: ['chat', 'tools'] } }) } : {}),
    ...(imageVisionOnly ? {
      ECHA_OLLAMA_URL: 'http://127.0.0.1:11411/v1',
      ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'qwen3-vl:2b': { capabilities: ['chat'] } })
    } : {}),
    ...(browserScreenshotOnly ? {
      ECHA_OLLAMA_URL: 'http://127.0.0.1:11411/v1',
      ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'qwen2.5:3b': { capabilities: ['chat', 'tools'] } })
    } : {}),
    ...(artifactOnly ? {
      ECHA_OLLAMA_URL: 'http://127.0.0.1:11411/v1',
      ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'qwen2.5:1.5b': { capabilities: ['chat'] } })
    } : {}),
    ...(localInferenceGate ? {
      ECHA_OLLAMA_URL: localInferenceGate.baseUrl,
      ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'qwen2.5:1.5b': { capabilities: ['chat', 'tools'] } })
    } : {}),
    ...(developerInferenceOnly ? {
      ECHA_OLLAMA_URL: 'http://127.0.0.1:11411/v1',
      ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'qwen2.5:3b': { capabilities: ['chat', 'tools'] } })
    } : {}),
    ...(personalAgentDaemonInferenceOnly ? {
      ECHA_OLLAMA_URL: 'http://127.0.0.1:11411/v1',
      ECHA_LOCAL_MODEL_CAPABILITIES: JSON.stringify({ 'qwen2.5:3b': { capabilities: ['chat', 'tools'] } })
    } : {}) };
  apiProcess = start(process.execPath, ['dist/main.js'], rootDir, apiEnv);
  await waitFor(async () => {
    if (apiProcess.exitCode !== null) throw new Error(`Backend exited with code ${apiProcess.exitCode}`);
    return (await fetch(`${apiOrigin}/health`)).ok;
  }, 'ECHA backend', 60_000);
  if (!production) start(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], webDir,
    { ECHA_API_ORIGIN: apiOrigin });
  await waitFor(async () => (await fetch(webOrigin)).ok, 'Vite web client');

  const browserCandidate = process.env.ECHA_CDP_BROWSER_PATH?.trim() || [
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].find(existsSync);
  if (!browserCandidate || !existsSync(browserCandidate)) throw new Error('No installed Chrome or Edge browser was found; set ECHA_CDP_BROWSER_PATH to a local Chromium executable.');
  const browserExecutable = realpathSync(browserCandidate);
  const profile = join(temp, 'chrome-profile');
  mkdirSync(profile, { recursive: true });
  let browserCdpForCleanup;
  let browserChild;
  // Install cleanup before spawn and CDP discovery, including startup failures.
  cleanupBrowser = () => cleanupSmokeBrowser({ child: browserChild, profile, executable: browserExecutable,
    terminateProfile: terminateWindowsProfileProcesses, closeBrowser: async () => {
      // Closing a socket cannot terminate an unrelated browser if the debugging
      // port was reused. Process termination uses the exact profile predicate.
      browserCdpForCleanup?.close();
    } });
  browserChild = start(browserExecutable, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    ...(localSpeechPrivacy ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${voiceFixture}`] : []),
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, webOrigin
  ], temp);
  // Browser cleanup owns this process and its exact profile, including any
  // replacement process created by Edge. Do not signal it again in the generic loop.
  processes.splice(processes.indexOf(browserChild), 1);
  const tabs = await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${cdpPort}/json`);
    if (!response.ok) return null;
    const pages = await response.json();
    return pages.find(page => page.type === 'page' && page.webSocketDebuggerUrl);
  }, 'Chrome CDP target');
  const browserDetails = await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
    return response.ok ? response.json() : null;
  }, 'Chrome browser CDP target');
  const browserCdp = await cdpConnect(browserDetails.webSocketDebuggerUrl);
  browserCdpForCleanup = browserCdp;
  const cdp = await cdpConnect(tabs.webSocketDebuggerUrl);
  try {
    await browserCdp.send('Browser.grantPermissions', {
      origin: webOrigin,
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite', ...(localSpeechPrivacy ? ['audioCapture'] : [])]
    });
    const runtimeIssues = [];
    const runtimeIssueDetails = [];
    const failedBrowserAssets = [];
    const browserResourceUrls = new Map();
    const browserResponseStatuses = new Map();
    const localTtsAssetRequests = [];
    const speechWorkerSessions = new Set();
    const speechWorkerSetupFailures = [];
    let localTtsFixtureText = '';
    let localSpeechTextLeak = false;
    const voiceApiMutations = [];
    const externalVoiceMutations = [];
    const externalVoiceRequests = [];
    const imageVisionExternalRequests = [];
    const voiceHttpFailures = [];
    const codexEngineApiRequests = [];
    const projectInstructionsApiWrites = [];
    const pluginEnableRequests = [];
    const conversationLifecycleRequests = new Map();
    const conversationLifecycleResponses = [];
    const sandboxHtmlAppRequests = [];
    const sandboxHtmlAppResponses = [];
    const sandboxHtmlAppExternalRequests = [];
    const sandboxFrameEvents = [];
    const sandboxTargetRequestUrls = new Map();
    const sandboxTargetResponseIds = new Set();
    let sandboxHtmlAppSessionId = null;
    let pendingApiPause = null;
    cdp.onEvent((method, params, sessionId) => {
      if (method === 'Page.frameAttached' || method === 'Page.frameDetached' || method === 'Page.frameNavigated' || method === 'Page.frameRequestedNavigation') {
        const frame = params.frame ?? params;
        const frameUrl = String(frame.url ?? params.url ?? '');
        if (frameUrl.includes('/sandbox-apps/')) {
          sandboxFrameEvents.push({ method, frameId: frame.id ?? params.frameId, url: frameUrl.replace(/\/sandbox-apps\/[A-Za-z0-9_-]{43}/u, '/sandbox-apps/[redacted]'), reason: params.reason });
        } else if (method === 'Page.frameDetached' && params.reason) {
          sandboxFrameEvents.push({ method, frameId: params.frameId, reason: params.reason });
        }
      }
      if (method === 'Target.attachedToTarget' && params.sessionId && params.targetInfo?.type === 'worker') {
        speechWorkerSessions.add(params.sessionId);
        void (async () => {
          try { await cdp.send('Network.enable', {}, 10_000, params.sessionId); }
          catch (error) { speechWorkerSetupFailures.push(String(error?.message ?? 'worker network setup failed').slice(0, 180)); }
          finally {
            try { await cdp.send('Runtime.runIfWaitingForDebugger', {}, 10_000, params.sessionId); }
            catch (error) { speechWorkerSetupFailures.push(String(error?.message ?? 'worker release failed').slice(0, 180)); }
          }
        })();
        return;
      }
      if (method === 'Fetch.requestPaused') {
        if (pendingApiPause && String(params.request?.url ?? '').includes(pendingApiPause.urlFragment)) {
          pendingApiPause.requestIds.push(params.requestId);
          pendingApiPause.requests.push(params.request);
        } else {
          void cdp.send('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
        }
        return;
      }
      if (method === 'Runtime.exceptionThrown') {
        runtimeIssues.push('exception');
        const description = String(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text ?? 'page exception')
          .replaceAll(token, '[redacted]').replace(/\/sandbox-apps\/[A-Za-z0-9_-]{43}/gu, '/sandbox-apps/[redacted]').slice(0, 200);
        runtimeIssueDetails.push(`exception: ${description}`);
      }
      if (method === 'Runtime.consoleAPICalled' && ['warning', 'error'].includes(params.type)) {
        runtimeIssues.push(String(params.type));
        const description = String(params.args?.[0]?.description ?? params.args?.[0]?.value ?? 'console issue')
          .replaceAll(token, '[redacted]').replace(/\/sandbox-apps\/[A-Za-z0-9_-]{43}/gu, '/sandbox-apps/[redacted]').slice(0, 200);
        runtimeIssueDetails.push(`${params.type}: ${description}`);
      }
      if (method === 'Network.requestWillBeSent' && typeof params.request?.url === 'string') {
        const requestUrl = new URL(params.request.url);
        const requestKey = sessionId ? `${sessionId}:${params.requestId}` : params.requestId;
        browserResourceUrls.set(requestKey, params.request.url);
        if (requestUrl.origin === apiOrigin && /^\/v1\/projects\/[^/]+\/instructions$/u.test(requestUrl.pathname) && params.request.method === 'PUT') {
          let body = null;
          try { body = JSON.parse(params.request.postData ?? 'null'); } catch { body = null; }
          projectInstructionsApiWrites.push({ projectId: decodeURIComponent(requestUrl.pathname.split('/')[3]),
            revision: body?.revision ?? null, instructionCodePoints: typeof body?.instructions === 'string' ? Array.from(body.instructions).length : null });
        }
        if (requestUrl.pathname === '/v1/sandbox-apps' || /^\/sandbox-apps\/[A-Za-z0-9_-]{43}$/u.test(requestUrl.pathname)) {
          sandboxHtmlAppRequests.push({ kind: requestUrl.pathname === '/v1/sandbox-apps' ? 'create' : 'consume', method: params.request.method,
            type: params.type ?? null, frameId: params.frameId ?? null, sessionId: sessionId ?? null });
        }
        if (requestUrl.hostname === 'example.invalid' && requestUrl.pathname.startsWith('/echa-html-app-')) {
          sandboxHtmlAppExternalRequests.push({ kind: 'request-started', path: requestUrl.pathname });
        }
        const usesNetworkTransport = ['http:', 'https:', 'ws:', 'wss:'].includes(requestUrl.protocol);
        if ((imageVisionOnly || browserScreenshotOnly) && usesNetworkTransport && requestUrl.origin !== apiOrigin) {
          imageVisionExternalRequests.push({ origin: requestUrl.origin, method: params.request.method });
        }
        if (localSpeechPrivacy && usesNetworkTransport && requestUrl.origin !== apiOrigin) {
          externalVoiceRequests.push({ origin: requestUrl.origin, method: params.request.method });
        }
        if (localSpeechPrivacy && usesNetworkTransport && requestUrl.origin !== apiOrigin && !['GET', 'HEAD', 'OPTIONS'].includes(params.request.method)) {
          externalVoiceMutations.push({ origin: requestUrl.origin, method: params.request.method });
        }
        if (requestUrl.origin === apiOrigin && requestUrl.pathname.startsWith('/v1/')) {
          codexEngineApiRequests.push({ path: requestUrl.pathname, method: params.request.method });
          if (localSpeechPrivacy && !['GET', 'HEAD', 'OPTIONS'].includes(params.request.method)) {
            voiceApiMutations.push({ path: requestUrl.pathname, method: params.request.method, hasPostData: Boolean(params.request.postData) });
          }
        }
        if (localTtsOnly && requestUrl.origin === apiOrigin && requestUrl.pathname.startsWith('/v1/system/voice/tts-models/')) {
          localTtsAssetRequests.push({ requestId: requestKey, path: requestUrl.pathname, method: params.request.method, worker: speechWorkerSessions.has(sessionId) });
        }
        if (localTtsOnly && localTtsFixtureText &&
            `${params.request.url}\n${params.request.postData ?? ''}`.includes(localTtsFixtureText)) localSpeechTextLeak = true;
      }
      if (method === 'Network.loadingFailed') {
        const requestKey = sessionId ? `${sessionId}:${params.requestId}` : params.requestId;
        const url = browserResourceUrls.get(requestKey) ?? 'unknown resource';
        if (url.includes('example.invalid/echa-html-app-')) {
          sandboxHtmlAppExternalRequests.push({ kind: 'request-failed', path: new URL(url).pathname, blockedReason: String(params.blockedReason ?? ''),
            errorText: String(params.errorText ?? '') });
        }
        const relativeUrl = (url.startsWith(webOrigin) ? url.slice(webOrigin.length) : url.startsWith('data:') ? 'data:[redacted]' :
          URL.canParse(url) ? new URL(url).pathname : '[untracked resource]')
          .replace(/\/sandbox-apps\/[A-Za-z0-9_-]{43}/u, '/sandbox-apps/[redacted]');
        failedBrowserAssets.push(`${relativeUrl}: ${String(params.errorText ?? 'request failed')} (${String(params.blockedReason ?? '')})`);
      }
      if (method === 'Network.requestWillBeSent' && typeof params.request?.url === 'string' &&
          /\/v1\/projects\/[^/]+\/plugins\/[^/]+\/enable$/.test(new URL(params.request.url).pathname)) {
        pluginEnableRequests.push({ requestId: params.requestId, url: params.request.url, method: params.request.method, postData: params.request.postData ?? '' });
      }
      if (method === 'Network.requestWillBeSent' && typeof params.request?.url === 'string') {
        const url = new URL(params.request.url);
        if (/\/v1\/projects\/[^/]+\/conversations\/[^/]+(?:\/permanent)?$/.test(url.pathname) && ['DELETE', 'POST'].includes(params.request.method)) {
          conversationLifecycleRequests.set(params.requestId, { method: params.request.method, path: url.pathname });
        }
      }
      if (method === 'Network.responseReceived') {
        const requestKey = sessionId ? `${sessionId}:${params.requestId}` : params.requestId;
        browserResponseStatuses.set(requestKey, Number(params.response?.status));
        const responseUrl = browserResourceUrls.get(requestKey);
        if (responseUrl) {
          const responsePath = new URL(responseUrl).pathname;
          if (responsePath === '/v1/sandbox-apps' || /^\/sandbox-apps\/[A-Za-z0-9_-]{43}$/u.test(responsePath)) {
            const headers = params.response?.headers ?? {};
            const csp = Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-security-policy')?.[1];
            sandboxHtmlAppResponses.push({ kind: responsePath === '/v1/sandbox-apps' ? 'create' : 'consume',
              status: Number(params.response?.status), type: params.type ?? null, frameId: params.frameId ?? null,
              csp: typeof csp === 'string' ? csp : '' });
          }
        }
        if (localSpeechPrivacy && Number(params.response?.status) >= 400) {
          const failedUrl = browserResourceUrls.get(requestKey);
          if (failedUrl) {
            const parsed = new URL(failedUrl);
            if (parsed.pathname !== '/favicon.ico') voiceHttpFailures.push(`${parsed.origin}${parsed.pathname} ${params.response.status}`);
          }
        }
        const request = conversationLifecycleRequests.get(params.requestId);
        if (request) conversationLifecycleResponses.push({ ...request, status: params.response?.status });
      }
    });
    browserCdp.onEvent((method, params, sessionId) => {
      if (!sessionId || sessionId !== sandboxHtmlAppSessionId) return;
      if (method === 'Network.requestWillBeSent' && typeof params.request?.url === 'string') {
        sandboxTargetRequestUrls.set(params.requestId, params.request.url);
        const url = new URL(params.request.url);
        if (url.hostname === 'example.invalid' && url.pathname === '/echa-html-app-connect') {
          sandboxHtmlAppExternalRequests.push({ kind: 'request-started', path: url.pathname });
        }
      }
      if (method === 'Network.responseReceived') sandboxTargetResponseIds.add(params.requestId);
      if (method === 'Network.loadingFailed') {
        const url = sandboxTargetRequestUrls.get(params.requestId);
        if (url?.includes('example.invalid/echa-html-app-connect')) {
          sandboxHtmlAppExternalRequests.push({ kind: 'request-failed', path: new URL(url).pathname,
            blockedReason: String(params.blockedReason ?? ''), errorText: String(params.errorText ?? '') });
        }
      }
    });
    if (generativeUiOnly) await browserCdp.send('Target.setDiscoverTargets', { discover: true });
    await cdp.send('Page.enable');
    await cdp.send('DOM.enable');
    await cdp.send('Accessibility.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');
    if (localTtsOnly) await cdp.send('Target.setAutoAttach', {
      autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
      filter: [{ type: 'worker', exclude: false }, { exclude: true }]
    });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    async function evaluate(expression) {
      let result;
      try { result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true }); }
      catch (error) {
        const context = String(expression).replaceAll(token, '[redacted]').slice(0, 240);
        throw new Error(`${error instanceof Error ? error.message : String(error)}; expression=${context}`);
      }
      if (result.exceptionDetails) {
        const detail = String(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'unknown page error')
          .replaceAll(token, '[redacted]').slice(0, 240);
        throw new Error(`Page evaluation failed: ${detail}`);
      }
      return result.result.value;
    }
    async function evaluateAsync(expression) {
      let result;
      try { result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); }
      catch (error) {
        const context = String(expression).replaceAll(token, '[redacted]').slice(0, 240);
        throw new Error(`${error instanceof Error ? error.message : String(error)}; expression=${context}`);
      }
      if (result.exceptionDetails) {
        const detail = String(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'unknown page error')
          .replaceAll(token, '[redacted]').slice(0, 240);
        throw new Error(`Page evaluation failed: ${detail}`);
      }
      return result.result.value;
    }
    async function waitSelector(selector) {
      return waitFor(async () => Boolean(await evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)), selector).catch(async error => {
        const page = await evaluate(`JSON.stringify({ url: location.href, title: document.title, readyState: document.readyState,
          body: document.body?.innerText?.slice(0, 500) ?? null, root: document.querySelector('#root')?.innerHTML?.slice(0, 400) ?? null })`)
          .catch(() => 'page evaluation unavailable');
        throw new Error(`${error instanceof Error ? error.message : String(error)}; page=${page}; runtime=${JSON.stringify(runtimeIssueDetails.slice(-8))}; failedAssets=${JSON.stringify(failedBrowserAssets.slice(-8))}`);
      });
    }
    async function inputNodeId(selector) {
      const document = await cdp.send('DOM.getDocument');
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: document.root.nodeId, selector });
      assert.ok(nodeId, `Missing file input ${selector}`);
      return nodeId;
    }
    async function setFile(selector, filePath) {
      await cdp.send('DOM.setFileInputFiles', { nodeId: await inputNodeId(selector), files: [filePath] });
    }
    async function dragFiles(files, types = ['dragenter', 'dragover', 'drop']) {
      const payload = JSON.stringify(files);
      return JSON.parse(await evaluate(`(() => {
        const target = document.querySelector('.composer-wrap');
        if (!target || !window.DataTransfer || !window.DragEvent || !window.File) return JSON.stringify({ supported: false });
        const transfer = new DataTransfer();
        for (const file of ${payload}) transfer.items.add(new File([file.content], file.name, { type: file.type ?? 'text/plain' }));
        const prevented = {};
        for (const type of ${JSON.stringify(types)}) {
          const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
          target.dispatchEvent(event);
          prevented[type] = event.defaultPrevented;
        }
        return JSON.stringify({ supported: true, types: Array.from(transfer.types), prevented });
      })()`));
    }
    async function accessibleName(selector) {
      const tree = await cdp.send('Accessibility.getPartialAXTree', { nodeId: await inputNodeId(selector), fetchRelatives: false });
      return tree.nodes.find(node => node.role?.value === 'button' || node.role?.value === 'textbox')?.name?.value ??
        tree.nodes.find(node => node.name?.value)?.name?.value ?? '';
    }
    async function focusConversationActionByKeyboard(conversationId, title, actionName) {
      const row = `.conversation-row:has(.conversation-item[data-conversation-id="${conversationId}"])`;
      const nav = `${row} .conversation-item`;
      const more = `${row} .conversation-action-toggle`;
      await evaluate(`document.querySelector(${JSON.stringify(nav)})?.focus()`);
      await press('Tab', 'Tab', 9);
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(more)})`), true,
        'Tab moves from the conversation row to its actions button.');
      assert.equal(await accessibleName(more), `Actions for ${title}`, 'The row actions button has a conversation-specific accessible name.');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(more)})?.getAttribute('aria-expanded')`), 'false');
      await press('Enter', 'Enter', 13);
      const controlsTarget = await evaluate(`(() => {
        const button = document.querySelector(${JSON.stringify(more)});
        const panelId = button?.getAttribute('aria-controls');
        return { expanded: button?.getAttribute('aria-expanded'), targetExists: Boolean(panelId && document.getElementById(panelId)) };
      })()`);
      assert.deepEqual(controlsTarget, { expanded: 'true', targetExists: true }, 'The action disclosure exposes its expanded state and target.');
      await press('Tab', 'Tab', 9);
      const actionNames = await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(`${row} .conversation-action-panel [data-conversation-action]`)}), button => button.getAttribute('data-conversation-action'))`);
      assert.ok(Array.isArray(actionNames) && actionNames.includes(actionName), `The ${actionName} control is present in the action disclosure.`);
      assert.equal(await evaluate(`document.activeElement?.getAttribute('data-conversation-action')`), actionNames[0], 'Keyboard focus enters the action controls in order.');
      for (let index = 0; index < actionNames.indexOf(actionName); index++) await press('Tab', 'Tab', 9);
      const action = `${row} .conversation-action-panel [data-conversation-action=${JSON.stringify(actionName)}]`;
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(action)})`), true,
        `Keyboard focus reaches ${actionName}.`);
      assert.equal(await accessibleName(action), actionName, `${actionName} has an accessible name.`);
      return action;
    }
    async function pauseApiRequest(urlFragment) {
      assert.equal(pendingApiPause, null, 'Only one smoke request can be paused at a time.');
      const pause = { urlFragment, requestIds: [], requests: [] };
      pendingApiPause = pause;
      await cdp.send('Fetch.enable', { patterns: [{ urlPattern: `*${urlFragment}*`, requestStage: 'Request' }] });
      return pause;
    }
    async function continueApiRequest(pause) {
      for (const requestId of pause.requestIds) await cdp.send('Fetch.continueRequest', { requestId });
      pendingApiPause = null;
      await cdp.send('Fetch.disable');
    }
    async function renderedContrast(selector) {
      const colors = await evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return { error: 'element not found' };
        const parse = value => {
          const match = /^rgba?\\(([^)]+)\\)$/.exec(value.trim());
          if (!match) return null;
          const values = match[1].split(',').map(part => Number.parseFloat(part.trim()));
          if (values.length < 3 || values.slice(0, 3).some(channel => !Number.isFinite(channel))) return null;
          return { r: values[0], g: values[1], b: values[2], a: values.length > 3 ? values[3] : 1 };
        };
        const foreground = parse(getComputedStyle(element).color);
        if (!foreground) return { error: 'foreground color could not be parsed' };
        let background = { r: 255, g: 255, b: 255 };
        const ancestors = [];
        for (let node = element; node instanceof Element; node = node.parentElement) ancestors.unshift(node);
        for (const node of ancestors) {
          const layer = parse(getComputedStyle(node).backgroundColor);
          if (!layer) return { error: 'background color could not be parsed' };
          const alpha = Math.min(1, Math.max(0, layer.a));
          background = {
            r: layer.r * alpha + background.r * (1 - alpha),
            g: layer.g * alpha + background.g * (1 - alpha),
            b: layer.b * alpha + background.b * (1 - alpha)
          };
        }
        return { foreground, background };
      })()`);
      assert.ok(!colors.error, `Could not measure rendered contrast for ${selector}: ${colors.error ?? 'unknown error'}`);
      const luminance = color => {
        const linear = value => {
          const channel = value / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
      };
      const foreground = luminance(colors.foreground);
      const background = luminance(colors.background);
      return { ratio: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05), ...colors };
    }
    async function click(selector) {
      await evaluateAsync(`(async () => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return;
        element.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      })()`);
      const document = await cdp.send('DOM.getDocument');
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: document.root.nodeId, selector });
      assert.ok(nodeId, `Missing element ${selector}`);
      let box;
      try { box = await cdp.send('DOM.getBoxModel', { nodeId }); }
      catch (error) {
        const layout = await evaluate(`JSON.stringify({width:innerWidth,display:getComputedStyle(document.querySelector(${JSON.stringify(selector)})).display})`);
        throw new Error(`Cannot click ${selector} (${layout}): ${error.message}`);
      }
      const quad = box.model.content;
      const x = (quad[0] + quad[2] + quad[4] + quad[6]) / 4;
      const y = (quad[1] + quad[3] + quad[5] + quad[7]) / 4;
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    }
    async function ensureChatWorkspace() {
      const navigationVisible = await evaluate(`Boolean(document.querySelector('#workspace-chat')?.getClientRects().length)`);
      if (!navigationVisible) await click('.mobile-nav button:first-child');
      await click('#workspace-chat');
      await waitFor(async () => await evaluate(`document.querySelector('.app-shell')?.dataset.primaryView === 'chat'`), 'Chat workspace navigation');
    }
    async function type(selector, text) { await click(selector); await cdp.send('Input.insertText', { text }); }
    async function press(key, code, windowsVirtualKeyCode, modifiers = 0) {
      const params = { key, code, windowsVirtualKeyCode, modifiers };
      await cdp.send('Input.dispatchKeyEvent', { ...params, type: 'keyDown' });
      if (key === 'Enter' || key === ' ') await cdp.send('Input.dispatchKeyEvent', { ...params, type: 'char', text: key === 'Enter' ? '\r' : ' ' });
      await cdp.send('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
    }
    async function replace(selector, text) {
      if (!text.length) {
        await evaluate(`(() => {
          const input = document.querySelector(${JSON.stringify(selector)});
          if (!(input instanceof HTMLInputElement)) throw new Error('Expected a native input for an empty-value interaction.');
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          if (!setter) throw new Error('Native input value setter unavailable.');
          setter.call(input, '');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
        return;
      }
      await click(selector);
      await press('a', 'KeyA', 65, 2);
      await cdp.send('Input.insertText', { text });
    }
    async function screenshot(path) {
      const result = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      writeFileSync(path, Buffer.from(result.data, 'base64'));
    }

    await waitSelector('#api-token');
    if (eventCursorInboxFocusOnly) {
      await evaluate(`(() => {
        const originalFetch = window.fetch.bind(window);
        const probe = window.__echaCursorProbe = { cursors: [], armed: false, delivered: null };
        window.fetch = async (input, init) => {
          const url = new URL(typeof input === 'string' ? input : input.url ?? String(input), location.href);
          if (!url.pathname.endsWith('/events/stream')) return originalFetch(input, init);
          probe.cursors.push(Number(url.searchParams.get('after')));
          const response = await originalFetch(input, init);
          if (!response.ok || !response.body) return response;
          const reader = response.body.getReader(), decoder = new TextDecoder(), encoder = new TextEncoder();
          let pending = '';
          const body = new ReadableStream({ async pull(controller) {
            while (true) {
              const part = await reader.read();
              if (part.done) { controller.close(); return; }
              pending += decoder.decode(part.value, { stream: true });
              let end;
              while ((end = pending.indexOf('\\n\\n')) >= 0) {
                const frame = pending.slice(0, end + 2); pending = pending.slice(end + 2);
                controller.enqueue(encoder.encode(frame));
                const data = frame.split('\\n').find(line => line.startsWith('data:'))?.slice(5).trim();
                let event; try { event = JSON.parse(data); } catch { /* heartbeat */ }
                if (probe.armed && event?.type === 'task.created') {
                  probe.armed = false; probe.delivered = event.sequence;
                  controller.close(); void reader.cancel().catch(() => {}); return;
                }
              }
              if (controller.desiredSize <= 0) return;
            }
          }, cancel() { return reader.cancel().catch(() => {}); } });
          return new Response(body, { status: response.status, headers: response.headers });
        };
      })()`);
    }
    if (activityStreamRecoveryOnly) {
      await evaluate(`(() => {
        const originalFetch = window.fetch.bind(window);
        window.__echaStreamProbe = { denied: true, attempts: 0 };
        window.fetch = (input, init) => {
          const url = typeof input === 'string' ? input : input.url ?? String(input);
          if (url.includes('/events/stream')) {
            window.__echaStreamProbe.attempts += 1;
            if (window.__echaStreamProbe.denied) return Promise.resolve(new Response('{"error":"FORBIDDEN"}',
              { status: 403, headers: { 'content-type': 'application/json' } }));
          }
          return originalFetch(input, init);
        };
      })()`);
    }
    await type('#api-token', token);
    await click('.unlock-card .primary-button');
    await waitSelector('.sidebar');
    if (process.argv.includes('--new-task-navigation-only')) {
      assert.ok(production, 'Run New task navigation against the production build.');
      await evaluate(`document.querySelector('.new-task-button')?.focus()`);
      assert.equal(await evaluate(`document.activeElement?.classList.contains('new-task-button')`), true);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.app-shell')?.dataset.primaryView === 'home' &&
        document.activeElement?.id === 'project-context-select'`), 'no-project fallback focus');
      assert.equal(await evaluate(`document.querySelector('#home-task-objective')?.disabled`), true, 'Task entry is disabled without a project.');
      assert.equal(await evaluate(`document.querySelector('#project-context-select')?.value`), '');
    }
      await ensureChatWorkspace();
    await click('button[aria-label="Create project"]');
    await waitSelector('#project-name');
    await type('#project-name', 'CDP smoke project');
    await click('form:has(#project-name) button[type="submit"]');
    await waitFor(async () => (await evaluate('document.querySelector(".topbar .eyebrow")?.textContent')) === 'CDP smoke project', 'project creation').catch(async error => {
      const details = await evaluate('JSON.stringify({name: document.querySelector("#project-name")?.value,projects: Array.from(document.querySelectorAll(".project-item")).map(item=>item.textContent),heading:document.querySelector(".topbar .eyebrow")?.textContent,error:document.querySelector("[role=alert]")?.textContent})');
      throw new Error(`${error.message}: ${details}`);
    });
    if (knowledgeSearchDraftOnly) {
      assert.ok(production, 'Run knowledge search draft verification against the production build.');
      await click('#workspace-settings');
      await waitSelector('#workspace-root');
      await replace('#workspace-root', smokeWorkspace);
      await click('.knowledge-actions .primary-button');
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes(${JSON.stringify(smokeWorkspaceName)})`), 'initial local index');
      const results = '.knowledge-results';
      const submit = '.knowledge-search button[type="submit"]';
      await replace('#knowledge-query', beforeMarker.slice(0, 8));
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(results)})?.textContent.includes('No current matches.')`), false, 'Unsubmitted typing has no empty-result claim.');
      await replace('#knowledge-query', beforeMarker);
      await click(submit);
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-result')?.textContent.includes(${JSON.stringify(beforeMarker)}) && document.querySelector('.knowledge-results')?.textContent.includes('1 matching file found.')`), 'first completed search');
      await replace('#knowledge-query', 'unsubmitted draft');
      assert.equal(await evaluate(`document.querySelectorAll('.knowledge-result').length`), 0, 'Editing clears results from the previous query.');
      assert.equal(await evaluate(`document.querySelector('.knowledge-results')?.textContent.includes('No current matches.')`), false, 'Editing does not claim no matches.');
      await evaluate(`(() => {
        const original = window.fetch.bind(window);
        const probe = window.__knowledgeSearchGate = { received: false, released: false, aborted: false, release: null };
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : input.url ?? String(input);
          const response = await original(input, init);
          if (url.includes('/knowledge/search') && !probe.received) {
            probe.received = true;
            init?.signal?.addEventListener('abort', () => { probe.aborted = true; }, { once: true });
            await new Promise(resolve => { probe.release = resolve; });
            probe.released = true;
          }
          return response;
        };
      })()`);
      await replace('#knowledge-query', 'unmatchedfixture' + randomBytes(5).toString('hex'));
      await click(submit);
      await waitFor(async () => await evaluate(`window.__knowledgeSearchGate.received && document.querySelector('.knowledge-results')?.textContent.includes('Searching indexed files')`), 'held search response');
      await replace('#knowledge-query', beforeMarker);
      await waitFor(async () => await evaluate(`window.__knowledgeSearchGate.aborted && !document.querySelector('.knowledge-results')?.textContent.trim()`), 'editing cancels pending search and clears feedback');
      await evaluate(`window.__knowledgeSearchGate.release()`);
      await waitFor(async () => await evaluate(`window.__knowledgeSearchGate.released`), 'late search response released');
      assert.equal(await evaluate(`document.querySelector('.knowledge-results')?.textContent.trim()`), '', 'A late response cannot show stale feedback.');
      await click(submit);
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-result')?.textContent.includes(${JSON.stringify(beforeMarker)})`), 'new submitted search');
      await replace('#knowledge-query', 'unmatchedfixture' + randomBytes(5).toString('hex'));
      await click(submit);
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-results')?.textContent.includes('No current matches.')`), 'completed empty search');
      await replace('#knowledge-query', 'another draft');
      assert.equal(await evaluate(`document.querySelector('.knowledge-results')?.textContent.trim()`), '', 'Empty feedback disappears when the draft changes.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Knowledge search draft production direct-CDP passed: unsubmitted typing has no empty claim, editing clears results and aborts a held search, late responses are fenced, and submitted searches show current results or an empty state.');
      return;
    }
    if (knowledgeBackgroundInvalidationOnly) {
      assert.ok(production, 'Run knowledge invalidation against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/knowledge`;
      await click('#workspace-settings');
      await waitSelector('#workspace-root');
      await replace('#workspace-root', smokeWorkspace);
      await click('.knowledge-actions .primary-button');
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes(${JSON.stringify(smokeWorkspaceName)})`), 'initial local index').catch(async error => {
        throw new Error(`${error.message}: ${await evaluate(`JSON.stringify({root:document.querySelector('#workspace-root')?.value, status:document.querySelector('.knowledge-panel > p[aria-live=polite]')?.textContent, alert:document.querySelector('[role=alert]')?.textContent, notice:document.querySelector('.notice.banner')?.textContent})`)}`);
      });
      const refreshButton = label => `Array.from(document.querySelectorAll('.knowledge-refresh-controls button')).find(button => button.textContent.trim() === ${JSON.stringify(label)})`;
      await waitFor(async () => await evaluate(`Boolean(${refreshButton('Approve background refresh')}) && !(${refreshButton('Approve background refresh')}).disabled`), 'background approval available');
      await evaluate(`(${refreshButton('Approve background refresh')}).focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`Boolean(${refreshButton('Disable background refresh')})`), 'background refresh approved');
      await replace('#knowledge-query', beforeMarker);
      await click('.knowledge-search button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-result')?.textContent.includes(${JSON.stringify(beforeMarker)})`), 'initial displayed search result');
      // Hold the real source response after it has arrived, so the background
      // index update races a pending preview even if local I/O is very fast.
      await evaluate(`(() => {
        const original = window.fetch.bind(window);
        const probe = window.__knowledgePreviewGate = { received: false, released: false, release: null };
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : input.url ?? String(input);
          const response = await original(input, init);
          if (url.includes('/knowledge/sources/')) {
            probe.received = true;
            await new Promise(resolve => { probe.release = resolve; });
            probe.released = true;
          }
          return response;
        };
      })()`);
      await click('.knowledge-result button[data-knowledge-source-open]');
      await waitFor(async () => await evaluate(`window.__knowledgePreviewGate.received && Boolean(document.querySelector('.knowledge-source-loading'))`), 'held source preview');
      const oldStatus = await (await fetch(`${base}/refresh`, { headers })).json();
      assert.equal(oldStatus.enabled, true);
      writeFileSync(knowledgeFile, `Background update ${afterMarker} replaces the previous source.\n`);
      // Production background scans run every 60 seconds. Poll only status and
      // let the scheduler write the new generation and emit the real event.
      await waitFor(async () => {
        const response = await fetch(`${base}/refresh`, { headers });
        return response.ok && (await response.json()).generation !== oldStatus.generation;
      }, 'background index generation change', 95_000);
      await cdp.send('Page.bringToFront');
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel [role=status]')?.textContent.includes('index changed') ||
        Array.from(document.querySelectorAll('.knowledge-panel [role=status]')).some(item => item.textContent.includes('index changed'))`), 'background invalidation notice');
      assert.equal(await evaluate(`document.querySelectorAll('.knowledge-result').length`), 0, 'Old results are removed.');
      assert.equal(await evaluate(`Boolean(document.querySelector('.knowledge-source-loading, .knowledge-source-preview'))`), false, 'Pending preview is removed.');
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'knowledge-query'`), 'focus restored to knowledge search');
      await evaluate(`window.__knowledgePreviewGate.release()`);
      await waitFor(async () => await evaluate(`window.__knowledgePreviewGate.released`), 'held preview released');
      assert.equal(await evaluate(`Boolean(document.querySelector('.knowledge-source-preview'))`), false, 'Late response cannot restore stale preview.');
      await replace('#knowledge-query', afterMarker);
      await click('.knowledge-search button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-result')?.textContent.includes(${JSON.stringify(afterMarker)})`), 'new background-indexed result');
      await click('.knowledge-refresh-controls button');
      await waitFor(async () => await evaluate(`Boolean(${refreshButton('Approve background refresh')})`), 'background refresh disabled');
      assert.equal((await (await fetch(`${base}/refresh`, { headers })).json()).enabled, false);
      assert.deepEqual(runtimeIssues, []);
      console.log('Knowledge background invalidation production direct-CDP passed: real periodic scan removed old results and fenced a delayed source preview, then search returned the new generation.');
      return;
    }
    if (researchLocalPlanOnly) {
      assert.ok(production, 'Run research planning against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}`;
      await click('#workspace-projects');
      await waitSelector('#research-objective');
      await waitFor(async () => await evaluate(`!document.querySelector('#research-objective')?.disabled`), 'local research planning enabled');
      const objective = 'Compare renewable energy storage technologies and grid reliability evidence';
      await type('#research-objective', objective);
      await click('form:has(#research-objective) button[type="submit"]');
      await waitSelector('ul[aria-label="Suggested research queries"]');
      const suggestions = await evaluate(`Array.from(document.querySelectorAll('ul[aria-label="Suggested research queries"] li span')).map(item => item.textContent)`);
      assert.ok(suggestions.length >= 2 && suggestions.length <= 4);
      assert.ok(suggestions[0].includes(objective));
      await evaluate(`Array.from(document.querySelectorAll('ul[aria-label="Suggested research queries"] button')).find(button => button.textContent.trim() === 'Use query 2')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'research-search-query' && Boolean(document.querySelector('#research-search-query')?.value)`), 'selected query focused');
      const selected = await evaluate(`document.querySelector('#research-search-query')?.value`);
      assert.ok(suggestions[1].endsWith(selected));
      await click('form:has(#research-search-query) button[type="submit"]');
      await waitSelector('[role="group"][aria-label="Confirm research search"]');
      assert.ok((await evaluate(`document.querySelector('[aria-label="Confirm research search"]')?.textContent`)).includes(selected));
      assert.deepEqual(researchSearchRequests, [], 'Review must not contact the search service.');
      assert.deepEqual(codexEngineApiRequests.filter(request => /\/research\/search$/u.test(request.path) || /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Review must not dispatch search or inference.');
      await click('[aria-label="Confirm research search"] button:last-child');
      const privacyResponse = await fetch(`${base}/privacy`, { headers });
      assert.equal(privacyResponse.status, 200);
      const privacy = await privacyResponse.json();
      const restricted = await fetch(`${base}/privacy`, { method: 'PUT', headers, body: JSON.stringify({ privacy: 'local-only', revision: privacy.revision }) });
      assert.equal(restricted.status, 200);
      // Reload so the UI reads the persisted privacy policy without relying on a stale query cache.
      await cdp.send('Page.reload');
      await waitSelector('#api-token'); await type('#api-token', token); await click('.unlock-card .primary-button');
      await waitSelector('.sidebar'); await click('#workspace-projects'); await waitSelector('#research-objective');
      await waitFor(async () => await evaluate(`document.body.textContent.includes('Remote fetching requires cloud-assisted project privacy') && !document.querySelector('#research-objective')?.disabled`), 'local-only research controls');
      await type('#research-objective', objective);
      await click('form:has(#research-objective) button[type="submit"]');
      await waitSelector('ul[aria-label="Suggested research queries"]');
      await click('ul[aria-label="Suggested research queries"] button');
      assert.equal(await evaluate(`document.querySelector('#research-search-query')?.value`), objective);
      assert.equal(await evaluate(`document.querySelector('form:has(#research-search-query) button[type="submit"]')?.disabled`), true, 'Local-only cannot review a remote search.');
      const denied = await fetch(`${base}/research/search`, { method: 'POST', headers, body: JSON.stringify({ query: objective, consent: true }) });
      assert.equal(denied.status, 403, 'Backend enforces local-only privacy.');
      assert.deepEqual(researchSearchRequests, [], 'Local-only must not contact the search service.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Research local planning production direct-CDP passed: objective, local suggestions, keyboard query selection, explicit review without search, and local-only privacy enforcement.');
      return;
    }
    if (process.argv.includes('--new-task-navigation-only')) {
      await evaluate(`document.querySelector('.new-task-button')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.app-shell')?.dataset.primaryView === 'home' &&
        document.activeElement?.id === 'home-task-objective'`), 'Home composer keyboard focus');
      const objective = `Preserve draft ${randomBytes(5).toString('hex')}`;
      await cdp.send('Input.insertText', { text: objective });
      await click('#workspace-activity'); await waitSelector('.activity-current-work');
      await evaluate(`document.querySelector('.new-task-button')?.focus()`); await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'home-task-objective' &&
        document.querySelector('#home-task-objective')?.value === ${JSON.stringify(objective)}`), 'return to focused existing draft');
      assert.deepEqual(runtimeIssues, []);
      console.log('New task production direct-CDP passed: keyboard no-project fallback, Home composer focus, and draft retention after navigation.');
      return;
    }
    if (wakeFollowupOnly) {
      assert.ok(production, 'Run wake follow-up verification against the production build.');
      const mutationBaseline = voiceApiMutations.length;
      await evaluate(`Array.from(document.querySelectorAll('.composer-media-capture summary')).find(item => item.textContent === 'Wake phrase settings')?.parentElement?.setAttribute('open', '')`);
      await waitSelector('section[aria-label="Wake phrase listening"]');
      const checkbox = 'section[aria-label="Wake phrase listening"] input[type=checkbox]';
      const control = 'section[aria-label="Wake phrase listening"]';
      assert.equal(await evaluate(`document.querySelector('${checkbox}')?.checked`), false, 'Follow-up starts without consent.');
      await evaluate(`document.querySelector('${checkbox}')?.focus()`);
      await press(' ', 'Space', 32);
      assert.equal(await evaluate(`document.querySelector('${checkbox}')?.checked`), true, 'Keyboard grants follow-up consent.');
      await click(`${control} button`);
      await waitFor(async () => await evaluate(`document.querySelector('${control} [role=status]')?.textContent.includes('Listening locally')`), 'wake capture started', 20_000);
      let outcome = 'waiting';
      try {
        await waitFor(async () => {
          const state = await evaluate(`document.querySelector('${control} [role=status]')?.textContent ?? ''`);
          if (state.includes('Follow-up ready')) { outcome = 'ready'; return true; }
          if (state.includes('Listening stopped') || state.includes('Listening ended')) { outcome = 'unavailable'; return true; }
          return false;
        }, 'local synthetic wake follow-up', 35_000);
      } catch { outcome = 'unrecognized'; }
      const draft = await evaluate(`document.querySelector('#message-draft')?.value ?? ''`);
      if (outcome === 'ready') {
        assert.match(draft, /review the report/iu, 'The follow-up is inserted into the editable draft.');
        assert.equal(await evaluate(`Array.from(document.querySelectorAll('.message.user')).some(item => item.textContent.includes('Review the report'))`), false,
          'A voice transcript must not be sent automatically.');
      } else {
        // Windows synthetic voices can pronounce ECHA differently. Verify the actual
        // consent/cancellation path and report the wake recognition limitation.
        const stop = await evaluate(`document.querySelector('${control} button')?.textContent.includes('Stop listening')`);
        if (stop) await click(`${control} button`);
        await waitFor(async () => await evaluate(`document.querySelector('${control} button')?.textContent.includes('Listen for wake phrase')`), 'wake cancellation');
        assert.equal(draft, '', 'Unrecognized wake audio must not enter the draft.');
      }
      assert.deepEqual(externalVoiceRequests, [], 'Local voice capture must not contact an external endpoint.');
      assert.deepEqual(voiceApiMutations.slice(mutationBaseline), [], 'Voice capture must not upload audio or send a message.');
      console.log(`Wake follow-up production direct-CDP: ${outcome === 'ready' ? 'local wake recognition and unsent draft verified' : 'consent and cancellation verified; synthetic wake recognition was not established'}.`);
      return;
    }
    if (knowledgeRefreshOnly) {
      assert.ok(production, 'Run knowledge refresh verification against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/knowledge`;
      const status = async () => {
        const response = await fetch(`${base}/refresh`, { headers });
        assert.equal(response.status, 200);
        return response.json();
      };
      await click('#workspace-settings');
      await waitSelector('.knowledge-refresh-controls');
      const control = '.knowledge-refresh-controls';
      const button = label => `Array.from(document.querySelectorAll('${control} button')).find(button => button.textContent.trim() === ${JSON.stringify(label)})`;
      await waitFor(async () => await evaluate(`Boolean(${button('Approve background refresh')})`), 'initial refresh approval');
      assert.equal((await status()).enabled, false, 'Refresh starts disabled.');
      assert.equal(await evaluate(`(${button('Approve background refresh')}).disabled`), true, 'Approval requires an indexed folder.');
      await replace('#workspace-root', smokeWorkspace);
      await click('.knowledge-actions .primary-button');
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes(${JSON.stringify(smokeWorkspaceName)}) && Boolean(${button('Approve background refresh')}) && !(${button('Approve background refresh')}).disabled`), 'indexed folder and enabled approval');
      const indexed = await status();
      assert.ok(indexed.generation);
      assert.equal(indexed.enabled, false, 'Manual indexing does not grant background access.');
      await evaluate(`(${button('Approve background refresh')}).focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`Boolean(${button('Disable background refresh')}) && document.querySelector('${control}')?.textContent.includes('Local background refresh approved')`), 'explicit refresh approval');
      assert.equal((await status()).enabled, true);
      writeFileSync(knowledgeFile, `The approved background scan contains ${afterMarker}.\n`);
      // The production scheduler scans every 60 seconds. Verify the real index, without invoking a manual sync.
      await waitFor(async () => {
        const response = await fetch(`${base}/search?q=${encodeURIComponent(afterMarker)}`, { headers });
        if (!response.ok) return false;
        return (await response.json()).results?.some(result => result.path === 'knowledge-fixture.md' && result.excerpt?.includes(afterMarker));
      }, 'periodic local knowledge indexing', 90_000);
      // Chromium can suspend animation frames in a background tab during the 60-second wait.
      await cdp.send('Page.bringToFront');
      await evaluate(`document.querySelector('#workspace-chat')?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('.app-shell')?.dataset.primaryView === 'chat'`), 'chat navigation after scan');
      await evaluate(`document.querySelector('#workspace-settings')?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('${control}')?.textContent.includes('Background refresh is active.')`), 'active refresh status');
      await evaluate(`(${button('Disable background refresh')}).focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('${control}')?.textContent.includes('Background refresh disabled.') && Boolean(${button('Approve background refresh')})`), 'refresh disabled');
      assert.equal((await status()).enabled, false, 'Disabling removes the persisted approval.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Knowledge refresh production direct-CDP passed: explicit keyboard approval, real periodic local indexing, active status, and disable.');
      return;
    }
    if (process.argv.includes('--artifact-switch-recovery-only')) {
      assert.ok(production, 'Run artifact switching recovery against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const project = projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}`;
      const createDocument = async (title, content) => {
        const conversationResponse = await fetch(`${base}/conversations`, { method: 'POST', headers, body: JSON.stringify({ title }) });
        assert.equal(conversationResponse.status, 201);
        const conversation = await conversationResponse.json();
        const messageResponse = await fetch(`${base}/conversations/${encodeURIComponent(conversation.id)}/messages`, {
          method: 'POST', headers, body: JSON.stringify({ role: 'assistant', content })
        });
        assert.equal(messageResponse.status, 201);
        const message = await messageResponse.json();
        const artifactResponse = await fetch(`${base}/artifacts/from-message`, {
          method: 'POST', headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') },
          body: JSON.stringify({ conversationId: conversation.id, messageId: message.id })
        });
        assert.equal(artifactResponse.status, 201);
        return (await artifactResponse.json()).artifact;
      };
      const first = await createDocument('First recovery document', 'First saved document body.');
      const second = await createDocument('Second recovery document', 'Second saved document body.');
      await click('#workspace-artifacts');
      const firstButton = `#artifact-select-${first.id}`;
      const secondButton = `#artifact-select-${second.id}`;
      await waitSelector(firstButton); await waitSelector(secondButton);
      await click(firstButton);
      await waitFor(async () => await evaluate(`document.querySelector('#artifact-document-content')?.value === 'First saved document body.'`), 'first document editor');
      await replace('#artifact-document-content', 'Unsaved recovery draft.');
      await evaluate(`document.querySelector(${JSON.stringify(secondButton)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'artifact-switch-title'`), 'focused discard confirmation');
      assert.equal(await evaluate(`document.querySelector('#artifact-document-content')?.value`), 'Unsaved recovery draft.');
      await press('Escape', 'Escape', 27);
      await waitFor(async () => await evaluate(`document.activeElement?.id === ${JSON.stringify(`artifact-select-${second.id}`)} && !document.querySelector('#artifact-switch-title')`), 'cancel returns focus to document');
      assert.equal(await evaluate(`document.querySelector('#artifact-document-content')?.value`), 'Unsaved recovery draft.');
      await press('Enter', 'Enter', 13);
      await waitSelector('#artifact-switch-title');
      await evaluate(`Array.from(document.querySelectorAll('.artifacts-remove-confirm button')).find(button => button.textContent.trim() === 'Discard draft and switch')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.activeElement?.id === ${JSON.stringify(`artifact-select-${second.id}`)} &&
        document.querySelector('#artifact-document-content')?.value === 'Second saved document body.'`), 'confirmed switch loads second document');
      const saved = await fetch(`${base}/artifacts/${encodeURIComponent(first.id)}`, { headers });
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).artifact.content, 'First saved document body.', 'Discarding a draft never writes it to the saved document.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Artifact switch recovery production direct-CDP passed: confirmation, Escape focus and draft preservation, explicit discard, and saved content integrity.');
      return;
    }
    if (process.argv.includes('--home-task-recovery-only')) {
      assert.ok(production, 'Run Home task recovery against the production build.');
      await click('#workspace-home'); await waitSelector('#home-task-objective');
      const headers = { authorization: `Bearer ${token}` };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const first = projects.find(project => project.name === 'CDP smoke project');
      assert.ok(first);
      const objective = `Recover quick task ${randomBytes(6).toString('hex')}`;
      await type('#home-task-objective', objective);
      const pause = await pauseApiRequest(`/v1/projects/${encodeURIComponent(first.id)}/tasks`);
      await evaluate(`document.querySelector('#home-task-objective')?.focus()`);
      await press('Enter', 'Enter', 13, 2);
      await waitFor(async () => pause.requestIds.length > 0, 'quick task request interception');
      for (const requestId of pause.requestIds) await cdp.send('Fetch.fulfillRequest', {
        requestId, responseCode: 503, responseHeaders: [{ name: 'content-type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify({ error: 'CONTROLLED_FAILURE' })).toString('base64')
      });
      pendingApiPause = null;
      await cdp.send('Fetch.disable');
      await waitFor(async () => await evaluate(`document.querySelector('#home-task-feedback[role="alert"]') &&
        document.activeElement?.id === 'home-task-objective'`), 'failed quick task preserves focus and shows error');
      assert.equal(await evaluate(`document.querySelector('#home-task-objective')?.value`), objective);
      // Commit the actual request, then simulate losing its response in the browser.
      const lost = await pauseApiRequest(`/v1/projects/${encodeURIComponent(first.id)}/tasks`);
      await click('.home-task-composer button[type="submit"]');
      await waitFor(async () => lost.requestIds.length === 1, 'committed quick task request interception');
      const request = lost.requests[0];
      const committed = await fetch(request.url, { method: request.method, headers: request.headers, body: request.postData });
      assert.equal(committed.status, 201, 'The task is saved before its response is lost.');
      const original = await committed.json();
      await cdp.send('Fetch.fulfillRequest', { requestId: lost.requestIds[0], responseCode: 503,
        responseHeaders: [{ name: 'content-type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify({ error: 'CONTROLLED_RESPONSE_LOSS' })).toString('base64') });
      pendingApiPause = null;
      await cdp.send('Fetch.disable');
      await waitFor(async () => await evaluate(`!!document.querySelector('#home-task-feedback[role="alert"]')`), 'lost response feedback');
      await click('.home-task-composer button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('#home-task-feedback[role="status"]')?.textContent.includes('Task created') &&
        document.querySelector('#home-task-objective')?.value === ''`), 'successful quick task retry');
      const tasks = (await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(first.id)}/tasks`, { headers })).json()).tasks;
      assert.equal(tasks.filter(task => task.objective === objective).length, 1, 'Retry creates exactly one real task.');
      assert.equal(tasks.find(task => task.objective === objective)?.id, original.id, 'Retry returns the originally committed task.');
      await type('#home-task-objective', 'Private draft for first project');
      await click('#workspace-projects'); await waitSelector('#new-project-name');
      await type('#new-project-name', 'Home recovery isolation');
      await click('form:has(#new-project-name) button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.projects-current h2')?.textContent === 'Home recovery isolation'`), 'second project selection');
      await click('#workspace-home'); await waitSelector('#home-task-objective');
      assert.equal(await evaluate(`document.querySelector('#home-task-objective')?.value`), '', 'Draft does not leak to another project.');
      await type('#home-task-objective', 'Private draft for second project');
      await evaluate(`(() => { const select = document.querySelector('#project-context-select');
        if (!select) throw new Error('Project selector unavailable');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
        setter.call(select, ${JSON.stringify(first.id)}); select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(first.id)}`), 'first project selection');
      await click('#workspace-home'); await waitSelector('#home-task-objective');
      assert.equal(await evaluate(`document.querySelector('#home-task-objective')?.value`), 'Private draft for first project', 'Returning restores the scoped draft.');
      console.log('Home task recovery production direct-CDP passed: controlled failure, retained draft and focus, committed-response loss, idempotent retry, project isolation and restoration.');
      return;
    }
    if (process.argv.includes('--home-task-drafts-only')) {
      assert.ok(production, 'Run Home task drafts against the production build.');
      await waitFor(async () => await evaluate(`document.querySelector('.brand-button .gateway-status.connected')?.textContent.trim() === 'Connected'`), 'authenticated gateway connection indicator');
      const headers = { authorization: `Bearer ${token}` };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const first = projects.find(project => project.name === 'CDP smoke project');
      assert.ok(first);
      const selectProject = async id => {
        await evaluate(`(() => { const select = document.querySelector('#project-context-select');
          if (!select) throw new Error('Project selector unavailable');
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(id)});
          select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(id)}`), 'project selection');
      };
      const home = async () => { await click('#workspace-home'); await waitSelector('#home-task-objective'); };
      const value = async expected => waitFor(async () => await evaluate(`document.querySelector('#home-task-objective')?.value === ${JSON.stringify(expected)}`), 'scoped draft value');
      const firstDraft = `First private task ${randomBytes(6).toString('hex')}`;
      const secondDraft = `Second private task ${randomBytes(6).toString('hex')}`;
      await home(); await type('#home-task-objective', firstDraft);
      await click('#workspace-projects'); await waitSelector('#new-project-name');
      await home(); await value(firstDraft);
      await click('#workspace-projects'); await waitSelector('#new-project-name');
      await type('#new-project-name', `Home drafts ${randomBytes(6).toString('hex')}`);
      await click('form:has(#new-project-name) button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.projects-current h2')?.textContent.startsWith('Home drafts ')`), 'second project creation');
      const secondId = await evaluate(`document.querySelector('#project-context-select')?.value`);
      assert.ok(secondId && secondId !== first.id);
      await home(); await value(''); await type('#home-task-objective', secondDraft);
      await selectProject(first.id); await value(firstDraft);
      // Finish the first project's real create after switching to the second project.
      const paused = await pauseApiRequest(`/v1/projects/${encodeURIComponent(first.id)}/tasks`);
      await click('.home-task-composer button[type="submit"]');
      await waitFor(async () => paused.requestIds.length === 1, 'first task request interception');
      await selectProject(secondId); await value(secondDraft);
      const request = paused.requests[0];
      const committed = await fetch(request.url, { method: request.method, headers: request.headers, body: request.postData });
      assert.equal(committed.status, 201);
      const body = await committed.text();
      await cdp.send('Fetch.fulfillRequest', { requestId: paused.requestIds[0], responseCode: 201,
        responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(body).toString('base64') });
      pendingApiPause = null; await cdp.send('Fetch.disable');
      await selectProject(first.id); await value('');
      await selectProject(secondId); await value(secondDraft);
      const tasks = (await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(first.id)}/tasks`, { headers })).json()).tasks;
      assert.equal(tasks.filter(task => task.objective === firstDraft).length, 1);
      await click('button[aria-label="Disconnect and clear token"]'); await waitSelector('#api-token');
      assert.equal(await evaluate(`Boolean(document.querySelector('.brand-button .gateway-status'))`), false, 'Disconnected sessions do not show a connected gateway.');
      await type('#api-token', token); await click('.unlock-card .primary-button'); await waitSelector('.sidebar');
      await waitFor(async () => await evaluate(`document.querySelector('.brand-button .gateway-status.connected')?.textContent.trim() === 'Connected'`), 'reconnected gateway indicator');
      await selectProject(secondId); await home(); await value('');
      await selectProject(first.id); await value('');
      assert.deepEqual(runtimeIssues, []);
      console.log('Home task drafts production direct-CDP passed: navigation and project restoration, isolated real create completion, disconnect clearing, and gateway connection indicator.');
      return;
    }
    if (process.argv.includes('--tasks-filter-focus-only')) {
      assert.ok(production, 'Run Tasks filter focus against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
        method: 'POST', headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ objective: 'Filter focus fixture' })
      });
      assert.equal(response.status, 201);
      await click('#workspace-tasks'); await waitSelector('#task-search');
      await type('#task-search', 'Filter focus fixture');
      await waitSelector('.tasks-toolbar button');
      assert.equal(await accessibleName('#task-search'), 'Search tasks');
      await evaluate(`document.querySelector('.tasks-toolbar button')?.focus()`);
      assert.equal(await evaluate(`document.activeElement?.textContent.trim() === 'Clear filters'`), true);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'task-search' &&
        document.querySelector('#task-search')?.value === '' && !document.querySelector('.tasks-toolbar button')`), 'focus after clearing task search');
      await evaluate(`(() => { const select = document.querySelector('.tasks-filter select'); select.value = 'paused';
        select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitSelector('.tasks-toolbar button');
      await evaluate(`document.querySelector('.tasks-toolbar button')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'task-search' &&
        document.querySelector('.tasks-filter select')?.value === 'all' && !document.querySelector('.tasks-toolbar button')`), 'focus after clearing task status');
      assert.deepEqual(runtimeIssues, []);
      console.log('Tasks filter focus production direct-CDP passed: keyboard clearing search and status returns focus to task search.');
      return;
    }
    if (process.argv.includes('--activity-current-work-only')) {
      assert.ok(production, 'Run Activity current work against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const project = projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`;
      const suffix = randomBytes(5).toString('hex');
      const create = async label => {
        const response = await fetch(base, { method: 'POST', headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') },
          body: JSON.stringify({ objective: `${label} ${suffix}` }) });
        assert.equal(response.status, 201);
        return response.json();
      };
      const transition = async (task, state) => {
        const response = await fetch(`${base}/${encodeURIComponent(task.id)}/transition`, { method: 'POST', headers,
          body: JSON.stringify({ revision: task.revision, state }) });
        assert.equal(response.status, 200, `Transition to ${state} succeeds.`);
        return response.json();
      };
      const queued = await create('Queued activity fixture');
      const extra = await create('Additional queued fixture');
      const running = await transition(await create('Running activity fixture'), 'running');
      const verifying = await transition(await transition(await create('Review activity fixture'), 'running'), 'verifying');
      const paused = await transition(await create('Paused activity fixture'), 'paused');
      await click('#workspace-activity');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-current-work h2')?.textContent === 'ECHA is working' &&
        document.querySelector('.activity-current-work .activity-count')?.textContent === '1 running'`), 'connected current-work summary');
      const rows = await evaluate(`Array.from(document.querySelectorAll('.activity-current-list li')).map(row => ({
        title: row.querySelector('h3')?.textContent, state: row.querySelector('.activity-agent-state')?.textContent,
        action: row.querySelector('button')?.getAttribute('aria-label') }))`);
      assert.equal(rows.length, 3);
      assert.equal(rows[0].title, running.objective); assert.equal(rows[0].state, 'Working');
      assert.equal(rows[1].title, verifying.objective); assert.equal(rows[1].state, 'Needs review');
      assert.ok([queued.objective, extra.objective].includes(rows[2].title)); assert.equal(rows[2].state, 'Queued');
      assert.ok(rows.every(row => row.action === `Open task: ${row.title}` && row.title !== paused.objective));
      assert.equal(await evaluate(`document.querySelector('.activity-current-work .activity-current-note')?.textContent.includes('Showing 3 of 4')`), true);
      assert.equal(await evaluate(`Boolean(document.querySelector('#workspace-agents .agent-presence-working'))`), false,
        'A generic running task does not imply a personal agent is working.');
      assert.match(await evaluate(`document.querySelector('#workspace-agents .agent-presence-copy small')?.textContent`), /personal agents? in this project/u);
      await waitFor(async () => await evaluate(`document.querySelector('#workspace-inbox small')?.textContent === '1'`), 'review task attention count');
      assert.equal(await evaluate(`document.querySelector('#workspace-inbox small')?.getAttribute('aria-label')`), '1 item needs attention',
        'Only the verifying task counts, ordinary activity does not.');
      const questionTask = await create('Inbox attention fixture');
      const run = await fetch(`${base}/run-next`, { method: 'POST', headers,
        body: JSON.stringify({ privacy: 'local-only', model: 'echa-inbox-question-test-model', taskId: questionTask.id }) });
      assert.equal(run.status, 200); assert.equal((await run.json()).state, 'waiting');
      await waitFor(async () => await evaluate(`document.querySelector('#workspace-inbox small')?.getAttribute('aria-label') === '2 items need attention' &&
        document.querySelector('#workspace-inbox small')?.textContent === '2'`), 'live Inbox attention count');
      await click('#workspace-inbox');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-inbox-list')?.textContent.includes('Which release branch should ECHA use?')`), 'Inbox question navigation');
      await click('#workspace-activity');
      await waitSelector('.activity-current-list');
      await evaluate(`document.querySelector('.activity-current-list li button')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('#selected-task-title')?.textContent === ${JSON.stringify(running.objective)}`), 'selected running task in Tasks');
      assert.deepEqual(runtimeIssues, []);
      console.log('Activity current work production direct-CDP passed: real task states, priority, three-item bound, accurate labels, paused exclusion and keyboard task navigation.');
      return;
    }
    if (process.argv.includes('--activity-history-focus-only')) {
      assert.ok(production, 'Run Activity history focus against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}`;
      for (let index = 0; index < 55; index++) {
        const response = await fetch(`${base}/tasks`, { method: 'POST',
          headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') },
          body: JSON.stringify({ objective: `History focus fixture ${index}` }) });
        assert.equal(response.status, 201);
      }
      await click('#workspace-activity');
      await waitSelector('.activity-load-older-button');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-event-list')?.dataset.historyPages === '1'`), 'first history page');
      const oldest = await evaluate(`Number(Array.from(document.querySelectorAll('.activity-event')).at(-1)?.dataset.sequence)`);
      assert.ok(Number.isSafeInteger(oldest) && oldest > 0);
      await evaluate(`document.querySelector('.activity-load-older-button')?.focus()`);
      assert.equal(await evaluate(`document.activeElement?.classList.contains('activity-load-older-button')`), true);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.activity-event-list')?.dataset.historyPages === '2'`), 'second history page');
      await waitFor(async () => await evaluate(`document.activeElement?.matches('.activity-event h3') &&
        Number(document.activeElement.closest('.activity-event')?.dataset.sequence) < ${oldest}`), 'focus on first newly loaded event heading');
      const focusedSequence = await evaluate(`Number(document.activeElement?.closest('.activity-event')?.dataset.sequence)`);
      const firstOlder = await evaluate(`Number(Array.from(document.querySelectorAll('.activity-event')).find(item => Number(item.dataset.sequence) < ${oldest})?.dataset.sequence)`);
      assert.equal(focusedSequence, firstOlder);
      assert.deepEqual(runtimeIssues, []);
      console.log('Activity history focus production direct-CDP passed: keyboard loading focuses the first newly displayed older event.');
      return;
    }
    if (process.argv.includes('--task-milestone-only')) {
      assert.ok(production, 'Run the milestone flow against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}`;
      const created = await fetch(`${base}/tasks`, { method: 'POST', headers, body: JSON.stringify({ objective: 'Verify milestone controls' }) });
      assert.equal(created.status, 201);
      const task = await created.json();
      await click('#workspace-tasks');
      const taskRow = `.tasks-list-item[data-task-id="${task.id}"]`;
      await waitSelector(taskRow); await click(taskRow);
      const panel = '.tasks-detail-panel .task-plan';
      await waitSelector(`${panel} summary`);
      await click(`${panel} summary`);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(panel)})?.open === true`), 'open task plan');
      await waitSelector(`${panel} button.text-button`); await click(`${panel} button.text-button`);
      await type(`${panel} input[id$="-objective"]`, 'Inspect milestone');
      await type(`${panel} textarea[id$="-acceptance"]`, 'Review the inspected result');
      const milestone = `${panel} .task-plan-step label:has(input[type="checkbox"])`;
      await waitSelector(milestone);
      const checkbox = `${milestone} input`;
      assert.equal(await accessibleName(checkbox), 'Mark step as a milestone');
      await evaluate(`document.querySelector(${JSON.stringify(checkbox)})?.focus()`);
      await press(' ', 'Space', 32);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(checkbox)})?.checked === true`), 'keyboard milestone selection');
      const parallelInput = `${panel} .task-plan-step input[id$="-parallel"]`;
      await waitSelector(parallelInput);
      assert.equal(await accessibleName(parallelInput), 'Allow parallel read-only execution');
      await evaluate(`document.querySelector(${JSON.stringify(parallelInput)})?.focus()`);
      await press(' ', 'Space', 32);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(parallelInput)})?.checked === true`), 'keyboard parallel selection');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(panel + ' select[id$="-check"]')})?.disabled`), true);
      await click(`${panel} button[type="submit"]`);
      await waitFor(async () => {
        const response = await fetch(`${base}/tasks/${task.id}/plan`, { headers });
        const saved = response.ok ? await response.json() : null;
        return saved?.plan?.steps?.[0]?.milestone === true && saved.plan.steps[0].parallelReadOnly === true;
      }, 'persisted milestone designation');
      const result = await (await fetch(`${base}/tasks/${task.id}/plan`, { headers })).json();
      assert.deepEqual(result.milestones, [{ stepId: result.plan.steps[0].id, state: 'ready', evidence: null }]);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(panel)})?.textContent.includes('0 of 1 milestones reported complete.') &&
        document.querySelector(${JSON.stringify(panel + ' .task-plan-state')})?.textContent === 'Milestone'`), 'visible milestone designation and progress');
      assert.deepEqual(runtimeIssues, []);
      console.log('Task milestone production direct-CDP passed: keyboard selection, persisted designation, accessible label and visible reported progress.');
      return;
    }
    if (eventCursorInboxFocusOnly) {
      assert.ok(production, 'Run cursor and Inbox focus against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}`;
      const createTask = async (objective, key) => {
        const response = await fetch(`${base}/tasks`, { method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: JSON.stringify({ objective }) });
        assert.equal(response.status, 201); return response.json();
      };
      await waitFor(async () => await evaluate('window.__echaCursorProbe.cursors.length === 1'), 'initial event stream');
      await evaluate('window.__echaCursorProbe.armed = true');
      const first = await createTask('First clarification target', 'cursor-focus-first');
      await waitFor(async () => await evaluate('Number.isSafeInteger(window.__echaCursorProbe.delivered)'), 'real task event before disconnect');
      const delivered = await evaluate('window.__echaCursorProbe.delivered');
      await waitFor(async () => await evaluate('window.__echaCursorProbe.cursors.length >= 2'), 'event stream reconnect');
      assert.equal(await evaluate('window.__echaCursorProbe.cursors[1]'), delivered, 'Reconnect resumes after the last delivered sequence.');
      const second = await createTask('Second clarification target', 'cursor-focus-second');
      await click('#workspace-activity');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.activity-event[data-task-id="${second.id}"]'))`), 'post-reconnect Activity event');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(o => o.textContent.includes('echa-inbox-question-test-model'))`), 'local fixture model');
      await evaluate(`(() => { const select = document.querySelector('#model-select'); select.value = Array.from(select.options).find(o => o.textContent.includes('echa-inbox-question-test-model')).value; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      for (const task of [first, second]) {
        const run = await fetch(`${base}/tasks/run-next`, { method: 'POST', headers, body: JSON.stringify({ privacy: 'local-only', model: 'echa-inbox-question-test-model', taskId: task.id }) });
        assert.equal(run.status, 200); assert.equal((await run.json()).state, 'waiting');
      }
      await click('#workspace-home');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.home-review-action')).some(b => b.getAttribute('aria-label')?.includes('Second clarification target'))`), 'second Home decision');
      const action = '.home-review-action[aria-label*="Second clarification target"]';
      await evaluate(`document.querySelector(${JSON.stringify(action)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.activeElement?.matches('textarea') && document.activeElement?.closest('form')?.getAttribute('aria-label')?.includes('Second clarification target')`), 'exact second question answer focus');
      assert.equal(await evaluate(`document.querySelectorAll('.activity-question-form').length`), 2);
      assert.equal(citationProvider.inboxQuestionState.calls, 2, 'Navigation does not submit an answer or run inference.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Production direct-CDP passed: real project events resume from the delivered cursor after a controlled disconnect; Home opens and focuses the exact second Inbox question. Question generation used a deterministic local adapter.');
      return;
    }
    if (researchCitationAuditOnly) {
      assert.ok(production, 'Run research citation auditing against the production build.');
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers: auth })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id, 'The isolated smoke project exists.');
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}`;
      const policy = await (await fetch(`${base}/privacy`, { headers: auth })).json();
      assert.equal(policy.privacy, 'cloud-assisted');
      // Seed immutable, hash-verified snapshots in this smoke run's isolated database.
      // Comparison, preview metadata and audit requests still use the real gateway.
      const fixtures = [
        { url: 'https://example.org/release', title: 'Release source A', text: researchQuoteContextOnly
          ? 'The product is not approved for release.\n' : researchNumericOnly
          ? 'Introductory context.\nLatency is 24 ms.\n' : researchPreviewOnly
          ? 'The release is available.\nThe release includes a new editor.\n' : durableResearchReportOnly
            ? 'The release is available.\nThe deployment approval is still pending.\n' : 'The release is available.\n' },
        { url: 'https://example.net/release', title: 'Release source B', text: researchNumericOnly
          ? 'Latency is 30 ms.\n' : 'The release is not available.\n' }
      ];
      const db = new DatabaseSync(join(temp, 'echa.db'));
      try {
        const insert = db.prepare(`INSERT INTO remote_research_sources
          (project_id,url,title,sha256,content,byte_length,fetched_at,modified_at,published_at,publication_basis)
          VALUES(?,?,?,?,?,?,?,?,?,?)`);
        for (const fixture of fixtures) {
          fixture.sha256 = createHash('sha256').update(fixture.text).digest('hex');
          const result = insert.run(project.id, fixture.url, fixture.title, fixture.sha256, fixture.text,
            Buffer.byteLength(fixture.text), new Date().toISOString(), durableResearchReportOnly ? '2024-02-01T00:00:00.000Z' : null,
            durableResearchReportOnly ? '2024-01-01T00:00:00.000Z' : null, durableResearchReportOnly ? 'article-jsonld' : 'unknown');
          fixture.sourceId = String(result.lastInsertRowid);
        }
      } finally { db.close(); }
      const reference = { sourceId: fixtures[0].sourceId, sha256: fixtures[0].sha256, startLine: 1, endLine: 1 };
      const claim = durableResearchReportOnly ? fixtures[0].text.split('\n')[0] : fixtures[0].text.trim();
      const auditUrl = `${base}/research/citation-audit`;
      const payload = { claims: [{ claim, quote: claim, citation: reference }] };
      assert.equal((await fetch(auditUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })).status, 401);
      const other = await fetch(`${apiOrigin}/v1/projects`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Citation isolation project' }) });
      assert.equal(other.status, 201);
      const otherProject = await other.json();
      const isolated = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(otherProject.id)}/research/citation-audit`, {
        method: 'POST', headers: auth, body: JSON.stringify(payload) });
      assert.equal(isolated.status, 200);
      assert.equal((await isolated.json()).results[0].status, 'source-unavailable', 'Other projects cannot audit the source.');
      await click('#workspace-projects');
      await waitSelector('#project-context-select');
      assert.equal(await evaluate('document.querySelector("#project-context-select").value'), project.id);
      if (researchRecheckMetadataOnly) {
        const sourceRow = `Array.from(document.querySelectorAll('[aria-label="Saved remote research sources"] button')).find(button => button.textContent.trim() === 'Check source freshness')`;
        await waitFor(async () => await evaluate(`Boolean(${sourceRow})`), 'source freshness action');
        // A controlled response exercises the production UI without external HTTPS.
        // Real gateway recheck logic is covered by the backend ingestion tests.
        await evaluate(`(() => {
          const original = window.fetch.bind(window); window.__recheckFixtureRequests = 0;
          window.fetch = async (input, init) => {
            const url = new URL(typeof input === 'string' ? input : input.url, location.href);
            if (!url.pathname.endsWith('/recheck')) return original(input, init);
            window.__recheckFixtureRequests++;
            return new Response(JSON.stringify(${JSON.stringify({ sourceId: fixtures[0].sourceId, sha256: fixtures[0].sha256,
              status: 'unchanged', observedSha256: fixtures[0].sha256, checkedAt: '2025-01-01T00:00:00.000Z', metadataChanges: ['publication', 'title'] })}),
              { status: 200, headers: { 'content-type': 'application/json' } });
          };
        })()`);
        await evaluate(`(${sourceRow}).click()`);
        await waitSelector('[aria-label="Confirm source freshness check"]');
        assert.equal(await evaluate('window.__recheckFixtureRequests'), 0);
        await click('[aria-label="Confirm source freshness check"] button');
        await waitFor(async () => await evaluate(`document.body.textContent.includes('Source metadata changed since this snapshot')`), 'metadata change warning');
        assert.equal(await evaluate('window.__recheckFixtureRequests'), 1);
        assert.ok(await evaluate(`document.body.textContent.includes('Current content matches the saved snapshot.')`));
        assert.deepEqual(runtimeIssues, []);
        console.log('Research recheck metadata production direct-CDP passed: consent and metadata warning with controlled response fixture.');
        return;
      }
      const comparison = 'section[aria-labelledby="research-comparison-title"]';
      await waitSelector(comparison);
      await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(comparison + ' button')})).find(button => button.textContent.trim() === 'Compare sources')?.click()`);
      if (researchQuoteContextOnly) {
        await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(comparison + ' li')})).some(item => item.querySelector('strong')?.textContent === 'Release source A')`), 'source A loaded');
        const sourceRow = `Array.from(document.querySelectorAll(${JSON.stringify(comparison + ' li')})).find(item => item.querySelector('strong')?.textContent === 'Release source A')`;
        await evaluate(`(${sourceRow}).querySelector('button').click()`);
        const preview = 'section[aria-label="Saved source preview"]';
        await waitSelector(`${preview} fieldset button`);
        await click(`${preview} fieldset button`);
        const form = 'form[aria-label="Check citation quote"]';
        await waitSelector(form);
        await replace(`${form} label:nth-of-type(2) textarea`, 'approved for release');
        await click(`${form} button[type="submit"]`);
        await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(form + ' [role=status]')})?.textContent.includes('Surrounding wording may change its meaning')`), 'partial quote warning');
        await click(`${form} button:nth-of-type(2)`);
        const report = 'section[aria-labelledby="research-report-title"]';
        await waitSelector(`${report} button`);
        await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(report + ' button')})).find(button => button.textContent.trim() === 'Check report draft')?.click()`);
        await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report + ' [role=note]')})?.textContent.includes('Surrounding wording may change its meaning')`), 'report partial quote warning');
        assert.deepEqual(runtimeIssues, []);
        console.log('Research quote context production direct-CDP passed: partial quote warning in citation audit and report review.');
        return;
      }
      if (researchNumericOnly) {
        const cues = `${comparison} [aria-label="Numeric disagreement cues"]`;
        await waitSelector(cues);
        assert.ok(await evaluate(`document.querySelector(${JSON.stringify(cues)})?.textContent.includes('Latency is 24 ms.')`));
        assert.ok(await evaluate(`document.querySelector(${JSON.stringify(cues)})?.textContent.includes('Latency is 30 ms.')`));
        const row = `Array.from(document.querySelectorAll(${JSON.stringify(cues + ' li li')})).find(item => item.textContent.includes('Latency is 24 ms.'))`;
        await evaluate(`(${row}).querySelector('button').focus()`);
        await press('Enter', 'Enter', 13);
        const preview = 'section[aria-label="Saved source preview"]';
        await waitSelector(preview);
        assert.ok(await evaluate(`document.querySelector(${JSON.stringify(preview)})?.textContent.includes('Latency is 24 ms.')`));
        await evaluate(`(${row}).querySelectorAll('button')[1].click()`);
        const form = 'form[aria-label="Check citation quote"]';
        await waitSelector(form);
        await click(`${form} button[type="submit"]`);
        await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(form + ' [role=status]')})?.textContent.includes('claim and quote match a complete cited source line')`), 'numeric quote audit');
        assert.deepEqual(runtimeIssues, []);
        console.log('Numeric research disagreement production direct-CDP passed: source quotes, version-bound preview and citation audit.');
        return;
      }
      if (researchPreviewOnly) {
        const row = `${comparison} [aria-label="Source evidence observations"] > li:has(> strong)`;
        await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(row)})).some(item => item.querySelector('strong')?.textContent === 'Release source A')`), 'source A comparison');
        await evaluate(`(() => { const row = Array.from(document.querySelectorAll(${JSON.stringify(row)})).find(item => item.querySelector('strong')?.textContent === 'Release source A');
          row.querySelector('button').setAttribute('data-smoke-preview-trigger', 'true'); })()`);
        await evaluate(`document.querySelector('[data-smoke-preview-trigger]')?.focus()`);
        await press('Enter', 'Enter', 13);
        const preview = 'section[aria-label="Saved source preview"]';
        await waitFor(async () => await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(preview + ' h5')})`), 'preview heading receives keyboard focus');
        await waitSelector(`${preview} fieldset`);
        const fields = `${preview} input[type="number"]`;
        assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(fields)}).length`), 2);
        await evaluate(`document.querySelectorAll(${JSON.stringify(fields)})[1]?.focus()`);
        await press('ArrowUp', 'ArrowUp', 38);
        assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(fields)})[1]?.value`), '2', 'Keyboard increments the last line.');
        await evaluate(`document.querySelector(${JSON.stringify(preview + ' fieldset button')})?.focus()`);
        await press('Enter', 'Enter', 13);
        const form = 'form[aria-label="Check citation quote"]';
        await waitFor(async () => await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(form + ' h5')})`), 'citation form heading receives focus');
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(form + ' textarea:last-of-type')})?.value`), 'The release is available.\nThe release includes a new editor.');
        await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(form + ' button')})).find(button => button.textContent.trim() === 'Close citation check')?.focus()`);
        await press('Enter', 'Enter', 13);
        await waitFor(async () => await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(preview + ' fieldset button')})`), 'closing citation check restores line picker focus');
        await press('Escape', 'Escape', 27);
        await waitFor(async () => await evaluate(`!document.querySelector(${JSON.stringify(preview)}) && document.activeElement === document.querySelector('[data-smoke-preview-trigger]')`), 'closing preview restores original trigger focus');
        assert.deepEqual(codexEngineApiRequests.filter(request => /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Preview uses no inference.');
        assert.deepEqual(runtimeIssues, []);
        console.log('Research preview production direct-CDP passed: keyboard open, verified line selection, citation focus, Escape and focus restoration.');
        return;
      }
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(comparison + ' li:has(> blockquote)')})).some(item => item.querySelector('blockquote')?.textContent === ${JSON.stringify(claim)})`), 'matching source comparison');
      const selected = await evaluate(`(() => {
        const item = Array.from(document.querySelectorAll(${JSON.stringify(comparison + ' li:has(> blockquote)')}))
          .find(entry => entry.querySelector('blockquote')?.textContent === ${JSON.stringify(claim)});
        const button = Array.from(item?.querySelectorAll('button') ?? []).find(entry => entry.textContent.trim() === 'Check citation quote');
        if (!button) return false;
        button.setAttribute('data-smoke-citation-check', 'true'); return true;
      })()`);
      assert.ok(selected, 'The matching source exposes its citation check.');
      await click('[data-smoke-citation-check="true"]');
      const form = 'form[aria-label="Check citation quote"]';
      await waitSelector(form);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(form)}).querySelector('textarea').value`), claim);
      await click(`${form} button[type="submit"]`);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(form + ' [role=status]')})?.textContent.includes('claim and quote match a complete cited source line')`), 'literal citation match');
      if (researchReportOnly) {
        const report = 'section[aria-labelledby="research-report-title"]';
        const button = label => `Array.from(document.querySelectorAll(${JSON.stringify(report + ' button')})).find(button => button.textContent.trim() === ${JSON.stringify(label)})`;
        await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(form + ' button')})).find(button => button.textContent.trim() === 'Add checked claim to report')?.click()`);
        await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes(${JSON.stringify(claim)})`), 'checked claim added to report');
        assert.equal(await evaluate(`Boolean((${button('Download reviewed report')})?.disabled)`), true, 'Unreviewed report cannot be downloaded.');
        await evaluate(`(${button('Check report draft')})?.click()`);
        await waitFor(async () => await evaluate(`Boolean((${button('Accept claim 1')}) && !(${button('Accept claim 1')}).disabled)`), 'audited draft review').catch(async error => {
          const state = await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent`);
          throw new Error(`${error.message}; report state: ${state}`);
        });
        if (durableResearchReportOnly) {
          const context = `${report} [aria-label="Verified source context for claim 1"]`;
          assert.ok(await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes('Claim matches a complete source line.')`),
            'The report identifies the evidence as a complete source-line match.');
          const provenance = `${report} [aria-label="Source provenance for claim 1"]`;
          const provenanceText = await evaluate(`document.querySelector(${JSON.stringify(provenance)})?.textContent`);
          assert.ok(provenanceText?.includes('Published 2024-01-01T00:00:00.000Z · publisher article metadata'));
          assert.ok(provenanceText?.includes('Modified 2024-02-01T00:00:00.000Z'));
          assert.ok(provenanceText?.includes('Retrieved '));
          const lines = await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(context + ' ol li')})).map(line => line.textContent)`);
          assert.ok(lines.some(line => line.includes('Line 1 · cited') && line.includes('The release is available.')), 'The cited line is identified.');
          assert.ok(lines.some(line => line.includes('Line 2') && line.includes('The deployment approval is still pending.')), 'Surrounding source context is visible before review.');
        }
        await evaluate(`(${button('Accept claim 1')})?.click()`);
        await waitFor(async () => await evaluate(`!(${button('Download reviewed report')})?.disabled`), 'accepted claim enables download');
        if (durableResearchReportOnly) {
          await replace(`${report} input`, 'Durable release report');
          // Let the real gateway commit the first create, then simulate losing its response.
          // The second click must replay the same idempotency key and persisted report.
          await evaluate(`(() => {
            const original = window.fetch.bind(window);
            const probe = window.__echaReportCreateProbe = { keys: [], firstId: null, original };
            window.fetch = async (input, init) => {
              const url = new URL(typeof input === 'string' ? input : input.url, location.href);
              const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
              if (method !== 'POST' || !url.pathname.endsWith('/research/reports')) return original(input, init);
              const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
              probe.keys.push(headers.get('idempotency-key'));
              const response = await original(input, init);
              if (probe.keys.length === 1 && response.ok) {
                probe.firstId = (await response.clone().json()).id;
                throw new TypeError('Controlled lost create response');
              }
              return response;
            };
          })()`);
          await evaluate(`(${button('Save report draft')})?.click()`);
          await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes('Could not access the saved report') && Boolean(window.__echaReportCreateProbe.firstId)`), 'lost response after real create');
          const committed = (await (await fetch(`${base}/research/reports`, { headers: auth })).json()).reports;
          assert.equal(committed.length, 1, 'The first create committed before its response was lost.');
          await evaluate(`(${button('Save report draft')})?.click()`);
          await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes('Report draft saved.')`), 'persisted report draft');
          const probe = await evaluate(`({ keys: window.__echaReportCreateProbe.keys, firstId: window.__echaReportCreateProbe.firstId })`);
          assert.equal(probe.keys.length, 2); assert.ok(probe.keys[0]);
          assert.equal(probe.keys[0], probe.keys[1], 'Retry uses the same idempotency key.');
          assert.equal(probe.firstId, committed[0].id);
          await evaluate(`window.fetch = window.__echaReportCreateProbe.original; delete window.__echaReportCreateProbe`);
          const list = await (await fetch(`${base}/research/reports`, { headers: auth })).json();
          assert.equal(list.reports.length, 1);
          const record = list.reports[0];
          assert.equal(record.id, committed[0].id, 'Retry replays the committed report without duplication.');
          assert.equal(record.state, 'draft');
          const endpoint = `${base}/research/reports/${encodeURIComponent(record.id)}`;
          const reopenWorkspace = async () => {
            await cdp.send('Page.reload', { ignoreCache: true });
            await waitSelector('#api-token'); await type('#api-token', token);
            await click('.unlock-card .primary-button'); await waitSelector('.sidebar');
            await click('#workspace-projects'); await waitSelector('#project-context-select');
            await evaluate(`(() => { const select = document.querySelector('#project-context-select');
              Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(project.id)});
              select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
            await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(project.id)}`), 'restored project');
            await waitSelector(comparison);
            await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(comparison + ' button')})).find(button => button.textContent.trim() === 'Compare sources')?.click()`);
            await waitSelector(report);
            await evaluate(`(${button('Refresh saved reports')})?.click()`);
            await waitFor(async () => await evaluate(`Boolean(${button('Open Durable release report')})`), 'saved report listed');
            await evaluate(`(${button('Open Durable release report')})?.click()`);
            await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes('Saved report loaded.')`), 'saved report reopened');
          };
          await reopenWorkspace();
          assert.equal(await evaluate(`document.querySelector(${JSON.stringify(report + ' input')})?.value`), 'Durable release report');
          assert.equal(await evaluate(`Boolean((${button('Finalize saved report')})?.disabled)`), false, 'Reviewed draft can be finalized after reload.');
          const loaded = await (await fetch(endpoint, { headers: auth })).json();
          const changed = await fetch(endpoint, { method: 'PUT', headers: auth, body: JSON.stringify({
            expectedRevision: loaded.revision, title: 'Durable release report', entries: loaded.entries
          }) });
          assert.equal(changed.status, 200, 'A concurrent writer updates the saved draft.');
          await replace(`${report} input`, 'My unsaved report title');
          await evaluate(`(${button('Open Durable release report')})?.focus()`);
          await press('Enter', 'Enter', 13);
          const replacement = '[role="group"][aria-label="Confirm report replacement"]';
          await waitSelector(replacement);
          assert.equal(await evaluate(`document.activeElement === (${button('Keep current edits')})`), true,
            'Replacement confirmation focuses the safe action.');
          await press('Enter', 'Enter', 13);
          await waitFor(async () => await evaluate(`!document.querySelector(${JSON.stringify(replacement)})`), 'cancel report replacement');
          assert.equal(await evaluate(`document.activeElement === (${button('Open Durable release report')})`), true,
            'Cancelling replacement restores focus to the opening control.');
          assert.equal(await evaluate(`document.querySelector(${JSON.stringify(report + ' input')})?.value`), 'My unsaved report title');
          await evaluate(`(${button('Save report changes')})?.click()`);
          await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes('Your edits are preserved.')`), 'stale revision conflict');
          assert.equal(await evaluate(`document.querySelector(${JSON.stringify(report + ' input')})?.value`), 'My unsaved report title');
          await evaluate(`(${button('Review latest revision')})?.click()`);
          await waitFor(async () => await evaluate(`Boolean(${button('Discard edits and load latest')})`), 'latest revision review');
          await evaluate(`(${button('Discard edits and load latest')})?.click()`);
          await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report + ' input')})?.value === 'Durable release report' && !(${button('Finalize saved report')})?.disabled`), 'latest reviewed draft restored');
          await evaluate(`(${button('Finalize saved report')})?.click()`);
          await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes('Final report and receipt saved.')`), 'finalized report');
          const final = await (await fetch(endpoint, { headers: auth })).json();
          assert.equal(final.state, 'final'); assert.match(final.receiptSha256, /^[a-f0-9]{64}$/u);
          await reopenWorkspace();
          assert.equal(await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes(${JSON.stringify(final.receiptSha256)})`), true);
          const directory = join(temp, 'durable-research-report-download'); mkdirSync(directory);
          await browserCdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
          await evaluate(`(${button('Download saved final receipt')})?.click()`);
          await waitFor(() => existsSync(join(directory, 'echa-research-report.md')), 'saved final Markdown download');
          const markdown = readFileSync(join(directory, 'echa-research-report.md'), 'utf8');
          assert.equal(markdown, final.report.markdown); assert.ok(markdown.includes(fixtures[0].sha256));
          for (const [format, label] of [['pdf', 'Download report PDF'], ['docx', 'Download report DOCX']]) {
            await evaluate(`(${button(label)})?.click()`);
            const file = join(directory, `echa-research-${final.id.slice(0, 8)}-r${final.revision}.${format}`);
            await waitFor(() => existsSync(file), `saved final ${format} download`);
            if (format === 'pdf') {
              const parsed = await inspectDownloadedPdf(file);
              assert.ok(parsed.text.includes('The release is available.'));
            } else {
              const parsed = await parseDocument({ name: 'report.docx', bytes: new Uint8Array(readFileSync(file)) });
              assert.ok(parsed.chunks.map(chunk => chunk.text).join('\n').includes('The release is available.'));
            }
          }
          await evaluate(`(${button('Delete Durable release report')})?.focus()`);
          await press('Enter', 'Enter', 13);
          const deletion = '[role="group"][aria-label="Confirm report deletion"]';
          await waitSelector(deletion);
          assert.ok(await evaluate(`document.querySelector(${JSON.stringify(deletion)})?.textContent.includes('cannot be undone')`));
          assert.equal(await evaluate(`document.activeElement === (${button('Cancel deletion')})`), true,
            'Deletion confirmation focuses the safe action.');
          await press('Enter', 'Enter', 13);
          await waitFor(async () => await evaluate(`!document.querySelector(${JSON.stringify(deletion)})`), 'cancel report deletion');
          assert.equal(await evaluate(`document.activeElement === (${button('Delete Durable release report')})`), true,
            'Cancelling deletion restores focus to its trigger.');
          assert.equal((await fetch(endpoint, { headers: auth })).status, 200, 'Cancelling leaves the final report intact.');
          await evaluate(`(${button('Delete Durable release report')})?.focus()`);
          await press('Enter', 'Enter', 13); await waitSelector(deletion);
          await evaluate(`(${button('Confirm report deletion')})?.focus()`);
          await press('Enter', 'Enter', 13);
          await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes('Saved report and its receipt deleted.')`), 'confirmed final report deletion');
          assert.equal(await evaluate(`document.activeElement === (${button('Refresh saved reports')})`), true,
            'Deleting the trigger restores focus to the reports refresh control.');
          assert.equal((await fetch(endpoint, { headers: auth })).status, 404, 'The final report and receipt are removed.');
          const remainingSources = await (await fetch(`${base}/research/sources`, { headers: auth })).json();
          assert.ok(remainingSources.sources.some(source => source.sourceId === fixtures[0].sourceId && source.sha256 === fixtures[0].sha256), 'Deleting a report preserves its cited source.');
          assert.deepEqual(codexEngineApiRequests.filter(request => /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Report flow uses no inference.');
          assert.deepEqual(runtimeIssues, []);
          console.log('Durable research report production direct-CDP passed: committed create with lost response and idempotent retry, reload, revision conflict and recovery, finalize, reopen, receipt download, cancel and confirm deletion, and source preservation.');
          return;
        }
        const directory = join(temp, 'research-report-download'); mkdirSync(directory);
        await browserCdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
        await evaluate(`(${button('Download reviewed report')})?.click()`);
        await waitFor(() => existsSync(join(directory, 'echa-research-report.md')), 'reviewed Markdown download');
        const markdown = readFileSync(join(directory, 'echa-research-report.md'), 'utf8');
        assert.ok(markdown.includes(claim.replace(/[\\`*_{}\[\]()<>#+.!|~]/gu, '\\$&')) && markdown.includes(fixtures[0].url) && markdown.includes(fixtures[0].sha256), 'Report contains the reviewed claim and source provenance.');
        await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report)})?.textContent.includes('Reviewed report downloaded.')`), 'download confirmation');
        const remove = await evaluate(`(() => { const row = Array.from(document.querySelectorAll('[aria-label="Saved remote research sources"] > li')).find(item => item.textContent.includes('Release source A'));
          const button = Array.from(row?.querySelectorAll('button') ?? []).find(item => item.textContent.trim() === 'Remove source');
          if (!button) return false; button.setAttribute('data-smoke-remove-source', 'true'); return true; })()`);
        assert.ok(remove);
        await click('[data-smoke-remove-source="true"]');
        await click('[aria-label="Confirm source removal"] button:first-of-type');
        await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(report + ' [role=alert]')})?.textContent.includes('source changed or was removed')`), 'removed source invalidates report');
        assert.equal(await evaluate(`Boolean((${button('Download reviewed report')})?.disabled)`), true);
        assert.deepEqual(codexEngineApiRequests.filter(request => /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Report flow uses no inference.');
        console.log('Cited research report production direct-CDP passed: checked claim, draft review, acceptance, Markdown download and source removal invalidation.');
        return;
      }
      await evaluate(`document.querySelector(${JSON.stringify(form)}).scrollIntoView({block:'center'})`);
      await screenshot(join(evidenceDir, 'research-citation-literal-cdp.png'));
      // Keep the quote and source fixed while reversing the claim's polarity.
      await replace(`${form} textarea:first-of-type`, 'The release is not available.');
      assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(form + ' [role=status]')}))`), false,
        'Editing a claim immediately clears the previous citation result.');
      await click(`${form} button[type="submit"]`);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(form + ' [role=status]')})?.textContent.includes('Review whether it supports the claim')`), 'contradictory claim requires review');
      await evaluate(`document.querySelector(${JSON.stringify(form)}).scrollIntoView({block:'center'})`);
      await screenshot(join(evidenceDir, 'research-citation-contradiction-cdp.png'));
      assert.ok(codexEngineApiRequests.filter(request => request.method === 'POST' && request.path.endsWith('/research/citation-audit')).length >= 2,
        'Both checks reached the actual gateway from the browser.');
      assert.deepEqual(codexEngineApiRequests.filter(request => /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Citation auditing does not use inference.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Research citation audit production direct-CDP passed: project isolation, authentication, literal match and contradictory claim review labels through the real gateway.');
      return;
    }
    if (conversationDraftsOnly) {
      assert.ok(production, 'Run conversation draft isolation against the production build.');
      await ensureChatWorkspace();
      await waitSelector('#message-draft');
      const draftValue = () => evaluate('document.querySelector("#message-draft")?.value');
      const waitDraft = value => waitFor(async () => await draftValue() === value, 'scoped composer draft').catch(async error => {
        const state = await evaluate(`JSON.stringify({title:document.querySelector('.topbar h1')?.textContent,
          draft:document.querySelector('#message-draft')?.value, focused:document.activeElement?.id})`);
        throw new Error(`${error.message}; draft state ${state}`);
      });
      const writeDraft = async value => {
        await waitFor(async () => await evaluate('Boolean(document.querySelector("#message-draft:not(:disabled)"))'), 'enabled composer');
        await click('#message-draft');
        await waitFor(async () => await evaluate('document.activeElement?.id === "message-draft"'), 'composer focus');
        await cdp.send('Input.insertText', { text: value });
        await waitDraft(value);
      };
      const waitTitle = title => waitFor(async () => await evaluate('document.querySelector(".topbar h1")?.textContent') === title, 'selected conversation');
      const createChat = async title => {
        await click('.chats-heading button');
        await waitSelector('#conversation-title');
        await type('#conversation-title', title);
        await click('form:has(#conversation-title) button[type="submit"]');
        await waitTitle(title);
        return await evaluate('document.querySelector(".conversation-item[aria-current=page]")?.dataset.conversationId');
      };
      const selectChat = async (id, title) => {
        assert.ok(id, 'A saved conversation has an ID.');
        const selector = `.conversation-item[data-conversation-id="${id}"]`;
        await waitSelector(selector);
        await evaluate(`document.querySelector(${JSON.stringify(selector)})?.focus()`);
        await press('Enter', 'Enter', 13);
        await waitTitle(title).catch(async error => {
          const state = await evaluate(`JSON.stringify({title:document.querySelector('.topbar h1')?.textContent,
            selected:document.querySelector('.conversation-item[aria-current=page]')?.dataset.conversationId,
            requested:document.querySelector(${JSON.stringify(selector)})?.outerHTML.slice(0,350),
            alert:document.querySelector('[role=alert]')?.textContent})`);
          throw new Error(`${error.message}; navigation state ${state}`);
        });
      };
      const selectProject = async name => {
        await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.project-list button')).some(button => button.textContent.includes(${JSON.stringify(name)}))`), 'project navigation');
        await evaluate(`Array.from(document.querySelectorAll('.project-list button')).find(button => button.textContent.includes(${JSON.stringify(name)}))?.click()`);
        await waitFor(async () => await evaluate(`document.querySelector('.topbar .eyebrow')?.textContent === ${JSON.stringify(name)}`), 'selected project');
      };
      await waitDraft('');
      await writeDraft('Unsaved new chat A');
      const first = await createChat('Draft conversation A');
      await waitDraft(''); await writeDraft('Private draft A');
      await click('.new-conversation-action'); await waitTitle('New conversation'); await waitDraft('Unsaved new chat A');
      const second = await createChat('Draft conversation B');
      await waitDraft(''); await writeDraft('Private draft B');
      await selectChat(first, 'Draft conversation A'); await waitDraft('Private draft A');
      await selectChat(second, 'Draft conversation B'); await waitDraft('Private draft B');
      await click('button[aria-label="Create project"]'); await waitSelector('#project-name');
      await type('#project-name', 'Draft isolation project');
      await click('form:has(#project-name) button[type="submit"]');
      await waitFor(async () => await evaluate('document.querySelector(".topbar .eyebrow")?.textContent === "Draft isolation project"'), 'second project');
      await waitDraft('');
      await writeDraft('Unsaved new chat B');
      const third = await createChat('Draft conversation C');
      await waitDraft(''); await writeDraft('Private draft C');
      await selectProject('CDP smoke project'); await click('.new-conversation-action'); await waitTitle('New conversation'); await waitDraft('Unsaved new chat A');
      await selectChat(first, 'Draft conversation A'); await waitDraft('Private draft A');
      await selectProject('Draft isolation project'); await selectChat(third, 'Draft conversation C'); await waitDraft('Private draft C');
      await screenshot(join(evidenceDir, 'conversation-drafts-isolation.png'));
      await click('button[aria-label="Disconnect and clear token"]'); await waitSelector('#api-token');
      await type('#api-token', token); await click('.unlock-card .primary-button'); await waitSelector('.sidebar');
      await ensureChatWorkspace();
      await selectProject('CDP smoke project'); await selectChat(first, 'Draft conversation A'); await waitDraft('');
      await selectChat(second, 'Draft conversation B'); await waitDraft('');
      await click('.new-conversation-action'); await waitTitle('New conversation'); await waitDraft('');
      await selectProject('Draft isolation project'); await selectChat(third, 'Draft conversation C'); await waitDraft('');
      assert.deepEqual(codexEngineApiRequests.filter(request => /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Draft editing never invokes inference.');
      assert.deepEqual(codexEngineApiRequests.filter(request => request.method === 'POST' && /\/messages$/u.test(request.path)), [], 'Drafts are never saved as messages.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Conversation drafts production direct-CDP passed: separate conversation and project drafts, restoration on navigation, clearing on disconnect, and no inference or message submission.');
      return;
    }
    if (taskCancelOnly) {
      assert.ok(production, 'Run task cancellation against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const project = projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}`;
      const response = await fetch(`${base}/tasks`, { method: 'POST', headers, body: JSON.stringify({ objective: 'Verify task cancellation' }) });
      assert.equal(response.status, 201);
      const task = await response.json();
      await click('#workspace-tasks');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Cancel task: Verify task cancellation"]'))`), 'task cancellation control');
      await click('[aria-label="Cancel task: Verify task cancellation"]');
      assert.equal(await evaluate('document.activeElement?.id'), 'task-cancel-confirm-title', 'Confirmation receives focus.');
      await click('.tasks-cancel-confirm button:first-child');
      await waitFor(async () => await evaluate('document.activeElement?.classList.contains("tasks-cancel")'), 'focus returns to cancel trigger');
      await click('[aria-label="Cancel task: Verify task cancellation"]');
      await click('.tasks-cancel-confirm button:last-child');
      await waitFor(async () => {
        const result = await fetch(`${base}/tasks`, { headers });
        return (await result.json()).tasks.find(item => item.id === task.id)?.state === 'cancelled';
      }, 'persisted cancellation');
      assert.deepEqual(runtimeIssues, [], 'Task cancellation has no browser runtime errors.');
      console.log('Task cancellation production CDP passed confirmation, focus restoration and persisted cancellation.');
      return;
    }
    if (projectsLayoutOnly) {
      assert.ok(production, 'Run Projects layout against the production build.');
      await click('#workspace-projects');
      await waitSelector('#project-instructions-draft');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 320'), '320px Projects viewport');
      const layout = JSON.parse(await evaluate(`JSON.stringify((() => {
        const panel = document.querySelector('.main-panel');
        const box = panel.getBoundingClientRect();
        const overflow = Array.from(panel.querySelectorAll('*')).map(el => {
          const r = el.getBoundingClientRect();
          return {tag:el.tagName, className:typeof el.className === 'string' ? el.className.slice(0,70) : '', right:Math.round(r.right - box.left), width:Math.round(r.width)};
        }).filter(el => el.right > panel.clientWidth + 1).slice(0,20);
        return {width:innerWidth, document:document.documentElement.scrollWidth, panel:panel.clientWidth, scroll:panel.scrollWidth, overflow};
      })())`));
      console.log('Projects 320px layout:', JSON.stringify(layout));
      assert.ok(layout.document <= layout.width && layout.scroll <= layout.panel + 1, 'Projects fits the mobile panel.');
      return;
    }
    if (workspaceFiltersOnly) {
      assert.ok(production, 'Run workspace filters against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const project = projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}`;
      const marker = `Memory filter ${randomBytes(5).toString('hex')}`;
      const created = await fetch(`${base}/memories`, { method: 'POST', headers, body: JSON.stringify({ content: marker }) });
      assert.equal(created.status, 201);
      await click('#workspace-memory');
      await waitFor(async () => await evaluate(`document.querySelector('.memory-list')?.textContent.includes(${JSON.stringify(marker)})`), 'saved memory appears');
      await evaluate(`(() => { const el = document.querySelector('.memory-filters select'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(el, 'fact'); el.dispatchEvent(new Event('change', {bubbles:true})); })()`);
      await waitFor(async () => await evaluate(`document.querySelector('.memory-empty')?.textContent.includes('No loaded memories match')`), 'memory type filter');
      await click('.memory-filters button');
      await waitFor(async () => await evaluate(`document.querySelector('.memory-list')?.textContent.includes(${JSON.stringify(marker)})`), 'clear memory filters');
      const agent = await (await fetch(`${base}/personal-agents`, { method: 'POST', headers,
        body: JSON.stringify({ name: 'Filter test agent', goal: 'Verify inbox filtering' }) })).json();
      const taskResponse = await fetch(`${base}/personal-agents/${agent.agent.id}/tasks`, { method: 'POST', headers,
        body: JSON.stringify({ objective: 'Inbox filter fixture' }) });
      assert.equal(taskResponse.status, 201);
      let task = (await taskResponse.json()).task;
      for (const state of ['running', 'verifying']) {
        const response = await fetch(`${base}/tasks/${task.id}/transition`, { method: 'POST', headers,
          body: JSON.stringify({ revision: task.revision, state, ...(state === 'verifying' ? { evidence: 'Filter fixture report' } : {}) }) });
        assert.equal(response.status, 200);
        task = await response.json();
      }
      await click('#workspace-inbox');
      await waitSelector('.inbox-filters');
      await replace('.inbox-filters input', 'unlikely-filter-marker');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-empty')?.textContent.includes('No inbox items match')`), 'inbox empty search');
      await click('.inbox-filters button');
      assert.equal(await evaluate("document.querySelector('.inbox-filters input')?.value"), '', 'Clear restores inbox search.');
      assert.deepEqual(runtimeIssues, [], 'Workspace filters have no browser runtime errors.');
      console.log('Workspace filters production CDP passed saved memory filtering, reset and inbox search reset.');
      return;
    }
    if (connectedAppsOnly) {
      assert.ok(production, 'Run Connected Apps against the production build.');
      await click('#workspace-apps');
      await waitSelector('#plugin-directory-title');
      for (const id of ['local-browser-title', 'github-connector-title', 'calendar-connector-title', 'plugin-directory-title']) {
        assert.equal(await evaluate(`Boolean(document.querySelector('nav[aria-label="Connected app sections"] a[href="#${id}"]') && document.getElementById('${id}') && document.querySelector('[aria-labelledby="${id}"]'))`), true,
          `Connected Apps navigation and accessible section labels resolve for ${id}.`);
      }
      await click('nav[aria-label="Connected app sections"] a[href="#plugin-directory-title"]');
      assert.equal(await evaluate('document.activeElement?.id'), 'plugin-directory-title', 'Section navigation moves keyboard focus to the heading.');
      assert.equal(await evaluate('Boolean(document.querySelector(".plugin-directory select[id$=status]"))'), true, 'Plugin access status filter is available.');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 320'), '320px Connected Apps viewport');
      const widths = JSON.parse(await evaluate(`JSON.stringify({document:document.documentElement.scrollWidth, panel:document.querySelector('.main-panel')?.scrollWidth, viewport:innerWidth})`));
      assert.ok(widths.document <= widths.viewport && widths.panel <= widths.viewport + 1, `Connected Apps fits 320px: ${JSON.stringify(widths)}`);
      assert.deepEqual(runtimeIssues, [], 'Connected Apps has no browser runtime errors.');
      console.log('Connected Apps production CDP passed section links, heading focus, status filter and 320px layout.');
      return;
    }
    if (projectAttachmentsOnly) {
      assert.ok(production, 'Run project attachments against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const project = projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}`;
      const conversation = await (await fetch(`${base}/conversations`, { method: 'POST', headers,
        body: JSON.stringify({ title: 'Project file conversation' }) })).json();
      const upload = await fetch(`${base}/conversations/${conversation.id}/attachments`, { method: 'POST',
        headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ name: 'workspace-notes.txt', contentBase64: Buffer.from('Project file preview fixture').toString('base64') }) });
      assert.equal(upload.status, 201);
      const attachment = (await upload.json()).attachment;
      const message = await fetch(`${base}/conversations/${conversation.id}/messages`, { method: 'POST', headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ role: 'user', content: 'Review the workspace notes', attachmentIds: [attachment.id] }) });
      assert.equal(message.status, 201);
      const saved = await message.json();
      await click('#workspace-projects');
      await waitSelector('[aria-label="Open conversation file: workspace-notes.txt"]');
      const list = await (await fetch(`${base}/attachments`, { headers })).json();
      assert.equal(list.attachments[0].messageId, saved.id);
      await evaluate(`(() => { window.__echaAttachmentRequests = []; const original = window.fetch; window.fetch = async (input, init) => {
        const entry = String(input).includes('/messages') ? {path:String(input),status:'pending'} : null;
        if (entry) window.__echaAttachmentRequests.push(entry);
        const response = await original(input, init); if (entry) entry.status=response.status; return response;
      }; })()`);
      await click('[aria-label="Open conversation file: workspace-notes.txt"]');
      await waitFor(async () => await evaluate(`document.body.textContent.includes('Review the workspace notes')`), 'exact attachment message').catch(async error => {
        const details = await evaluate(`JSON.stringify({view:document.querySelector('.app-shell')?.dataset.primaryView, alerts:Array.from(document.querySelectorAll('[role="alert"],.banner')).map(el=>el.textContent), messages:document.querySelector('.messages')?.textContent?.slice(0,500), requests:window.__echaAttachmentRequests})`);
        throw new Error(`${error.message}: ${details}`);
      });
      const archived = await (await fetch(`${base}/conversations`, { method: 'POST', headers,
        body: JSON.stringify({ title: 'Archived file conversation' }) })).json();
      const archivedUpload = await fetch(`${base}/conversations/${archived.id}/attachments`, { method: 'POST',
        headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ name: 'archived-notes.txt', contentBase64: Buffer.from('Archived file fixture').toString('base64') }) });
      assert.equal(archivedUpload.status, 201);
      const archivedAttachment = (await archivedUpload.json()).attachment;
      const archivedMessage = await fetch(`${base}/conversations/${archived.id}/messages`, { method: 'POST',
        headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ role: 'user', content: 'Archived file target message', attachmentIds: [archivedAttachment.id] }) });
      assert.equal(archivedMessage.status, 201);
      const archivedTarget = await archivedMessage.json();
      const archive = await fetch(`${base}/conversations/${archived.id}/archive`, { method: 'POST', headers });
      assert.equal(archive.status, 200);
      await click('#workspace-projects');
      await waitSelector('[aria-label="Open conversation file: archived-notes.txt"]');
      await click('[aria-label="Open conversation file: archived-notes.txt"]');
      await waitFor(async () => await evaluate(`Boolean(document.getElementById(${JSON.stringify('conversation-message-' + archivedTarget.id)}))`), 'exact archived attachment message');
      assert.equal(await evaluate('document.querySelector("#conversation-view")?.value'), 'archived');
      await click('#workspace-projects');
      await type('#new-project-name', 'File isolation project');
      await click('.projects-create button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('#project-attachments-title')?.closest('section')?.textContent.includes('No saved conversation files yet.')`), 'isolated project files');
      assert.deepEqual(runtimeIssues, []);
      console.log('Project attachments production direct-CDP passed: scoped metadata, active and archived exact message navigation and project isolation. No inference.');
      return;
    }
    if (projectRepositoryOnly) {
      assert.ok(production, 'Run repository binding against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const firstId = projects.find(project => project.name === 'CDP smoke project')?.id;
      assert.ok(firstId, 'The created project has a persistent ID.');
      const bindingUrl = id => `${apiOrigin}/v1/projects/${encodeURIComponent(id)}/repository-binding`;
      const read = async id => (await (await fetch(bindingUrl(id), { headers })).json());
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`Boolean(Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Connect repository'))`), 'repository control');
      const input = '.project-privacy input[placeholder="Absolute path inside the authorized workspace"]';
      const button = label => `(() => { const button = Array.from(document.querySelectorAll('.project-privacy button')).find(item => item.textContent.trim() === ${JSON.stringify(label)}); if (!button || button.disabled) throw new Error('Repository control unavailable'); button.click(); })()`;
      await replace(input, smokeWorkspace);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(input)})?.value`), smokeWorkspace, 'Repository path entered.');
      await evaluate(button('Connect repository'));
      await waitFor(async () => (await read(firstId)).configured, 'repository connection persisted').catch(async error => {
        const details = await evaluate(`JSON.stringify({input:document.querySelector(${JSON.stringify(input)})?.value, control:document.querySelector(${JSON.stringify(input)})?.closest('section')?.textContent, project:document.querySelector('#project-context-select')?.value})`);
        throw new Error(`${error.message}: ${details}`);
      });
      await waitFor(async () => await evaluate(`document.querySelector('.projects-current')?.textContent.includes('Connected repository:')`), 'repository name shown');
      const bound = await read(firstId);
      assert.equal(bound.revision, 1); assert.equal(JSON.stringify(bound).includes(smokeWorkspace), false);
      const created = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(firstId)}/tasks`, { method: 'POST',
        headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') }, body: JSON.stringify({ objective: 'Inspect connected repository' }) });
      assert.equal(created.status, 201);
      await click('#workspace-settings');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(option => option.textContent.includes('echa-repository-test-model'))`), 'controlled repository model').catch(async error => {
        const probes = await (await fetch(`${apiOrigin}/v1/models?privacy=local-only`, { headers })).json();
        throw new Error(`${error.message}: ${JSON.stringify(probes).slice(0, 1600)}; ${await evaluate('document.querySelector("#model-select")?.textContent ?? "missing"')}`);
      });
      await evaluate(`(() => { const select = document.querySelector('#model-select'); const option = Array.from(select.options).find(item => item.textContent.includes('echa-repository-test-model')); select.value = option.value; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent.includes('echa-repository-test-model')`), 'controlled repository model selected');
      await click('#workspace-tasks');
      await waitFor(async () => await evaluate(`Boolean(Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Run with project repository'))`), 'explicit repository task action');
      await evaluate(`window.__echaRepositoryRequest = null; const originalFetch = window.fetch; window.fetch = (...args) => {
        if (String(args[0]).includes('/tasks/run-next')) window.__echaRepositoryRequest = JSON.parse(args[1].body);
        return originalFetch(...args);
      }`);
      await evaluate(button('Run with project repository').replaceAll('.project-privacy button', '.tasks-detail-panel button'));
      await waitFor(async () => await evaluate('Boolean(window.__echaRepositoryRequest)'), 'explicit repository run request').catch(async error => {
        const details = await evaluate(`JSON.stringify({alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(el=>el.textContent), detail:document.querySelector('.tasks-detail-panel')?.textContent?.slice(0,600), models:document.querySelector('#model-select')?.textContent?.slice(0,200)})`);
        throw new Error(`${error.message}: ${details}`);
      });
      const request = await evaluate('JSON.stringify(window.__echaRepositoryRequest)').then(JSON.parse);
      assert.equal(request.useProjectRepository, true); assert.equal(request.workspaceRoot, undefined);
      await waitFor(async () => {
        const events = await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(firstId)}/events`, { headers })).json();
        return (events.events ?? []).some(event => event.type === 'task.execution-bound');
      }, 'server-bound task identity');
      await click('#workspace-projects');
      await type('#new-project-name', 'Repository isolation project');
      await click('.projects-create button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value !== ${JSON.stringify(firstId)} && document.querySelector('.projects-current')?.textContent.includes('No repository connected.')`), 'independent repository default');
      await evaluate(`(() => { const select = document.querySelector('#project-context-select'); select.value = ${JSON.stringify(firstId)}; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitFor(async () => await evaluate(`document.querySelector('.projects-current')?.textContent.includes('Connected repository:')`), 'original connection restored');
      await evaluate(button('Disconnect repository'));
      await waitFor(async () => !(await read(firstId)).configured, 'repository disconnected');
      assert.deepEqual(runtimeIssues, []);
      console.log('Project repository production direct-CDP passed: scoped connection, explicit task binding, isolation and disconnect. Model transport was controlled.');
      return;
    }
    if (projectDecisionsOnly) {
      assert.ok(production, 'Run this smoke against the production build with --production.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const first = projects.find(project => project.name === 'CDP smoke project');
      assert.ok(first);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(first.id)}`;
      const objective = 'Project decision fixture: choose release branch';
      const created = await fetch(`${base}/tasks`, { method: 'POST', headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') }, body: JSON.stringify({ objective }) });
      assert.equal(created.status, 201);
      const task = await created.json();
      const run = await fetch(`${base}/tasks/run-next`, { method: 'POST', headers,
        body: JSON.stringify({ privacy: 'local-only', model: 'echa-inbox-question-test-model', taskId: task.id }) });
      assert.equal(run.status, 200);
      const runResult = await run.json();
      assert.equal(runResult.state, 'waiting', `Fixture task state ${runResult.state}, evidence: ${String(runResult.evidence ?? '').slice(0, 300)}`);
      await click('#workspace-projects');
      const panel = '[aria-labelledby="project-decisions-title"]';
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(panel)})?.textContent.includes(${JSON.stringify(objective)}))`), 'project question in decisions');
      const question = (await (await fetch(`${base}/inbox`, { headers })).json()).items.find(item => item.kind === 'agent-question' && item.taskId === task.id && item.state === 'open');
      assert.ok(question, 'The project inbox contains the exact open question.');
      await click(`${panel} button[aria-label=${JSON.stringify(`Open inbox question: ${objective}`)}]`);
      await waitSelector('#activity-center-title');
      const answerId = 'inbox-question-answer-' + question.id.replace(/[^A-Za-z0-9_-]/gu, '-');
      await waitFor(async () => await evaluate(`document.activeElement?.id === ${JSON.stringify(answerId)}`), 'focus on the exact project question answer');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-inbox-card')?.textContent.includes('Which release branch should ECHA use?')`), 'question in project Inbox');
      await type('.activity-inbox-card textarea', 'Use the stable release branch only.');
      const answerPause = await pauseApiRequest(`/tasks/${task.id}/questions/`);
      await evaluate(`document.querySelector('.activity-inbox-card button[type="submit"]')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => answerPause.requestIds.length > 0, 'the answer request is intercepted');
      for (const requestId of answerPause.requestIds) await cdp.send('Fetch.fulfillRequest', {
        requestId, responseCode: 503, responseHeaders: [{ name: 'content-type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify({ error: 'CONTROLLED_FAILURE' })).toString('base64')
      });
      pendingApiPause = null;
      await cdp.send('Fetch.disable');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-inbox-card [role="alert"]') &&
        document.activeElement === document.querySelector('.activity-inbox-card button[type="submit"]')`),
        'failed answer retains the draft and restores keyboard focus');
      assert.equal(await evaluate(`document.querySelector('.activity-inbox-card textarea')?.value`), 'Use the stable release branch only.');
      await click('.activity-inbox-card button[type="submit"]');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.activity-inbox-card .activity-primary-button')?.textContent.includes('Continue task'))`), 'saved answer continuation');
      await click('.activity-inbox-card .activity-primary-button');
      await waitFor(async () => {
        const response = await fetch(`${base}/inbox`, { headers });
        return (await response.json()).items.some(item => item.kind === 'task-review' && item.taskId === task.id);
      }, 'task review available');
      await click('#workspace-projects');
      const review = `${panel} button[aria-label=${JSON.stringify(`Review: ${objective}`)}]`;
      await waitSelector(review);
      await type('#new-project-name', 'Decision isolation project');
      await click('form:has(#new-project-name) button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.projects-current h2')?.textContent === 'Decision isolation project'`), 'independent project');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(panel)})?.textContent.includes('No pending decisions')`), 'empty independent decisions');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(panel)})?.textContent.includes(${JSON.stringify(objective)})`), false);
      const currentId = await evaluate(`document.querySelector('#project-context-select')?.value`);
      assert.ok(currentId && currentId !== first.id);
      assert.deepEqual((await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(currentId)}/inbox`, { headers })).json()).items, []);
      await evaluate(`(() => { const select = document.querySelector('#project-context-select'); select.value = ${JSON.stringify(first.id)}; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitSelector(review);
      await click(review);
      await waitSelector('#selected-task-title');
      assert.equal(await evaluate(`document.querySelector('#selected-task-title')?.textContent`), objective);
      assert.equal(await evaluate(`document.querySelector('.tasks-list-item.selected')?.dataset.taskId`), task.id);
      assert.deepEqual(runtimeIssues, []);
      console.log('Project decisions production direct-CDP passed: open question to Inbox, answer and continue, independent project isolation, and exact task review navigation. Deterministic local test adapter only.');
      return;
    }
    if (projectModelPreferenceOnly) {
      assert.ok(production, 'Run this smoke against the production build with --production.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const first = projects.find(project => project.name === 'CDP smoke project');
      assert.ok(first);
      const url = id => `${apiOrigin}/v1/projects/${encodeURIComponent(id)}/model-preference`;
      const read = async id => { const response = await fetch(url(id), { headers }); assert.equal(response.status, 200); return response.json(); };
      const switchProject = async id => {
        await waitSelector('#project-context-select');
        await evaluate(`(() => { const select = document.querySelector('#project-context-select'); select.value = ${JSON.stringify(id)}; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(id)}`), 'project switch');
      };
      const chooseModel = async name => {
        await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(option => option.textContent.includes(${JSON.stringify(name)}))`), `${name} catalog option`);
        await evaluate(`(() => { const select = document.querySelector('#model-select'); const option = Array.from(select.options).find(item => item.textContent.includes(${JSON.stringify(name)})); select.value = option.value; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent.includes(${JSON.stringify(name)})`), `${name} selected`);
      };
      const clickControl = async label => {
        await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.project-model-preference button')).some(button => button.textContent.trim() === ${JSON.stringify(label)} && !button.disabled)`), `${label} enabled`);
        await evaluate(`Array.from(document.querySelectorAll('.project-model-preference button')).find(button => button.textContent.trim() === ${JSON.stringify(label)})?.click()`);
      };
      await click('#workspace-settings');
      await waitSelector('#model-select');
      await chooseModel('echa-automatic-test-model');
      await clickControl('Save selected model for project');
      await waitFor(async () => (await read(first.id)).route?.model === 'echa-automatic-test-model', 'saved project model');
      const saved = await read(first.id);
      assert.equal(saved.revision, 1);
      assert.equal(saved.route.providerId, 'ollama');
      await click('#workspace-projects');
      await waitSelector('#new-project-name');
      await type('#new-project-name', 'Model preference isolation');
      await click('form:has(#new-project-name) button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.projects-current h2')?.textContent === 'Model preference isolation'`), 'second project creation');
      const second = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects.find(project => project.name === 'Model preference isolation');
      assert.ok(second && second.id !== first.id);
      assert.deepEqual(await read(second.id), { route: null, revision: 0, updatedAt: null });
      await click('#workspace-settings');
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent.includes('echa-reasoning-test-model')`), 'independent automatic model');
      await switchProject(first.id);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent.includes('echa-automatic-test-model')`), 'restored first project preference');
      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await click('#workspace-settings');
      await switchProject(first.id);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent.includes('echa-automatic-test-model')`), 'persisted model after reload');
      await clickControl('Use automatic routing');
      await waitFor(async () => (await read(first.id)).route === null, 'reset project preference');
      assert.equal((await read(first.id)).revision, saved.revision + 1);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent.includes('echa-reasoning-test-model')`), 'automatic model after reset');
      assert.deepEqual(await read(second.id), { route: null, revision: 0, updatedAt: null });
      assert.deepEqual(runtimeIssues, []);
      console.log('Project model preference production direct-CDP passed: local fixture selection, authenticated save, independent project defaults, reload persistence, and automatic reset. No live inference was performed.');
      return;
    }
    if (semanticMemoryRaceOnly) {
      assert.ok(production, 'Run semantic memory lifecycle against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id);
      const url = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/memories`;
      const created = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ content: 'Original semantic fixture' }) });
      assert.equal(created.status, 201);
      const memory = await created.json();
      await click('#workspace-memory');
      await waitSelector('#semantic-memory-query');
      const panel = 'section[aria-labelledby="semantic-memory-title"]';
      const button = label => `Array.from(document.querySelectorAll('${panel} button')).find(item => item.textContent.trim() === ${JSON.stringify(label)})`;
      await waitFor(async () => await evaluate(`Boolean(${button('Build semantic memory index')}) && !(${button('Build semantic memory index')}).disabled`), 'semantic fixture configured');
      await evaluate(`(${button('Build semantic memory index')}).click()`);
      await waitFor(async () => await evaluate(`document.querySelector('${panel}')?.textContent.includes('Semantic index ready')`), 'semantic index built');
      await replace('#semantic-memory-query', 'semantic fixture');
      await click(`${panel} form button[type="submit"]`);
      await waitFor(async () => await evaluate(`document.querySelector('[aria-label="Semantic memory results"]')?.textContent.includes('Original semantic fixture')`), 'initial semantic results');
      await evaluate(`(() => {
        const original = window.fetch.bind(window);
        const probe = window.__semanticMemoryGate = { requests: [], hold: true };
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : input.url ?? String(input);
          const response = await original(input, init);
          if (url.includes('/memories/semantic/search') && probe.hold) {
            const record = { aborted: false, released: false, release: null };
            probe.requests.push(record);
            init?.signal?.addEventListener('abort', () => { record.aborted = true; }, { once: true });
            await new Promise(resolve => { record.release = resolve; });
            record.released = true;
          }
          return response;
        };
      })()`);
      await click(`${panel} form button[type="submit"]`);
      await waitFor(async () => await evaluate(`Boolean(window.__semanticMemoryGate.requests[0]?.release)`), 'held real semantic response');
      await click(`[aria-label="Correct memory: Original semantic fixture"]`);
      const field = `#memory-correction-${memory.id}`;
      await waitSelector(field);
      await replace(field, 'Corrected semantic fixture');
      await click(`${field} ~ .memory-create-footer button[type="submit"]`);
      await waitFor(async () => await evaluate(`window.__semanticMemoryGate.requests[0].aborted &&
        Boolean(document.querySelector('[aria-label="Correct memory: Corrected semantic fixture"]')) &&
        !document.querySelector('[aria-label="Semantic memory results"]')`), 'correction cancels semantic search and clears old results');
      await evaluate(`window.__semanticMemoryGate.requests[0].release()`);
      await waitFor(async () => await evaluate(`window.__semanticMemoryGate.requests[0].released`), 'late corrected search released');
      assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Semantic memory results"]'))`), false, 'Late response cannot restore corrected content.');
      await waitFor(async () => await evaluate(`Boolean(${button('Build semantic memory index')}) && !(${button('Build semantic memory index')}).disabled`), 'corrected index can be rebuilt');
      await evaluate(`(${button('Build semantic memory index')}).click()`);
      await waitFor(async () => await evaluate(`document.querySelector('${panel}')?.textContent.includes('Semantic index ready') && !(${button('Rebuild semantic memory index')}).disabled`), 'rebuilt corrected index');
      await click(`${panel} form button[type="submit"]`);
      await waitFor(async () => await evaluate(`Boolean(window.__semanticMemoryGate.requests[1]?.release)`), 'held corrected semantic response');
      await click('[aria-label="Forget memory: Corrected semantic fixture"]');
      await waitFor(async () => await evaluate(`window.__semanticMemoryGate.requests[1].aborted &&
        !document.querySelector('[aria-label="Correct memory: Corrected semantic fixture"]')`), 'deletion cancels pending semantic search');
      await evaluate(`window.__semanticMemoryGate.hold = false; window.__semanticMemoryGate.requests[1].release()`);
      await waitFor(async () => await evaluate(`window.__semanticMemoryGate.requests[1].released`), 'late deleted search released');
      assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Semantic memory results"]'))`), false, 'Late response cannot restore deleted content.');
      assert.equal((await fetch(`${url}/${memory.id}`, { headers })).status, 404);
      assert.deepEqual(runtimeIssues, []);
      console.log('Semantic memory race production direct-CDP passed: real backend correction and deletion cancelled held searches and fenced late results. Local embedding protocol fixture only.');
      return;
    }
    if (memoryCorrectionOnly) {
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await click('#workspace-projects');
      await waitSelector('#project-context-select');
      const projectId = await evaluate('document.querySelector("#project-context-select")?.value ?? ""');
      assert.ok(projectId);
      const url = `${apiOrigin}/v1/projects/${encodeURIComponent(projectId)}/memories`;
      const created = await fetch(url, { method: 'POST', headers: auth, body: JSON.stringify({ content: 'Original correction fixture' }) });
      assert.equal(created.status, 201);
      const memory = await created.json();
      await click('#workspace-memory');
      await waitSelector('#memory-workspace-title');
      const card = `.memory-card:has([aria-label="Correct memory: Original correction fixture"])`;
      await waitSelector(`${card} button[aria-label^="Correct memory:"]`);
      await click(`${card} button[aria-label^="Correct memory:"]`);
      const field = `#memory-correction-${memory.id}`;
      await waitSelector(field);
      await replace(field, 'First corrected fixture');
      await click(`${field} ~ .memory-create-footer button[type="submit"]`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Correct memory: First corrected fixture"]'))`), 'first correction saved');
      const latestResponse = await fetch(`${url}/${memory.id}`, { headers: auth });
      assert.equal(latestResponse.status, 200);
      const latest = await latestResponse.json();
      assert.equal(latest.revision, memory.revision + 1);
      await click('[aria-label="Correct memory: First corrected fixture"]');
      await waitSelector(field);
      await replace(field, 'Stale draft fixture');
      const concurrent = await fetch(`${url}/${memory.id}`, { method: 'PUT', headers: auth,
        body: JSON.stringify({ revision: latest.revision, content: 'Concurrent correction fixture' }) });
      assert.equal(concurrent.status, 200);
      await click(`${field} ~ .memory-create-footer button[type="submit"]`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.memory-correction [role=alert]')?.textContent.includes('changed elsewhere'))`), 'revision conflict visible');
      await click(`${field} ~ .memory-create-footer button[type="button"]:nth-child(2)`);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(field)})?.value === 'Stale draft fixture' &&
        document.querySelector('.memory-correction details')?.textContent.includes('Concurrent correction fixture')`), 'latest correction loaded while preserving draft');
      await click(`${field} ~ .memory-create-footer button[type="submit"]`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Correct memory: Stale draft fixture"]'))`), 'preserved draft saved against latest revision');
      const recovered = await (await fetch(`${url}/${memory.id}`, { headers: auth })).json();
      assert.equal(recovered.content, 'Stale draft fixture');
      assert.equal(recovered.revision, latest.revision + 2);
      await click('[aria-label="Correct memory: Stale draft fixture"]');
      await waitSelector(field);
      await click(`${field} ~ .memory-create-footer button:first-child`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Correct memory: Stale draft fixture"]'))`), 'cancel restores latest memory');
      assert.deepEqual(runtimeIssues, []);
      console.log('Memory correction direct-CDP passed: save, concurrent revision conflict, preserved draft rebase, explicit save and cancel.');
      return;
    }
    if (artifactSecretScanOnly) {
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await click('#workspace-projects');
      await waitSelector('#project-context-select');
      const projectId = await evaluate('document.querySelector("#project-context-select")?.value ?? ""');
      assert.ok(projectId, 'The isolated smoke project is selected.');
      const projectUrl = `${apiOrigin}/v1/projects/${encodeURIComponent(projectId)}`;
      const credential = 'sk-' + 'a'.repeat(32);
      const content = `# Secret scan fixture\n\n${credential}\n`;
      const conversationResponse = await fetch(`${projectUrl}/conversations`, {
        method: 'POST', headers: auth, body: JSON.stringify({ title: 'Secret scan fixture' })
      });
      assert.equal(conversationResponse.status, 201);
      const conversation = await conversationResponse.json();
      const messageResponse = await fetch(`${projectUrl}/conversations/${encodeURIComponent(conversation.id)}/messages`, {
        method: 'POST', headers: auth, body: JSON.stringify({ role: 'assistant', content })
      });
      assert.equal(messageResponse.status, 201);
      const message = await messageResponse.json();
      const artifactResponse = await fetch(`${projectUrl}/artifacts/from-message`, {
        method: 'POST', headers: { ...auth, 'idempotency-key': `secret-scan-smoke-${randomBytes(8).toString('hex')}` },
        body: JSON.stringify({ conversationId: conversation.id, messageId: message.id })
      });
      assert.equal(artifactResponse.status, 201);
      const { artifact } = await artifactResponse.json();
      await click('#workspace-artifacts');
      const scope = '[aria-label="Secret scan for revision 1"]';
      await waitSelector(scope);
      await click(`${scope} button`);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(scope)})?.textContent.includes('Possible credential found.')`), 'credential finding visible');
      const scanUrl = `${projectUrl}/artifacts/${encodeURIComponent(artifact.id)}/versions/1/secret-scan`;
      assert.equal((await fetch(scanUrl, { method: 'POST' })).status, 401);
      const response = await fetch(scanUrl, { method: 'POST', headers: auth });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.scan.sha256, createHash('sha256').update(content).digest('hex'));
      assert.deepEqual(body.scan.findings, ['credential-pattern']);
      assert.equal(JSON.stringify(body).includes(credential), false, 'Scan response excludes credential material.');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(scope)})?.textContent.includes(${JSON.stringify(credential)})`), false);
      assert.deepEqual(runtimeIssues, []);
      console.log('Saved artifact secret scan direct-CDP passed: scoped finding, authentication and nondisclosure.');
      return;
    }
    if (process.argv.includes('--diagnostic-traces-only')) {
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const endpoint = `${apiOrigin}/v1/system/diagnostics`;
      const snapshot = async () => (await fetch(endpoint, { headers: auth })).json();
      assert.equal((await snapshot()).enabled, false);
      await click('#workspace-settings');
      await waitSelector('#diagnostics-heading');
      const admissionScope = 'section[aria-labelledby="inference-admission-heading"]';
      assert.equal((await fetch(`${apiOrigin}/v1/system/inference-admission`)).status, 401);
      await click(`${admissionScope} button`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(admissionScope + ' [aria-label="Current inference admission counts"]')}))`), 'inference admission counts');
      const admission = await (await fetch(`${apiOrigin}/v1/system/inference-admission`, { headers: auth })).json();
      assert.ok(admission.local.limit >= 1 && admission['cloud-gateway'].limit >= 1);
      assert.ok(await evaluate(`document.querySelector(${JSON.stringify(admissionScope)})?.textContent.includes('Local inference')`));
      await click(`${admissionScope} button`);
      await waitFor(async () => await evaluate(`!document.querySelector(${JSON.stringify(admissionScope + ' dl')})`), 'inference monitoring stopped');
      const scope = 'section:has(#diagnostics-heading)';
      const press = async label => {
        await evaluate(`(() => { const button = [...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(item => item.textContent.trim() === ${JSON.stringify(label)}); if (!button) throw new Error('Diagnostic button missing'); button.focus(); button.click(); })()`);
      };
      await press('Enable local collection');
      await waitFor(async () => (await snapshot()).enabled, 'diagnostic opt-in');
      const chat = await fetch(`${apiOrigin}/v1/chat`, { method: 'POST', headers: auth,
        body: JSON.stringify({ privacy: 'local-only', messages: [{ role: 'user', content: 'Diagnostic fixture' }] }) });
      assert.equal(chat.status, 200, 'Deterministic local test provider completes the chat request.');
      const retained = await waitFor(async () => {
        const data = await snapshot();
        return data.events.find(event => event.operation === 'chat.request') ?? null;
      }, 'retained chat trace');
      await press('Refresh diagnostics');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Retained traces"]'))`), 'retained trace controls');
      const traceUrl = `${endpoint}/traces/${retained.traceId}`;
      assert.equal((await fetch(traceUrl)).status, 401, 'Trace requires authentication.');
      const expected = await (await fetch(traceUrl, { headers: auth })).json();
      await evaluate(`(() => { const button = [...document.querySelectorAll('[aria-label="Retained traces"] button')].find(item => item.textContent.trim().startsWith(${JSON.stringify(`Trace ${retained.traceId.slice(0, 8)}`)})); if (!button) throw new Error('Trace button missing'); button.focus(); button.click(); })()`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Trace events"] li'))`), 'trace event details');
      assert.equal(await evaluate(`document.querySelector('[aria-label="Trace events"]')?.textContent.includes('chat.request')`), true);
      const directory = join(temp, 'diagnostic-downloads'); mkdirSync(directory);
      await browserCdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
      await press('Download trace JSON');
      const filename = join(directory, `echa-trace-${retained.traceId}.json`);
      await waitFor(() => existsSync(filename), 'trace JSON download');
      assert.deepEqual(JSON.parse(readFileSync(filename, 'utf8')), expected);
      await press('Clear events');
      await waitFor(async () => (await snapshot()).events.length === 0, 'diagnostic clear');
      assert.equal((await fetch(traceUrl, { headers: auth })).status, 404);
      await waitFor(async () => !(await evaluate(`Boolean(document.querySelector('[aria-label="Trace events"]'))`)), 'cleared trace UI');
      await press('Disable collection');
      await waitFor(async () => !(await snapshot()).enabled, 'diagnostics disabled');
      assert.deepEqual(runtimeIssues, []);
      console.log('Diagnostic traces direct-CDP passed: opt-in, authenticated trace details, JSON export, clear and disable.');
      return;
    }
    if (artifactVerificationTimingOnly) {
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await click('#workspace-projects');
      await waitSelector('#project-context-select');
      const projectId = await evaluate('document.querySelector("#project-context-select")?.value ?? ""');
      assert.ok(projectId, 'The isolated smoke project is selected.');
      const projectUrl = `${apiOrigin}/v1/projects/${encodeURIComponent(projectId)}`;
      const content = '# Verification fixture\n\nSynthetic saved revision.\n';
      const conversationResponse = await fetch(`${projectUrl}/conversations`, {
        method: 'POST', headers: auth, body: JSON.stringify({ title: 'Verification fixture' })
      });
      assert.equal(conversationResponse.status, 201);
      const conversation = await conversationResponse.json();
      const messageResponse = await fetch(`${projectUrl}/conversations/${encodeURIComponent(conversation.id)}/messages`, {
        method: 'POST', headers: auth, body: JSON.stringify({ role: 'assistant', content })
      });
      assert.equal(messageResponse.status, 201);
      const message = await messageResponse.json();
      const artifactResponse = await fetch(`${projectUrl}/artifacts/from-message`, {
        method: 'POST', headers: { ...auth, 'idempotency-key': `verification-smoke-${randomBytes(8).toString('hex')}` },
        body: JSON.stringify({ conversationId: conversation.id, messageId: message.id })
      });
      assert.equal(artifactResponse.status, 201);
      const { artifact } = await artifactResponse.json();
      assert.equal(artifact.sha256, createHash('sha256').update(content).digest('hex'));
      await click('#workspace-artifacts');
      await waitSelector('[aria-label="Verification for revision 1"]');
      const focusButton = async (scope, label) => {
        await waitFor(async () => await evaluate(`Array.from(document.querySelector(${JSON.stringify(scope)})?.querySelectorAll('button:not(:disabled)') ?? []).some(button => button.textContent.trim() === ${JSON.stringify(label)})`), `enabled ${label} control`);
        await evaluate(`(() => { const button = Array.from(document.querySelector(${JSON.stringify(scope)}).querySelectorAll('button:not(:disabled)')).find(item => item.textContent.trim() === ${JSON.stringify(label)}); button.focus(); })()`);
        assert.equal(await evaluate(`document.activeElement?.textContent.trim() === ${JSON.stringify(label)}`), true);
        await press('Enter', 'Enter', 13);
      };
      const verificationScope = '[aria-label="Verification for revision 1"]';
      await focusButton(verificationScope, 'Verify revision 1');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(verificationScope)})?.textContent.includes('Revision 1 · Passed')`), 'successful verification receipt');
      const receiptResponse = await fetch(`${projectUrl}/artifacts/${encodeURIComponent(artifact.id)}/versions/1/verification`, { headers: auth });
      assert.equal(receiptResponse.status, 200);
      const { verification } = await receiptResponse.json();
      assert.equal(verification.projectId, projectId);
      assert.equal(verification.artifactId, artifact.id);
      assert.equal(verification.version, 1);
      assert.equal(verification.outcome, 'passed');
      assert.equal(verification.actualSha256, artifact.sha256);
      assert.ok(Object.values(verification.checks).every(Boolean));
      await focusButton(verificationScope, 'Check in browser');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(verificationScope)})?.textContent.includes('Browser SHA-256 check passed for the saved revision.')`), 'browser digest verification');
      const directory = join(temp, 'verification-timing');
      mkdirSync(directory, { recursive: true });
      await browserCdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
      const downloads = new Map();
      const unsubscribe = browserCdp.onEvent((method, params) => {
        if (method === 'Browser.downloadWillBegin') downloads.set(params.guid, { name: params.suggestedFilename, state: 'inProgress' });
        if (method === 'Browser.downloadProgress' && downloads.has(params.guid)) downloads.get(params.guid).state = params.state;
      });
      const readDownload = async name => {
        await waitFor(() => [...downloads.values()].some(item => item.name === name && item.state === 'completed') && existsSync(join(directory, name)), `${name} download`);
        return JSON.parse(readFileSync(join(directory, name), 'utf8'));
      };
      try {
        await focusButton(verificationScope, 'Download receipt JSON');
        assert.deepEqual(await readDownload('echa-verification-v1.json'), verification);
        await click('#workspace-settings');
        await waitSelector('#diagnostics-heading');
        const diagnosticsScope = 'section:has(#diagnostics-heading)';
        await focusButton(diagnosticsScope, 'Start browser timing sample');
        await waitFor(async () => await evaluate(`document.querySelector('#diagnostics-heading')?.parentElement?.textContent.includes('Browser timing sample is running.')`), 'browser timing sample running');
        await new Promise(resolve => setTimeout(resolve, 250));
        await focusButton(diagnosticsScope, 'Stop browser timing sample');
        await waitFor(async () => await evaluate(`document.querySelector('#diagnostics-heading')?.parentElement?.textContent.includes('Sample duration')`), 'browser timing sample summary');
        await focusButton(diagnosticsScope, 'Download browser timing JSON');
        const sample = await readDownload('echa-browser-timing.json');
        assert.equal(sample.format, 1);
        assert.ok(Number.isFinite(sample.sampleDurationMs) && sample.sampleDurationMs >= 0);
        assert.ok(Number.isFinite(sample.interactions.count) && sample.interactions.count >= 0);
        assert.ok(Number.isFinite(sample.longTasks.totalMs) && sample.longTasks.totalMs >= 0);
        assert.equal(typeof sample.supported.events, 'boolean');
        assert.equal(typeof sample.supported.longTasks, 'boolean');
        assert.deepEqual(Object.keys(sample).sort(), ['format', 'capturedAt', 'sampleDurationMs', 'navigation', 'interactions', 'longTasks', 'supported'].sort());
        assert.deepEqual(runtimeIssues, []);
      } finally { unsubscribe(); }
      console.log('Artifact verification and browser timing direct-CDP passed: persisted receipt, browser digest, and local JSON downloads.');
      return;
    }
    if (dataControlsOnly) {
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('#project-data-export-title'))`), 'project export control');
      const projectId = await evaluate('document.querySelector("#project-context-select")?.value ?? ""');
      assert.ok(projectId);
      const exportProjectUrl = `${apiOrigin}/v1/projects/${encodeURIComponent(projectId)}`;
      const seed = async (url, body, extra = {}) => {
        const response = await fetch(url, { method: 'POST', headers: { ...auth, ...extra }, body: JSON.stringify(body) });
        assert.equal(response.status, 201, `Export fixture creation: ${url}`); return response.json();
      };
      const { agent: exportAgent } = await seed(`${exportProjectUrl}/personal-agents`, { name: 'Export reviewer', goal: 'Review export fixture' });
      const future = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
      await seed(`${exportProjectUrl}/personal-agents/${exportAgent.id}/schedules`, { objective: 'Review tomorrow',
        localDateTime: future, timeZone: 'UTC', misfirePolicy: 'run_once', backgroundAllowed: false },
        { 'idempotency-key': `export-schedule-${randomBytes(8).toString('hex')}` });
      await seed(`${exportProjectUrl}/personal-agents/${exportAgent.id}/event-triggers`, { eventType: 'task.failed',
        objective: 'Review failures', backgroundAllowed: false, notificationsEnabled: false, quietHours: null },
        { 'idempotency-key': `export-trigger-${randomBytes(8).toString('hex')}` });
      const exportConversation = await seed(`${exportProjectUrl}/conversations`, { title: 'Export fixture conversation' });
      const exportMessage = await seed(`${exportProjectUrl}/conversations/${exportConversation.id}/messages`, { role: 'assistant', content: '# Export fixture artifact' });
      await seed(`${exportProjectUrl}/conversations`, { title: 'Export branch', parentId: exportConversation.id });
      const feedbackResponse = await fetch(`${exportProjectUrl}/conversations/${exportConversation.id}/messages/${exportMessage.id}/feedback`, {
        method: 'PUT', headers: { ...auth, 'idempotency-key': `export-feedback-${randomBytes(8).toString('hex')}` }, body: JSON.stringify({ rating: 'positive' })
      });
      assert.equal(feedbackResponse.status, 200);
      await seed(`${exportProjectUrl}/artifacts/from-message`, { conversationId: exportConversation.id, messageId: exportMessage.id },
        { 'idempotency-key': `export-fixture-${randomBytes(8).toString('hex')}` });
      const diagnosticsUrl = `${apiOrigin}/v1/system/diagnostics`;
      const initial = await (await fetch(diagnosticsUrl, { headers: auth })).json();
      assert.equal(initial.enabled, false, 'Diagnostics start disabled.');
      await waitFor(async () => await evaluate(`Array.from(document.querySelector('#diagnostics-heading')?.parentElement?.querySelectorAll('button:not(:disabled)') ?? []).some(button => button.textContent.trim() === 'Enable local collection')`), 'diagnostic controls');
      const diagnosticButton = label => `(() => { const button = Array.from(document.querySelectorAll('#diagnostics-heading')?.[0]?.parentElement?.querySelectorAll('button') ?? []).find(item => item.textContent.trim() === ${JSON.stringify(label)}); if (!button) throw new Error('Diagnostic control missing'); button.click(); })()`;
      await evaluate(diagnosticButton('Enable local collection'));
      await waitFor(async () => (await (await fetch(diagnosticsUrl, { headers: auth })).json()).enabled, 'diagnostics opt-in');
      await waitFor(async () => await evaluate(`document.querySelector('#diagnostics-heading')?.parentElement?.textContent.includes('Collection on')`), 'diagnostic UI enabled');
      await evaluate(diagnosticButton('Disable collection'));
      await waitFor(async () => !(await (await fetch(diagnosticsUrl, { headers: auth })).json()).enabled, 'diagnostics disabled');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('#project-data-export-title'))`), 'project export control');
      const directory = join(temp, 'project-exports');
      mkdirSync(directory, { recursive: true });
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory, eventsEnabled: true });
      await evaluate(`document.querySelector('#project-data-export-title').closest('section').querySelector('button').click()`);
      const fileName = `echa-project-${projectId.slice(0, 8)}.json`;
      await waitFor(() => existsSync(join(directory, fileName)), 'project export download');
      const exported = JSON.parse(readFileSync(join(directory, fileName), 'utf8'));
      assert.equal(exported.schemaVersion, 1);
      assert.equal(exported.project.id, projectId);
      assert.ok(exported.personalAgents.some(agent => agent.name === 'Export reviewer' && agent.goal === 'Review export fixture'));
      assert.ok(exported.artifactVersions.some(version => version.content === '# Export fixture artifact'));
      assert.ok(exported.settings.repository && exported.settings.permissions && exported.settings.execution);
      assert.ok(Array.isArray(exported.attachments) && Array.isArray(exported.history));
      assert.ok(exported.personalAgentSchedules.some(item => item.objective === 'Review tomorrow'));
      assert.ok(exported.personalAgentTriggers.some(item => item.objective === 'Review failures'));
      assert.ok(exported.conversationLinks.some(item => item.parentId === exportConversation.id));
      assert.ok(exported.messageFeedback.some(item => item.messageId === exportMessage.id && item.rating === 'positive'));
      await waitFor(async () => await evaluate(`document.querySelector('#project-data-export-title').closest('section').textContent.includes('download started')`), 'project export confirmation');
      const metadataButton = `Array.from(document.querySelectorAll('#project-data-export-title')[0].closest('section').querySelectorAll('button')).find(button => button.textContent.trim() === 'Download workspace metadata')`;
      assert.equal(await evaluate(`Boolean((${metadataButton}).disabled)`), true, 'Metadata export requires an explicit selection.');
      await evaluate(`Array.from(document.querySelectorAll('#project-data-export-title')[0].closest('section').querySelectorAll('label')).find(label => label.textContent.trim() === 'Conversation summaries').querySelector('input').click()`);
      for (const label of ['Task status', 'Memory metadata', 'Indexed source metadata', 'Project settings', 'Activity history metadata']) {
        await evaluate(`Array.from(document.querySelectorAll('#project-data-export-title')[0].closest('section').querySelectorAll('label')).find(label => label.textContent.trim() === ${JSON.stringify(label)}).querySelector('input').click()`);
      }
      await waitFor(async () => await evaluate(`!(${metadataButton}).disabled`), 'selected workspace metadata');
      await evaluate(`(${metadataButton}).click()`);
      const metadataFile = `echa-workspace-${projectId.slice(0, 8)}.json`;
      await waitFor(() => existsSync(join(directory, metadataFile)), 'workspace metadata download');
      const metadata = JSON.parse(readFileSync(join(directory, metadataFile), 'utf8'));
      assert.equal(metadata.kind, 'echa-project-workspace-metadata');
      assert.equal(metadata.project.id, projectId);
      assert.deepEqual(metadata.sections, ['conversations', 'tasks', 'memories', 'knowledge', 'settings', 'history']);
      assert.ok(Array.isArray(metadata.conversations));
      assert.ok(Array.isArray(metadata.tasks) && Array.isArray(metadata.memories) && Array.isArray(metadata.knowledge) && Array.isArray(metadata.history));
      assert.ok(metadata.settings.maxSteps >= 1 && metadata.settings.maxSteps <= 12);
      assert.equal(metadata.artifacts, undefined);
      await waitFor(async () => await evaluate(`document.querySelector('#project-data-export-title').closest('section').textContent.includes('Workspace metadata download started')`), 'workspace metadata confirmation');
      assert.deepEqual(runtimeIssues, []);
      console.log('Data controls direct-CDP passed: local diagnostics opt-in and disable, authenticated project JSON and selected workspace metadata downloads.');
      return;
    }
    if (projectPermissionsOnly) {
      assert.ok(production, 'Run project permission smoke against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      const firstId = await evaluate('document.querySelector("#project-context-select")?.value ?? ""');
      assert.ok(firstId);
      const permissionPath = id => `${apiOrigin}/v1/projects/${encodeURIComponent(id)}/permissions`;
      const initialResponse = await fetch(permissionPath(firstId), { headers });
      assert.equal(initialResponse.status, 200);
      const initial = await initialResponse.json();
      assert.equal(initial.workspaceWrites, 'approval-required');
      assert.equal(initial.terminal, 'enabled');
      await waitFor(async () => await evaluate(`document.querySelector('.project-privacy select[id$="-writes"]')?.value === 'approval-required' &&
        document.querySelector('.project-privacy select[id$="-terminal"]')?.value === 'enabled'`), 'project permission defaults in Projects');
      assert.deepEqual(JSON.parse(await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('.project-privacy-options > label')).filter(label =>
        ['Workspace changes', 'Terminal access'].includes(label.textContent?.trim())).map(label =>
        ({ text:label.textContent?.trim(), linked:Boolean(document.getElementById(label.htmlFor)) })))`)),
      [{ text: 'Workspace changes', linked: true }, { text: 'Terminal access', linked: true }]);
      await evaluate(`(() => { const select = document.querySelector('.project-privacy select[id$="-writes"]');
        select.value = 'disabled'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitFor(async () => (await (await fetch(permissionPath(firstId), { headers })).json()).workspaceWrites === 'disabled',
        'workspace change permission persisted');
      await waitFor(async () => await evaluate(`!document.querySelector('.project-privacy select[id$="-terminal"]')?.disabled`),
        'the permission save completed before the next selection');
      await evaluate(`(() => { const select = document.querySelector('.project-privacy select[id$="-terminal"]');
        select.value = 'disabled'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await waitFor(async () => {
        const policy = await (await fetch(permissionPath(firstId), { headers })).json();
        return policy.workspaceWrites === 'disabled' && policy.terminal === 'disabled' && policy.revision === initial.revision + 2;
      }, 'both permissions persisted with exact revision increments');
      const denied = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(firstId)}/terminal/run`, {
        method: 'POST', headers, body: JSON.stringify({ command: 'node-version' }) });
      assert.equal(denied.status, 403, 'Backend blocks a harmless command for a terminal-disabled project.');
      assert.equal((await denied.json()).error, 'PROJECT_PERMISSION_DENIED');
      const deniedWriteApproval = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(firstId)}/tasks/nonexistent/approvals/workspace-write`, {
        method: 'POST', headers, body: '{}' });
      assert.equal(deniedWriteApproval.status, 403, 'Backend blocks new workspace-write approvals for the disabled project.');
      assert.equal((await deniedWriteApproval.json()).error, 'PROJECT_PERMISSION_DENIED');
      await type('#new-project-name', 'CDP permission isolation project');
      await click('.projects-create button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value !== ${JSON.stringify(firstId)} &&
        document.querySelector('.project-privacy select[id$="-terminal"]')?.value === 'enabled'`),
        'second project loads independent defaults');
      const secondId = await evaluate('document.querySelector("#project-context-select")?.value ?? ""');
      const second = await (await fetch(permissionPath(secondId), { headers })).json();
      assert.equal(second.workspaceWrites, 'approval-required');
      assert.equal(second.terminal, 'enabled');
      await evaluate(`(() => { const select = document.querySelector('#project-context-select'); select.value = ${JSON.stringify(firstId)};
        select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`document.querySelector('.project-privacy select[id$="-writes"]')?.value === 'disabled' &&
        document.querySelector('.project-privacy select[id$="-terminal"]')?.value === 'disabled'`), 'project A permission isolation');
      await cdp.send('Page.reload');
      await waitSelector('#api-token'); await type('#api-token', token); await click('.unlock-card .primary-button');
      await waitSelector('.sidebar'); await click('#workspace-projects');
      await evaluate(`(() => { const select = document.querySelector('#project-context-select'); select.value = ${JSON.stringify(firstId)};
        select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`document.querySelector('.project-privacy select[id$="-writes"]')?.value === 'disabled' &&
        document.querySelector('.project-privacy select[id$="-terminal"]')?.value === 'disabled'`), 'permission reload persistence');
      await screenshot(join(evidenceDir, 'dots-project-permissions-cdp.png'));
      assert.deepEqual(runtimeIssues, []);
      console.log('Project permissions production direct-CDP passed: labelled UI, revisioned saves, backend denial, project isolation, reload persistence.');
      return;
    }
    if (projectPrivacyOnly) {
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('#project-privacy-mode') && !document.querySelector('#project-privacy-mode').disabled)`), 'project privacy control');
      const projectId = await evaluate('document.querySelector("#project-context-select")?.value ?? ""');
      assert.ok(projectId);
      assert.equal(await evaluate('document.querySelector("#project-privacy-mode").value'), 'cloud-assisted');
      await evaluate(`(() => { const select = document.querySelector('#project-privacy-mode'); select.value = 'local-only'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${projectId}/privacy`, { headers: auth });
        return response.ok && (await response.json()).privacy === 'local-only';
      }, 'persisted local-only project privacy');
      await waitFor(async () => await evaluate(`document.querySelector('.project-privacy [role=status]')?.textContent.includes('saved')`), 'privacy save confirmation').catch(async error => {
        throw new Error(`${error.message}: ${await evaluate('document.querySelector(".project-privacy")?.outerHTML ?? "missing"')}`);
      });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 390'), 'mobile privacy viewport');
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'Privacy settings fit the phone viewport.');
      assert.equal(await evaluate('document.querySelector("#project-privacy-mode").getBoundingClientRect().height >= 44'), true);
      await evaluate('document.querySelector(".project-privacy").scrollIntoView({block:"center"})');
      await screenshot(join(evidenceDir, 'project-privacy-mobile-cdp.png'));
      assert.deepEqual(runtimeIssues, []);
      console.log('Project privacy direct-CDP passed: saved local-only policy through the UI and verified mobile layout.');
      return;
    }
    if (developerInferenceOnly) {
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers: auth })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id);
      writeFileSync(join(smokeWorkspace, 'src', 'types.ts'), 'export type Amount = number;');
      writeFileSync(join(smokeWorkspace, 'src', 'check.ts'), 'import type { Amount } from "./types"; export const amount: Amount = "wrong";');
      const objective = 'Inspect src/check.ts. Use workspace_readText for src/check.ts and workspace_validateSources to check the saved TypeScript sources. Then call task_recordCompletion with the observed error and file path for independent review. Do not edit files.';
      await ensureChatWorkspace();
      await waitSelector('#workspace-root');
      await replace('#workspace-root', smokeWorkspace);
      if (await evaluate('document.querySelector(".segmented button.active")?.textContent?.trim()') !== 'Local only') await click('.segmented button:first-child');
      await waitFor(async () => await evaluate('Array.from(document.querySelectorAll("#model-select option")).some(option => option.textContent.includes("qwen2.5:3b"))'),
        'the actual local Qwen model', 30000);
      await evaluate(`(() => { const select = document.querySelector('#model-select');
        const option = Array.from(select.options).find(item => item.textContent.includes('qwen2.5:3b'));
        select.value = option.value; select.dispatchEvent(new Event('change', { bubbles:true })); })()`);
      const taskResponse = await fetch(`${apiOrigin}/v1/projects/${project.id}/tasks`, { method:'POST',
        headers: { ...auth, 'idempotency-key': 'developer-live-' + randomBytes(8).toString('hex') }, body: JSON.stringify({ objective }) });
      assert.equal(taskResponse.status, 201);
      const task = await taskResponse.json();
      await click('#workspace-developer');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.developer-task-button[data-task-id=${JSON.stringify(task.id)}]'))`), 'live engineering task');
      await click(`.developer-task-button[data-task-id=${JSON.stringify(task.id)}]`);
      await click('.developer-task-detail button');
      let finalTask;
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${project.id}/tasks/${task.id}`, { headers: auth });
        finalTask = await response.json();
        return ['verifying','blocked','failed','cancelled'].includes(finalTask.state);
      }, 'actual local engineering inference', 240000);
      const db = new DatabaseSync(join(temp, 'echa.db'));
      let effects;
      try {
        effects = db.prepare('SELECT tool_id AS tool, state, result FROM tool_effects WHERE project_id=? AND task_id=?').all(project.id, task.id);
      } finally { db.close(); }
      assert.equal(finalTask.state, 'verifying', 'The model must report completion for independent review.');
      assert.ok(effects.some(item => item.tool === 'workspace.readText' && item.state === 'succeeded'), 'The real model read the source.');
      assert.ok(effects.some(item => item.tool === 'workspace.validateSources' && item.state === 'succeeded'), 'The real model invoked source validation.');
      const validation = effects.find(item => item.tool === 'workspace.validateSources' && item.state === 'succeeded');
      const diagnostics = JSON.parse(validation.result).diagnostics;
      assert.ok(diagnostics.some(item => item.code === 2322 && item.path === 'src/check.ts'), 'Actual validation detected the fixture type error.');
      console.log('Real local Ollama engineering task passed through the production UI and native tool registry; source read and TypeScript validation succeeded. Independent task review remains required.');
      return;
    }
    if (developerFilesOnly) {
      const developerAuth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projectResponse = await fetch(`${apiOrigin}/v1/projects`, { headers: developerAuth });
      assert.equal(projectResponse.status, 200, 'The Developer workspace uses an authenticated persisted project.');
      const project = (await projectResponse.json()).projects.find(project => project.name === 'CDP smoke project');
      assert.ok(project, 'The project exists before the task is created.');
      const unique = randomBytes(6).toString('hex');
      const objective = `Inspect the safe fixture files for ${unique}`;

      await ensureChatWorkspace();
      await waitSelector('#workspace-root');
      await replace('#workspace-root', smokeWorkspace);
      assert.equal(await evaluate('document.querySelector("#workspace-root")?.value'), smokeWorkspace,
        'The browser UI retains the selected task workspace before task execution.');
      const activePrivacy = await evaluate('document.querySelector(".segmented button.active")?.textContent?.trim()');
      if (activePrivacy !== 'Local only') await click('.segmented button:first-child');
      await waitFor(async () => await evaluate('document.querySelector(".segmented button.active")?.textContent?.trim() === "Local only"'),
        'the local-only privacy setting for the isolated workspace task');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(option => option.textContent?.includes('echa-developer-files-test-model'))`),
        'the explicitly named local Developer integration adapter');
      await evaluate(`(() => {
        const select = document.querySelector('#model-select');
        const option = Array.from(select?.options ?? []).find(item => item.textContent?.includes('echa-developer-files-test-model'));
        if (!select || !option) throw new Error('The Developer integration adapter is unavailable.');
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent?.includes('echa-developer-files-test-model')`),
        'the explicitly selected local Developer integration adapter');

      const taskResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
        method: 'POST', headers: { ...developerAuth, 'idempotency-key': `developer-files-${unique}` },
        body: JSON.stringify({ objective })
      });
      assert.equal(taskResponse.status, 201, 'The saved engineering task is persisted through the authenticated task API.');
      const task = await taskResponse.json();
      await click('#workspace-developer');
      await waitFor(async () => await evaluate('document.querySelector(".app-shell")?.dataset.primaryView === "developer"'),
        'the Developer workspace');
      await waitSelector('#remote-worker-name');
      await replace('#remote-worker-name', 'Browser test worker');
      await click('section[aria-labelledby="remote-workers-title"] form:first-of-type button');
      await waitFor(async () => await evaluate('Boolean(document.querySelector("[aria-label=\\"One-time worker credential\\"]"))'),
        'the one-time worker credential');
      await evaluate(`Array.from(document.querySelectorAll('section[aria-labelledby="remote-workers-title"] button')).find(button => button.textContent === 'Hide credential')?.click()`);
      await replace('#remote-job-input', 'First sentence. Second sentence.');
      await click('section[aria-labelledby="remote-workers-title"] form:nth-of-type(2) button');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/remote-workers`, { headers: developerAuth });
        const data = await response.json();
        return data.workers.length === 1 && data.jobs.some(job => job.state === 'queued');
      }, 'the persisted remote worker and queued text job');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.developer-task-button[data-task-id=${JSON.stringify(task.id)}]'))`),
        'the persisted task in the Developer task rail');
      await click(`.developer-task-button[data-task-id=${JSON.stringify(task.id)}]`);
      await waitFor(async () => await evaluate(`document.querySelector('.developer-task-detail')?.textContent.includes(${JSON.stringify(objective)})`),
        'the exact task detail');
      assert.equal(await accessibleName('.developer-task-detail button'), 'Run this task', 'The selected task exposes a named run action.');
      await evaluate(`(() => {
        const original = window.fetch.bind(window);
        window.__echaDeveloperRunPayload = null;
        window.fetch = async (input, init = {}) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (new URL(url, location.href).pathname.endsWith('/tasks/run-next') && typeof init.body === 'string') {
            try { window.__echaDeveloperRunPayload = JSON.parse(init.body); } catch {}
          }
          return original(input, init);
        };
      })()`);
      await click('.developer-task-detail button');
      await waitFor(async () => await evaluate('Boolean(window.__echaDeveloperRunPayload)'), 'the UI task execution request payload');
      assert.equal(await evaluate('window.__echaDeveloperRunPayload?.workspaceRoot'), smokeWorkspace,
        'The exact task execution request is bound to the selected workspace folder.');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}`, { headers: developerAuth });
        return response.ok && (await response.json()).state === 'running' && citationProvider.developerFilesState.calls === 1;
      }, 'the task started from the Developer interface with its exact verified workspace folder');

      const files = '.developer-files-panel';
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Workspace details"]')?.textContent.includes('Commit'))`),
        'the real Git branch and commit in workspace details');
      const contextResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}/workspace/context`, { headers: developerAuth });
      assert.equal(contextResponse.status, 200);
      const workspaceContext = await contextResponse.json();
      assert.equal(workspaceContext.location, 'local');
      assert.match(workspaceContext.git.commit, /^[a-f0-9]{40}$/);
      assert.equal(realpathSync(workspaceContext.execution.workingDirectory), realpathSync(smokeWorkspace), 'The authenticated workspace details show the exact authorized directory.');
      assert.equal(workspaceContext.execution.location, 'local');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Workspace details"]')?.textContent.includes('Working directory'))`),
        'the actual execution host and working directory in Developer');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Execution environments"]')?.textContent.includes('restricted filesystem'))`),
        'the available and unavailable execution boundaries');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.developer-activity')?.textContent.includes('Execution environment authorized'))`),
        'the durable execution policy in the engineering timeline');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${files} .developer-file-list`)})?.textContent.includes('src')`),
        'the task-bound workspace directory listing').catch(async error => {
          const [workspaceResponse, taskState] = await Promise.all([
            fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}/workspace/files`, { headers: developerAuth }),
            fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}`, { headers: developerAuth })
          ]);
          const workspaceBody = await workspaceResponse.json().catch(() => ({}));
          const stateBody = await taskState.json().catch(() => ({}));
          const payload = await evaluate('window.__echaDeveloperRunPayload ?? null');
          const smokeDb = new DatabaseSync(join(temp, 'echa.db'));
          const binding = smokeDb.prepare('SELECT 1 AS bound FROM task_workspace_bindings WHERE project_id=? AND task_id=?').get(project.id, task.id);
          smokeDb.close();
          const panelText = await evaluate(`document.querySelector(${JSON.stringify(files)})?.textContent?.slice(0, 600) ?? 'panel missing'`);
          throw new Error(`${error.message}; task=${stateBody.state ?? 'unknown'}; workspaceStatus=${workspaceResponse.status}; ` +
            `workspaceError=${workspaceBody.error ?? 'none'}; panel=${JSON.stringify(panelText)}; ` +
            `adapterCalls=${citationProvider.developerFilesState.calls}; binding=${Boolean(binding)}; ` +
            `requestHasWorkspace=${Boolean(payload?.workspaceRoot)}; requestTaskMatches=${payload?.taskId === task.id}`);
        });
      const workspaceListing = await evaluate(`JSON.stringify({text:document.querySelector(${JSON.stringify(files)})?.textContent ?? '',
        hasAbsoluteRoot:Array.from(document.querySelector(${JSON.stringify(files)})?.querySelectorAll('.developer-file-list') ?? []).some(element => element.textContent?.includes(${JSON.stringify(smokeWorkspace)}))})`);
      const listingState = JSON.parse(workspaceListing);
      assert.equal(listingState.hasAbsoluteRoot, false, 'File listings use relative paths even when the authorized details show the working directory.');
      await click(`${files} .developer-file-list button[aria-label="Open file preview.html"]`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Local HTML preview"] button'))`), 'the saved HTML preview control');
      assert.equal(await evaluate(`Boolean(document.querySelector('[aria-label="Local HTML preview"] iframe'))`), false, 'Preview does not execute automatically.');
      await click('[aria-label="Local HTML preview"] button');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Local HTML preview"] iframe')?.getAttribute('src')?.startsWith('/sandbox-apps/'))`), 'the isolated workspace preview');
      assert.equal(await evaluate(`document.querySelector('[aria-label="Local HTML preview"] iframe')?.getAttribute('sandbox')`), 'allow-scripts');
      const previewFrame = await waitFor(async () => {
        const { targetInfos } = await browserCdp.send('Target.getTargets');
        return targetInfos.find(target => target.type === 'iframe' && target.url.startsWith(webOrigin + '/sandbox-apps/')) ?? null;
      }, 'the isolated preview frame target');
      const previewSession = await browserCdp.send('Target.attachToTarget', { targetId: previewFrame.targetId, flatten: true });
      try {
        const state = await browserCdp.send('Runtime.evaluate', { expression: `JSON.stringify({origin:self.origin, title:document.querySelector('button')?.textContent})`, returnByValue: true }, 10000, previewSession.sessionId);
        assert.deepEqual(JSON.parse(state.result.value), { origin: 'null', title: 'Preview ready' }, 'Saved HTML runs with an opaque origin.');
      } finally { await browserCdp.send('Target.detachFromTarget', { sessionId: previewSession.sessionId }); }
      await click('[aria-label="Local HTML preview"] button');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(`${files} .developer-file-list button`)}))
        .some(button => button.getAttribute('aria-label') === 'Open file .env')`), false, 'Private environment files stay hidden in the UI.');
      await click(`${files} .developer-file-list button[aria-label="Open folder src"]`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(`${files} .developer-file-list button[aria-label="Open file index.ts"]`)}))`),
        'the project source file');
      await click(`${files} .developer-file-list button[aria-label="Open file index.ts"]`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.monaco-editor textarea[aria-label="Code editor for src/index.ts"]'))`),
        'the accessible, lazy-loaded Monaco editor').catch(async error => {
          const editorState = await evaluate(`JSON.stringify({
            hostExists:Boolean(document.querySelector('.monaco-editor-host')),
            shellText:document.querySelector('.developer-monaco-shell')?.textContent?.slice(0,400) ?? '',
            monacoExists:Boolean(document.querySelector('.monaco-editor')),
            textareas:Array.from(document.querySelectorAll('.monaco-editor textarea'), area => ({label:area.getAttribute('aria-label'),role:area.getAttribute('role'),placeholder:area.getAttribute('placeholder'),className:area.className})),
            panels:document.querySelector(${JSON.stringify(files)})?.textContent?.slice(-500) ?? ''
          })`);
          throw new Error(`${error.message}; editor=${editorState}; runtime=${JSON.stringify(runtimeIssueDetails.slice(-8))}; ` +
            `failedAssets=${JSON.stringify(failedBrowserAssets.slice(-8))}`);
        });
      await waitFor(async () => await evaluate(`(() => {
        const rendered = document.querySelector('.developer-monaco-shell')?.textContent ?? '';
        return rendered.replaceAll('\\u00a0', ' ').replace(/\\s+/g, ' ').includes('export const greeting = "ECHA workspace fixture";');
      })()`),
        'the actual task-bound file contents').catch(async error => {
          const editorState = await evaluate(`JSON.stringify({
            shellText:document.querySelector('.developer-monaco-shell')?.textContent?.slice(0,500) ?? '',
            shellVisibleText:document.querySelector('.developer-monaco-shell')?.innerText?.slice(0,500) ?? '',
            viewLines:Array.from(document.querySelectorAll('.developer-monaco-shell .view-line'), line => line.textContent).slice(0,5),
            editorHost:document.querySelector('.developer-monaco-shell .monaco-editor-host')?.outerHTML.slice(0,300) ?? '',
            editorLabels:Array.from(document.querySelectorAll('.developer-monaco-shell textarea'), area => area.getAttribute('aria-label'))
          })`);
          const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}/workspace/file?path=src%2Findex.ts`, { headers: developerAuth });
          const apiState = await response.json().catch(() => ({}));
          throw new Error(`${error.message}; editor=${editorState}; fileApiStatus=${response.status}; fileApiContentMatches=${apiState.text === 'export const greeting = "ECHA workspace fixture";\n'}`);
        });
      await screenshot(join(evidenceDir, `developer-files-${unique}-desktop-cdp.png`));

      await type(`${files} .developer-file-search input`, 'ECHA workspace fixture');
      await click(`${files} .developer-file-search button[type="submit"]`);
      await waitFor(async () => await evaluate(`document.querySelector('.developer-file-results')?.textContent.includes('src/index.ts')`),
        'workspace content search results');

      await click('.monaco-editor .view-lines');
      await press('a', 'KeyA', 65, 2);
      await cdp.send('Input.insertText', { text: 'const broken: = ;\n' });
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.developer-diagnostics li button'))`),
        'local TypeScript source diagnostics for the invalid draft');
      assert.equal(await evaluate(`document.querySelector('.developer-diagnostics')?.open`), true, 'Diagnostics expand for reported errors.');
      await press('a', 'KeyA', 65, 2);
      const replacement = 'export const greeting = "Reviewed by the Developer workspace";\n';
      await cdp.send('Input.insertText', { text: replacement });
      await waitFor(async () => await evaluate(`document.querySelector('.developer-file-footer p')?.textContent.includes('Unsaved local draft') &&
        document.querySelector('.developer-file-footer button')?.disabled === false`), 'the changed browser-local editor draft');
      assert.equal(await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}/workspace/file?path=src%2Findex.ts`,
        { headers: developerAuth }).then(async response => response.ok && (await response.json()).text === 'export const greeting = "ECHA workspace fixture";\n'),
      true, 'Editing remains local until a reviewed patch is submitted.');
      await click('.developer-file-modes button:nth-child(2)');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.developer-monaco-shell .monaco-diff-editor'))`),
        'the read-only Monaco comparison');
      await waitFor(async () => await evaluate(`document.querySelector('.developer-diff-status')?.textContent === 'Comparison ready'`),
        'the completed Monaco diff calculation');
      const comparison = JSON.parse(await evaluate(`JSON.stringify({
        labels:Array.from(document.querySelectorAll('.developer-monaco-shell textarea'), item => item.getAttribute('aria-label')),
        text:document.querySelector('.developer-monaco-shell')?.textContent.replaceAll('\\u00a0',' ') ?? '',
        selected:document.querySelector('.developer-file-modes button:nth-child(2)')?.getAttribute('aria-pressed')
      })`));
      assert.equal(comparison.selected, 'true', 'The comparison mode is announced as selected.');
      assert.ok(comparison.text.includes('ECHA workspace fixture') && comparison.text.includes('Reviewed by the Developer workspace'),
        'The comparison displays the saved and draft content.');
      await click('.developer-file-modes button:first-child');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.developer-monaco-shell .monaco-editor textarea[aria-label="Code editor for src/index.ts"]'))`),
        'the restored editable draft');
      await click('.developer-file-modes button:nth-child(3)');
      await waitFor(async () => await evaluate(`document.querySelector('.developer-git-diff .developer-diff-status')?.textContent.includes('Committed HEAD')`),
        'the committed Git comparison');
      await waitFor(async () => await evaluate(`document.querySelector('.developer-git-diff .developer-diff-view .developer-diff-status')?.textContent === 'Comparison ready'`),
        'the calculated Git comparison');
      const gitComparison = await evaluate(`document.querySelector('.developer-git-diff .developer-monaco-shell, .developer-git-diff .monaco-diff-editor')?.textContent.replaceAll('\\u00a0',' ') ?? document.querySelector('.developer-git-diff .monaco-editor-host')?.textContent.replaceAll('\\u00a0',' ') ?? ''`);
      assert.ok(gitComparison.includes('Original committed fixture') && gitComparison.includes('ECHA workspace fixture'), 'Git diff displays the committed and saved contents.');
      await click('.developer-file-modes button:first-child');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.developer-monaco-shell .monaco-editor textarea[aria-label="Code editor for src/index.ts"]'))`),
        'the draft after returning from Git diff');
      await click('.developer-file-footer button');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('section[aria-label="Patch proposal preview"]'))`),
        'the exact proposed file contents in the review panel');
      assert.equal(await evaluate('document.querySelector("#developer-patch-after")?.textContent'), replacement,
        'The reviewed patch matches the exact local editor draft.');
      await click('section[aria-label="Patch proposal preview"] button');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('section[aria-label="Approved patch actions"] button'))`),
        'explicit approval for the exact replacement');
      await click('section[aria-label="Approved patch actions"] button');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}/workspace/file?path=src%2Findex.ts`, { headers: developerAuth });
        return response.ok && (await response.json()).text === replacement;
      }, 'the approved replacement written to the exact project file');

      // A saved cross-file error must reach the UI through the production compiler worker.
      writeFileSync(join(smokeWorkspace, 'src', 'types.ts'), 'export type Amount = number;');
      writeFileSync(join(smokeWorkspace, 'src', 'check.ts'), 'import type { Amount } from "./types"; export const amount: Amount = "wrong";');
      await click('.developer-validation button');
      await waitFor(async () => await evaluate(`document.querySelector('.developer-validation')?.textContent.includes('TS2322')`),
        'cross-file TypeScript validation in the Developer workspace');
      assert.equal(await evaluate(`document.querySelector('.developer-validation')?.textContent.includes('src/check.ts')`), true,
        'Validation identifies the workspace-relative source.');
      writeFileSync(join(smokeWorkspace, 'src', 'check.ts'), 'import type { Amount } from "./types"; export const amount: Amount = 42;');
      await click('.developer-validation button:nth-of-type(2)');
      await waitFor(async () => await evaluate(`document.querySelector('.developer-build-results')?.textContent.includes('In-memory build succeeded')`),
        'the actual in-memory TypeScript build');
      assert.equal(await evaluate(`document.querySelector('.developer-build-results')?.textContent.includes('src/check.js')`), true);
      await waitFor(async () => await evaluate(`document.querySelector('[aria-label="Verification history"]')?.textContent.includes('Source matches')`),
        'persisted current build evidence in the workspace');
      writeFileSync(join(smokeWorkspace, 'src', 'check.ts'), 'import type { Amount } from "./types"; export const amount: Amount = "wrong";');
      await click('[aria-label="Verification history"] button');
      await waitFor(async () => await evaluate(`document.querySelector('[aria-label="Verification history"]')?.textContent.includes('Source changed')`),
        'stale build evidence after a saved source change');
      await click('.developer-validation button:first-of-type');
      await waitFor(async () => await evaluate(`document.querySelector('.developer-validation')?.textContent.includes('TS2322')`), 'refreshed diagnostic');
      if (process.env.ECHA_TEST_DOCKER === '1') {
        writeFileSync(join(smokeWorkspace, 'sum.js'), 'export const sum = (a,b) => a+b;');
        writeFileSync(join(smokeWorkspace, 'sum.test.js'), 'import test from "node:test"; import assert from "node:assert/strict"; import {sum} from "./sum.js"; test("sum", () => assert.equal(sum(2,3),5));');
        writeFileSync(join(smokeWorkspace, 'sum.test.ts'), 'import test from "node:test"; import assert from "node:assert/strict"; import {sum} from "./sum.js"; const expected: number = 5; test("typed sum", () => assert.equal(sum(2,3), expected));');
        await click('[aria-label="Isolated Node tests"] button');
        await waitFor(async () => await evaluate(`document.querySelector('[aria-label="Isolated Node tests"]')?.textContent.includes('Tests passed')`),
          'real isolated Node tests in the production UI', 60000).catch(async error => {
            const panel = await evaluate(`document.querySelector('[aria-label="Isolated Node tests"]')?.textContent`);
            throw new Error(error.message + '; panel=' + panel);
          });
        assert.equal(await evaluate(`document.querySelector('[aria-label="Isolated Node tests"]')?.textContent.includes('2 test files')`), true,
          'The runner discovers both JavaScript and TypeScript tests.');
      }
      await click('.developer-validation li button');
      await waitFor(async () => await evaluate(`document.querySelector('.developer-monaco-shell .monaco-editor textarea[aria-label="Code editor for src/check.ts"]') !== null`),
        'navigation from a validation diagnostic to the source editor');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      const mobile = JSON.parse(await evaluate(`JSON.stringify({width:innerWidth,documentWidth:document.documentElement.scrollWidth,
        editorWidth:document.querySelector('.developer-files-panel')?.getBoundingClientRect().width ?? 0,
        submitVisible:Boolean(document.querySelector('.developer-files-panel .developer-file-footer button')?.getClientRects().length)})`));
      assert.equal(mobile.width, 390, 'The integrated Developer editor is checked at a phone viewport.');
      assert.ok(mobile.documentWidth <= 390, `Developer files overflow at 390px (${mobile.documentWidth}px).`);
      assert.ok(mobile.editorWidth > 0 && mobile.submitVisible, 'The editor and its review control remain visible on mobile.');
      await screenshot(join(evidenceDir, `developer-files-${unique}-mobile-cdp.png`));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await click('[aria-label="File checkpoints"] button:first-of-type');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="File checkpoints"] li button'))`), 'the applied file checkpoint');
      await click('[aria-label="File checkpoints"] li button');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Patch proposal preview"]'))`), 'the restoration review');
      assert.equal(await evaluate(`document.querySelector('#developer-patch-after')?.textContent`), 'export const greeting = "ECHA workspace fixture";\n',
        'Restoration proposes the exact prior contents.');
      await click('[aria-label="Patch proposal preview"] button:first-of-type');
      await waitFor(async () => await evaluate(`!document.querySelector('[aria-label="Patch proposal preview"]') && Boolean(document.querySelector('[aria-label="Approved patch actions"] button'))`), 'restoration approval');
      await click('[aria-label="Approved patch actions"] button:first-of-type');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}/workspace/file?path=src%2Findex.ts`, { headers: developerAuth });
        return response.ok && (await response.json()).text === 'export const greeting = "ECHA workspace fixture";\n';
      }, 'the reviewed checkpoint restoration');
      await click('.developer-task-detail button');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}`, { headers: developerAuth });
        return response.ok && (await response.json()).state === 'cancelled' && citationProvider.developerFilesState.abortedCalls === 1;
      }, 'cancellation of the bounded test-provider task after the file review journey');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Engineering follow-up"]'))`), 'the follow-up form');
      await type('#developer-follow-up-instruction', 'Inspect the restored file and report the result.');
      await click('[aria-label="Engineering follow-up"] button[type="submit"]');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, { headers: developerAuth });
        return response.ok && (await response.json()).tasks.some(item => item.objective === 'Inspect the restored file and report the result.' && item.state === 'queued');
      }, 'the queued engineering follow-up');
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssueDetails.slice(-8).join(', ') || 'no runtime errors'}.`);
      console.log('Developer workspace direct-CDP passed: the UI started a project task with its selected workspace, safely listed and searched real files, loaded Monaco on demand, preserved an unsubmitted draft, submitted a hash-bound review, applied only after explicit approval, kept private files and absolute roots hidden, and fit a 390px viewport. Its task used an explicitly named deterministic local test adapter; this is application integration evidence, not production inference.');
      return;
    }
    if (projectAgentsOnly) {
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id);
      const createAgent = async name => {
        const response = await fetch(`${apiOrigin}/v1/projects/${project.id}/personal-agents`, {
          method: 'POST', headers, body: JSON.stringify({ name, goal: 'Scoped project navigation fixture' })
        });
        assert.equal(response.status, 201);
        return (await response.json()).agent;
      };
      const first = await createAgent('Workspace first agent');
      const second = await createAgent('Workspace second agent');
      for (const objective of ['Workspace first task', 'Workspace second task']) {
        const response = await fetch(`${apiOrigin}/v1/projects/${project.id}/tasks`, {
          method: 'POST', headers, body: JSON.stringify({ objective })
        });
        assert.equal(response.status, 201);
      }
      await click('#workspace-projects');
      await waitSelector('#project-personal-agents-title');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Open personal agent: Workspace first agent"]') && document.querySelector('[aria-label="Open personal agent: Workspace second agent"]'))`), 'project agent links');
      await click('[aria-label="Open personal agent: Workspace first agent"]');
      await waitFor(async () => await evaluate(`document.querySelector('#agent-profile-title')?.textContent === 'Workspace first agent'`), 'exact first agent');
      await click('#workspace-projects');
      await waitSelector('#project-personal-agents-title');
      await click('[aria-label="Open personal agent: Workspace second agent"]');
      await waitFor(async () => await evaluate(`document.querySelector('#agent-profile-title')?.textContent === 'Workspace second agent'`), 'exact second agent');
      await click('#workspace-projects');
      await waitSelector('[aria-label="Open task: Workspace first task"]');
      await click('[aria-label="Open task: Workspace first task"]');
      await waitFor(async () => await evaluate(`document.querySelector('#selected-task-title')?.textContent === 'Workspace first task'`), 'exact first task');
      await click('#workspace-projects');
      await waitSelector('[aria-label="Open task: Workspace second task"]');
      await click('[aria-label="Open task: Workspace second task"]');
      await waitFor(async () => await evaluate(`document.querySelector('#selected-task-title')?.textContent === 'Workspace second task'`), 'exact second task');
      assert.notEqual(first.id, second.id);
      assert.deepEqual(runtimeIssues, []);
      console.log('Project workspace direct-CDP passed: scoped lists and exact agent and task navigation.');
      return;
    }
    if (projectContentsOnly) {
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projectResponse = await fetch(`${apiOrigin}/v1/projects`, { headers: auth });
      assert.equal(projectResponse.status, 200, 'The content browser uses the authenticated project API.');
      const projectA = (await projectResponse.json()).projects.find(project => project.name === 'CDP smoke project');
      assert.ok(projectA, 'The first project exists before adding project contents.');

      const createContents = async (projectId, conversationTitle, bodyText, key) => {
        const conversationResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(projectId)}/conversations`, {
          method: 'POST', headers: auth, body: JSON.stringify({ title: conversationTitle })
        });
        assert.equal(conversationResponse.status, 201, 'A conversation is created through the scoped API.');
        const conversation = await conversationResponse.json();
        const messageResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversation.id)}/messages`, {
          method: 'POST', headers: auth, body: JSON.stringify({ role: 'assistant', content: bodyText })
        });
        assert.equal(messageResponse.status, 201, 'The saved assistant source is project scoped.');
        const message = await messageResponse.json();
        const artifactResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(projectId)}/artifacts/from-message`, {
          method: 'POST', headers: { ...auth, 'idempotency-key': `project-contents-${key}` },
          body: JSON.stringify({ conversationId: conversation.id, messageId: message.id })
        });
        assert.equal(artifactResponse.status, 201, 'A saved document is created from the exact project message.');
        return { conversation, artifact: (await artifactResponse.json()).artifact };
      };

      const contentsA = await createContents(projectA.id, 'A only conversation', 'Project A private artifact body.', 'a');
      const createIndexedSource = async (projectId, directoryName, fileName, body) => {
        const sourceRoot = join(smokeWorkspace, directoryName);
        mkdirSync(sourceRoot, { recursive: true });
        const sourceFile = join(sourceRoot, fileName);
        writeFileSync(sourceFile, body);
        const syncResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(projectId)}/knowledge/sync`, {
          method: 'POST', headers: auth, body: JSON.stringify({ workspaceRoot: sourceRoot })
        });
        assert.equal(syncResponse.status, 200, 'The isolated indexed source fixture is created through the authenticated API.');
        const listResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(projectId)}/knowledge/sources`, { headers: auth });
        assert.equal(listResponse.status, 200, 'Source metadata is listed through the authenticated API.');
        const listing = await listResponse.json();
        assert.equal(listing.projectId, projectId);
        assert.equal(listing.truncated, false);
        assert.equal(listing.sources.length, 1);
        assert.equal(listing.sources[0].path, fileName, 'The source list exposes only the source-relative path.');
        assert.equal(Object.hasOwn(listing.sources[0], 'content'), false);
        assert.equal(JSON.stringify(listing).includes(sourceRoot), false, 'The API never returns an absolute source root.');
        assert.equal(JSON.stringify(listing).includes(body), false, 'The API never returns source contents in metadata.');
        return { sourceFile, source: listing.sources[0], sourceRoot };
      };
      const sourceA = await createIndexedSource(projectA.id, 'knowledge-a', 'alpha.md', 'Project A secret text stays in its verified preview.');
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`document.querySelector('.projects-current h2')?.textContent === ${JSON.stringify(projectA.name)}`),
        'opening the first selected project');
      await type('#new-project-name', 'Project B');
      await click('form:has(#new-project-name) button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.projects-current h2')?.textContent === 'Project B'`), 'creating and selecting the second project');

      const projectsAfterCreate = (await (await fetch(`${apiOrigin}/v1/projects`, { headers: auth })).json()).projects;
      const projectB = projectsAfterCreate.find(project => project.name === 'Project B');
      assert.ok(projectB && projectB.id !== projectA.id, 'The second project has its own identity.');
      const contentsB = await createContents(projectB.id, 'B only conversation', 'Project B private artifact body.', 'b');
      const sourceB = await createIndexedSource(projectB.id, 'knowledge-b', 'beta.md', 'Project B verified source text is visible only after opening.');
      await new Promise(resolve => setTimeout(resolve, 25));
      const contentsBRecent = await createContents(projectB.id, 'B recent conversation', 'Another private Project B artifact body.', 'b-recent');

      await waitFor(async () => await evaluate(`document.querySelector('.project-content-panel[aria-labelledby="project-conversations-title"]')?.textContent.includes('B only conversation') &&
        document.querySelector('.project-content-panel[aria-labelledby="project-conversations-title"]')?.textContent.includes('B recent conversation') &&
        document.querySelector('.project-content-panel[aria-labelledby="project-artifacts-title"]')?.textContent.includes(${JSON.stringify(contentsB.artifact.name)}) &&
        document.querySelector('.project-content-panel[aria-labelledby="project-artifacts-title"]')?.textContent.includes(${JSON.stringify(contentsBRecent.artifact.name)}) &&
        document.querySelector('.project-content-panel[aria-labelledby="project-sources-title"]')?.textContent.includes('beta.md')`),
      'live project-scoped conversations, both document rows and indexed source metadata');
      const artifactListResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(projectB.id)}/artifacts`, { headers: auth });
      assert.equal(artifactListResponse.status, 200, 'The test reads only the second project’s artifact list.');
      const listedArtifacts = (await artifactListResponse.json()).artifacts;
      assert.equal(listedArtifacts.length, 2, 'The fresh project has exactly the two test documents.');
      assert.equal(listedArtifacts[0].id, contentsBRecent.artifact.id, 'The newer document sorts ahead of the document selected below.');
      assert.equal(listedArtifacts[1].id, contentsB.artifact.id, 'The selected older document is not the default first item.');
      const projectBText = await evaluate(`document.querySelector('.project-contents')?.textContent ?? ''`);
      assert.ok(projectBText.includes('B only conversation') && projectBText.includes(contentsB.artifact.name));
      assert.equal(projectBText.includes('A only conversation'), false, 'Project A conversations never appear in Project B.');
      assert.equal(projectBText.includes(contentsA.artifact.name), false, 'Project A documents never appear in Project B.');
      assert.equal(projectBText.includes('Project B private artifact body.'), false, 'Content rows contain metadata, not document bodies.');
      assert.equal(projectBText.includes('alpha.md'), false, 'Project A source metadata never appears in Project B.');
      assert.equal(projectBText.includes('Project B verified source text'), false, 'Indexed source content is withheld from list rows.');
      assert.equal(projectBText.includes(sourceB.sourceRoot), false, 'The Project screen does not expose absolute workspace roots.');

      await click('button[aria-label="Open indexed source: beta.md"]');
      await waitFor(async () => await evaluate(`document.querySelector('#knowledge-source-preview pre')?.textContent.includes('Project B verified source text')`),
        'opening the exact indexed source through the hash-verified preview route');
      assert.equal(await evaluate(`document.querySelector('[data-primary-view]')?.getAttribute('data-primary-view')`), 'developer');
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'knowledge-source-preview'`), 'focus on the opened source preview');
      assert.equal(await evaluate(`document.querySelector('#knowledge-source-preview pre')?.textContent.includes('Project A secret text')`), false,
        'Opening a source uses the selected project’s exact source identifier and hash.');
      await click('#knowledge-source-preview button');
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'knowledge-query'`),
        'returning focus to the visible Developer search after closing a preview opened from Projects');

      writeFileSync(sourceB.sourceFile, 'The indexed source changed after listing.');
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('button[aria-label="Open indexed source: beta.md"]'))`),
        'returning to the stale source metadata row');
      await click('button[aria-label="Open indexed source: beta.md"]');
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-source-error [role="alert"]')?.textContent.includes('changed or was removed')`),
        'withholding a source whose current file hash no longer matches');
      await new Promise(resolve => setTimeout(resolve, 100));
      const staleFocus = JSON.parse(await evaluate(`JSON.stringify({focused:document.activeElement?.matches('.knowledge-source-error [role="alert"]') ?? false,
        activeId:document.activeElement?.id ?? '',activeTag:document.activeElement?.tagName ?? '',
        alertRect:document.querySelector('.knowledge-source-error [role="alert"]')?.getBoundingClientRect().toJSON() ?? null,
        alertTabIndex:document.querySelector('.knowledge-source-error [role="alert"]')?.tabIndex ?? null,
        triggerDisabled:document.querySelector('button[aria-label="Open indexed source: beta.md"]')?.disabled ?? null,
        triggerRect:document.querySelector('button[aria-label="Open indexed source: beta.md"]')?.getBoundingClientRect().toJSON() ?? null})`));
      assert.equal(staleFocus.focused, true, `Stale-source focus handoff failed: ${JSON.stringify(staleFocus)}`);
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('button[aria-label=${JSON.stringify(`Open document: ${contentsB.artifact.name}`)}]'))`),
        'returning to the selected project documents after stale-source rejection');

      await click(`button[aria-label=${JSON.stringify(`Open document: ${contentsB.artifact.name}`)}]`);
      await waitFor(async () => await evaluate(`document.querySelector('.artifacts-file-heading h2')?.textContent === ${JSON.stringify(contentsB.artifact.name)}`),
        'opening the exact selected project document');
      assert.equal(await evaluate(`document.querySelector('.artifacts-file-heading h2')?.textContent`), contentsB.artifact.name);

      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.project-card[data-project-id=${JSON.stringify(projectA.id)}] button')?.getClientRects().length)`),
        'the first project switch control');
      await evaluate(`document.querySelector('.project-card[data-project-id=${JSON.stringify(projectA.id)}] button')?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(projectA.id)}`),
        'the selected first project context');
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`document.querySelector('.projects-current h2')?.textContent === ${JSON.stringify(projectA.name)}`),
        'switching back to the first project');
      await waitFor(async () => await evaluate(`document.querySelector('.project-content-panel[aria-labelledby="project-conversations-title"]')?.textContent.includes('A only conversation') &&
        document.querySelector('.project-content-panel[aria-labelledby="project-artifacts-title"]')?.textContent.includes(${JSON.stringify(contentsA.artifact.name)}) &&
        document.querySelector('.project-content-panel[aria-labelledby="project-sources-title"]')?.textContent.includes('alpha.md')`),
      'the first project conversations, documents and source metadata after switching back');
      const projectAText = await evaluate(`document.querySelector('.project-contents')?.textContent ?? ''`);
      assert.equal(projectAText.includes('B only conversation'), false, 'Project B conversations never appear in Project A.');
      assert.equal(projectAText.includes(contentsB.artifact.name), false, 'Project B documents never appear in Project A.');
      assert.equal(projectAText.includes('beta.md'), false, 'Project B source metadata never appears in Project A.');
      assert.equal(projectAText.includes('Project A secret text'), false, 'Project source text stays out of the metadata-only list.');
      assert.equal(projectAText.includes(sourceA.sourceRoot), false, 'Project A list rows never include its absolute workspace root.');

      await click(`button[aria-label=${JSON.stringify(`Open conversation: ${contentsA.conversation.title}`)}]`);
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(contentsA.conversation.title)} &&
        document.querySelector('.conversation-item.selected')?.getAttribute('data-conversation-id') === ${JSON.stringify(contentsA.conversation.id)}`),
      'opening the exact project conversation in Chat');
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.project-contents'))`), 'returning to the selected project contents');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await evaluate(`document.querySelector('.project-contents')?.scrollIntoView({ block: 'start' })`);
      const mobileContents = await evaluate(`(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        panels: Array.from(document.querySelectorAll('.project-content-panel'), panel => {
          const row = panel.querySelector('.project-content-row');
          const box = row?.getBoundingClientRect();
          const panelBox = panel.getBoundingClientRect();
          return { visible: Boolean(box?.width), width: box?.width ?? 0, height: box?.height ?? 0,
            left: box?.left ?? 0, right: box?.right ?? 0, top: panelBox.top, bottom: panelBox.bottom };
        }) }))()`);
      assert.equal(mobileContents.width, 390);
      assert.ok(mobileContents.scrollWidth <= 390, `The Project workspace overflows at 390px (${mobileContents.scrollWidth}px).`);
      assert.ok(mobileContents.panels.every(panel => panel.visible && panel.height >= 44 && panel.left >= 0 && panel.right <= 391),
        'Conversation and artifact rows remain visible and touch sized on mobile.');
      assert.ok(mobileContents.panels[1].top >= mobileContents.panels[0].bottom - 2 && mobileContents.panels[2].top >= mobileContents.panels[1].bottom - 2,
        'Conversation, document and source panels stack vertically on mobile.');
      await screenshot(join(evidenceDir, 'dots-project-contents-mobile-cdp.png'));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await screenshot(join(evidenceDir, 'dots-project-contents-cdp.png'));
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log('Project contents direct-CDP flow passed: conversations, document and indexed source metadata stay isolated across project switching; exact document and hash-verified source previews open; stale sources are withheld; 390px panels fit without overflow. No model inference was used.');
      return;
    }
    if (dotsAgentJourneyOnly) {
      assert.equal(production, true, 'The integrated Dots acceptance journey must run against the built production UI.');
      const projectResponse = await fetch(`${apiOrigin}/v1/projects`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(projectResponse.status, 200, 'The journey starts from the authenticated project list.');
      const project = (await projectResponse.json()).projects.find(project => project.name === 'CDP smoke project');
      assert.ok(project, 'The isolated browser journey project exists before task creation.');
      const unique = randomBytes(6).toString('hex');
      const objective = `Dots journey task ${unique}: ask before choosing a release branch`;

      await click('#workspace-chat');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(option => option.textContent?.includes('echa-inbox-question-test-model'))`),
        'the local integration model in the visible Chat model picker');
      await evaluate(`(() => {
        const select = document.querySelector('#model-select');
        const option = Array.from(select?.options ?? []).find(item => item.textContent?.includes('echa-inbox-question-test-model'));
        if (!select || !option) throw new Error('The local Dots journey model is unavailable.');
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent?.includes('echa-inbox-question-test-model')`),
        'the chosen local integration model');
      await click('#workspace-home');
      await waitSelector('#home-task-objective');
      await waitFor(async () => await evaluate(`document.querySelector('.home-live-status')?.classList.contains('connected')`),
        'Home live activity connection');
      assert.match(await evaluate('document.querySelector("#home-title")?.textContent ?? ""'), /^(?:Good morning|Good afternoon|Good evening)\.$/i,
        'The personal workspace opens with the Dots-inspired Home experience.');
      await type('#home-task-objective', objective);
      await click('.home-task-composer button[type="submit"]');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.home-task-list button')).some(button => button.textContent.includes(${JSON.stringify(objective)}))`),
        'the Home-created task in the persisted task list');

      const taskListResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(taskListResponse.status, 200, 'Home writes to the authenticated project task API.');
      const savedTaskList = await taskListResponse.json();
      const savedTask = savedTaskList.tasks.find(task => task.objective === objective);
      assert.ok(savedTask?.id, 'The Home task is durably saved with a task identity.');
      assert.equal(savedTask.state, 'queued', 'The new task starts queued instead of running without a user action.');
      assert.deepEqual(savedTaskList.tasks.filter(task => task.state === 'queued').map(task => task.id), [savedTask.id],
        'The fresh project has exactly one queued task, so Run next task cannot select unrelated work.');

      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.activity-event[data-task-id="${savedTask.id}"]')) &&
        document.querySelector('.activity-event[data-task-id="${savedTask.id}"]')?.textContent.includes(${JSON.stringify(objective)})`),
      'the persisted Home task event in the live Activity center');
      await type('.activity-search input', objective);
      await waitFor(async () => await evaluate(`document.querySelector('.activity-filter-hint')?.textContent.includes('Showing') &&
        Boolean(document.querySelector('.activity-event[data-task-id="${savedTask.id}"]'))`), 'search finds the exact loaded task event');
      await click('.activity-filters button');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-search input')?.value === ''`), 'clearing filters resets activity search');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      const activityLayout = JSON.parse(await evaluate(`JSON.stringify({ width:innerWidth, scrollWidth:document.documentElement.scrollWidth,
        searchHeight:document.querySelector('.activity-search input')?.getBoundingClientRect().height })`));
      assert.ok(activityLayout.scrollWidth <= activityLayout.width && activityLayout.searchHeight >= 44, 'Activity search fits mobile and has an accessible target.');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await click(`.activity-event[data-task-id="${savedTask.id}"] .activity-event-link`);
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-list-item[data-task-id="${savedTask.id}"]')?.textContent.includes(${JSON.stringify(objective)}) &&
        document.querySelector('.tasks-detail-panel')?.textContent.includes(${JSON.stringify(objective)})`),
      'Activity opens the exact saved task in Tasks');
      await type('#task-search', 'No matching task ' + unique);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.tasks-selection-notice')) &&
        document.querySelector('#selected-task-title')?.textContent === ${JSON.stringify(objective)}`), 'selected task remains open outside filters');
      await click('.tasks-selection-notice button');
      await waitFor(async () => await evaluate(`document.querySelector('#task-search')?.value === '' &&
        Boolean(document.querySelector('.tasks-list-item[data-task-id="${savedTask.id}"]'))`), 'Show in list restores the selected task');
      await click(`.tasks-list-item[data-task-id="${savedTask.id}"]`);
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'selected-task-title'`), 'task detail receives keyboard focus');

      await click('.tasks-header-actions button');
      const waitingTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
          headers: { authorization: `Bearer ${token}` }
        });
        const tasks = await response.json();
        const found = tasks.tasks.find(task => task.id === savedTask.id);
        return found?.state === 'waiting' ? found : null;
      }, 'the Tasks Run next control to create the persisted clarification wait');
      assert.equal(waitingTask.id, savedTask.id, 'The Tasks control ran the exact Home-created task.');

      await click('#workspace-inbox');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-inbox-card')).some(card =>
        card.textContent.includes(${JSON.stringify(objective)}) && card.textContent.includes('Which release branch should ECHA use?'))`),
      'the same task clarification as an actionable Inbox item');
      assert.equal(await evaluate(`Boolean(document.querySelector('.activity-inbox-card textarea')?.getAttribute('aria-describedby')?.includes('hint'))`), true,
        'The Inbox answer field exposes its guidance to assistive technology.');
      await type('.activity-inbox-card textarea', 'Use the stable release branch only.');
      await click('.activity-inbox-card button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-inbox-card')?.textContent.includes(${JSON.stringify(objective)}) &&
        document.querySelector('.activity-inbox-card .activity-question-answer')?.textContent.includes('Use the stable release branch only.') &&
        document.querySelector('.activity-inbox-card')?.textContent.includes('Continue task')`),
      'the exact answer saved separately from continuing the task');
      const queued = await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
        headers: { authorization: `Bearer ${token}` }
      })).json();
      assert.equal(queued.tasks.find(task => task.id === savedTask.id)?.state, 'queued',
        'Saving the Inbox answer returns the same task to the queue without silently executing it.');

      await click('.activity-inbox-card .activity-primary-button');
      const resumedTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
          headers: { authorization: `Bearer ${token}` }
        });
        const tasks = await response.json();
        const found = tasks.tasks.find(task => task.id === savedTask.id);
        return found?.state === 'verifying' ? found : null;
      }, 'the Inbox continuation to resume the same task for independent verification');
      assert.match(resumedTask.evidence, /independent review is still required/u);
      assert.equal(citationProvider.inboxQuestionState.calls, 2, 'The local integration adapter receives exactly two bounded turns.');
      assert.deepEqual(citationProvider.inboxQuestionState.requestModels,
        ['echa-inbox-question-test-model', 'echa-inbox-question-test-model'], 'Both Harness turns honor the model chosen in Chat.');
      assert.deepEqual(citationProvider.inboxQuestionState.streamModes, [false, false], 'Both tool turns use the expected bounded request shape.');
      assert.equal(citationProvider.inboxQuestionState.answerContextSeen, true,
        'Only the resumed task receives its persisted question and answer context.');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-inbox-card')?.textContent.includes(${JSON.stringify(objective)}) &&
        document.querySelector('.activity-inbox-card .activity-question-answer')?.textContent.includes('Use the stable release branch only.') &&
        !document.querySelector('.activity-inbox-card')?.textContent.includes('Continue task')`),
      'Inbox reflects that the resumed task now awaits independent review');

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      const mobileInbox = JSON.parse(await evaluate(`JSON.stringify({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        answerVisible: Boolean(document.querySelector('.activity-question-answer')?.getClientRects().length),
        continueVisible: Boolean(document.querySelector('.activity-inbox-card')?.getClientRects().length) })`));
      assert.equal(mobileInbox.width, 390, 'The final decision view is checked at phone width.');
      assert.ok(mobileInbox.scrollWidth <= mobileInbox.width, 'The integrated Inbox journey does not overflow at 390px.');
      assert.equal(mobileInbox.answerVisible, true, 'The saved answer remains visible on mobile.');
      assert.equal(mobileInbox.continueVisible, true, 'The linked task report remains visible on mobile.');
      await screenshot(join(evidenceDir, 'dots-agent-journey-mobile-cdp.png'));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log('Dots-inspired Home → Activity → Tasks → Inbox direct-CDP journey passed against the built UI/API and isolated SQLite. One Home-created task was followed by its persisted event, exact task detail, saved clarification, explicit continuation, and independent-review state. The Harness used a deterministic local test adapter; this verifies integrated application behavior, not production inference.');
      return;
    }
    if (inboxQuestionOnly) {
      const projectResponse = await fetch(`${apiOrigin}/v1/projects`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(projectResponse.status, 200, 'The test uses the authenticated project API.');
      const project = (await projectResponse.json()).projects.find(project => project.name === 'CDP smoke project');
      assert.ok(project, 'The local project exists before creating the test task.');
      const unique = randomBytes(6).toString('hex');
      const objective = `Ask which release branch is safe for ${unique}`;
      const taskResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': `inbox-question-${unique}` },
        body: JSON.stringify({ objective })
      });
      assert.equal(taskResponse.status, 201, 'The task is created through the authenticated backend.');
      const task = await taskResponse.json();

      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(option => option.textContent?.includes('echa-inbox-question-test-model'))`),
        'deterministic local test model in the Chat model picker');
      await evaluate(`(() => {
        const select = document.querySelector('#model-select');
        const option = Array.from(select?.options ?? []).find(item => item.textContent?.includes('echa-inbox-question-test-model'));
        if (!select || !option) throw new Error('The Inbox local test model is unavailable.');
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent?.includes('echa-inbox-question-test-model')`),
        'the selected local Inbox test model');

      const initialRun = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/run-next`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ privacy: 'local-only', model: 'echa-inbox-question-test-model', taskId: task.id })
      });
      assert.equal(initialRun.status, 200, 'The real Harness API runs the saved task using the local deterministic adapter.');
      assert.equal((await initialRun.json()).state, 'waiting');

      await click('#workspace-inbox');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-inbox-list')?.textContent.includes('Which release branch should ECHA use?')`),
        'the persisted clarification question in the Inbox');
      // A previously filtered Inbox must not hide the exact Home decision.
      await type('.inbox-filters input[type="search"]', 'unrelated search ' + unique);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.activity-empty')?.textContent.includes('No inbox items match'))`), 'filtered Inbox has no matches');
      await click('#workspace-home');
      const homeAnswer = `.home-review-action[aria-label*="Open inbox to answer:"]`;
      await waitSelector(homeAnswer);
      await evaluate(`document.querySelector(${JSON.stringify(homeAnswer)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.activeElement?.matches('.activity-question-form textarea') &&
        document.activeElement?.closest('.activity-inbox-card')?.textContent.includes('Which release branch should ECHA use?')`),
      'Home opens and focuses the exact previously filtered Inbox question');
      assert.equal(await evaluate(`document.querySelector('.inbox-filters input[type="search"]')?.value`), '');
      assert.equal(await evaluate(`document.querySelector('.activity-inbox-card textarea')?.getAttribute('aria-describedby')?.includes('hint')`), true,
        'the answer input exposes its instructions to assistive technology.');
      await type('.activity-inbox-card textarea', 'Use the stable release branch only.');
      await click('.activity-inbox-card button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-question-answer')?.textContent.includes('Use the stable release branch only.') &&
        document.querySelector('.activity-inbox-card')?.textContent.includes('Continue task')`), 'the saved Inbox answer and separate continuation action');
      const queued = await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
        headers: { authorization: `Bearer ${token}` }
      })).json();
      assert.equal(queued.tasks.find(item => item.id === task.id)?.state, 'queued', 'Saving the answer queues the task without automatically running it.');

      await click('.activity-inbox-card .activity-primary-button');
      const completedRun = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
          headers: { authorization: `Bearer ${token}` }
        });
        const tasks = await response.json();
        const found = tasks.tasks.find(item => item.id === task.id);
        return found?.state === 'verifying' ? found : null;
      }, 'the resumed task to reach independent verification');
      assert.match(completedRun.evidence, /independent review is still required/);
      assert.equal(citationProvider.inboxQuestionState.calls, 2, 'The deterministic adapter received exactly the question turn and resumed turn.');
      assert.equal(citationProvider.inboxQuestionState.answerContextSeen, true, 'The exact answer reached only the resumed task context.');
      assert.equal(await evaluate(`Boolean(document.querySelector('.activity-inbox-card .activity-question-answer') &&
        !document.querySelector('.activity-inbox-card')?.textContent.includes('Continue task'))`), true,
        'The UI reflects that the continuation is now under independent review.');
      await screenshot(join(evidenceDir, 'dots-inbox-questions-cdp.png'));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      const mobileInbox = await waitFor(async () => JSON.parse(await evaluate(`JSON.stringify({width:window.innerWidth,
        scrollWidth:document.documentElement.scrollWidth,cardWidth:document.querySelector('.activity-inbox-card')?.getBoundingClientRect().width ?? 0,
        answerVisible:Boolean(document.querySelector('.activity-question-answer')?.getClientRects().length)})`)),
      'the answered Inbox card at mobile width');
      assert.equal(mobileInbox.width, 390);
      assert.ok(mobileInbox.scrollWidth <= mobileInbox.width, `Inbox overflows horizontally at 390px (${mobileInbox.scrollWidth}px).`);
      assert.ok(mobileInbox.cardWidth > 0 && mobileInbox.answerVisible, 'The exact task answer remains visible in the responsive Inbox card.');
      await screenshot(join(evidenceDir, 'dots-inbox-questions-mobile-cdp.png'));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      const dismissalTask = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': `inbox-dismiss-${unique}` },
        body: JSON.stringify({ objective: `Review clarification dismissal ${unique}` })
      });
      assert.equal(dismissalTask.status, 201);
      const toDismiss = await dismissalTask.json();
      const startDismissalTask = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/run-next`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ privacy: 'local-only', model: 'echa-inbox-question-test-model', taskId: toDismiss.id })
      });
      assert.equal(startDismissalTask.status, 200);
      assert.equal((await startDismissalTask.json()).state, 'waiting');
      const dismissCard = `.activity-inbox-card:has(textarea)`;
      await waitSelector(`${dismissCard} button[id$="-dismiss"]`);
      const dismissTrigger = `${dismissCard} button[id$="-dismiss"]`;
      await evaluate(`document.querySelector(${JSON.stringify(dismissTrigger)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitSelector('.activity-dismiss-confirm');
      assert.equal(await evaluate(`document.activeElement?.textContent`), 'Cancel', 'Confirmation initially focuses the safe choice.');
      await press('Escape', 'Escape', 27);
      await waitFor(async () => await evaluate(`!document.querySelector('.activity-dismiss-confirm') && document.activeElement === document.querySelector(${JSON.stringify(dismissTrigger)})`), 'dismissal cancel focus restored');
      await press('Enter', 'Enter', 13);
      await waitSelector('.activity-dismiss-confirm');
      await evaluate(`document.querySelector('.activity-dismiss-confirm button:last-child')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.activity-inbox-feedback')?.textContent.includes('Question dismissed') && document.activeElement?.id === 'inbox-list-title'`), 'dismissal result and focus');
      const stopped = await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, { headers: { authorization: `Bearer ${token}` } })).json();
      assert.equal(stopped.tasks.find(item => item.id === toDismiss.id)?.state, 'blocked', 'Dismissal blocks the exact task.');
      assert.equal(citationProvider.inboxQuestionState.calls, 3, 'Dismissal does not resume inference.');
      await screenshot(join(evidenceDir, 'dots-inbox-dismissal-cdp.png'));
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log('Dots-inspired Inbox clarification direct-CDP flow passed through the built UI, authenticated API, SQLite, Harness, Activity events, and an exact-task continuation. The provider was a deterministic local test adapter; this did not verify production model inference.');
      return;
    }
    if (browserFormOnly) {
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(option => option.textContent?.includes('echa-browser-form-test-model'))`),
        'deterministic local test model in the Chat model picker');
      await evaluate(`(() => {
        const select = document.querySelector('#model-select');
        const option = Array.from(select?.options ?? []).find(item => item.textContent?.includes('echa-browser-form-test-model'));
        if (!select || !option) throw new Error('The local browser test model is unavailable.');
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent?.includes('echa-browser-form-test-model')`),
        'the selected local browser test model');
      const outsidePosts = [];
      const blockedPosts = [];
      const submittedBodies = [];
      let submissionResponseMode = 'success';
      let redirectVisits = 0;
      const outsideServer = createHttpServer((request, response) => {
        outsidePosts.push(request.method ?? '');
        response.end('must not be reached');
      });
      const outsidePort = await listenHttp(outsideServer);
      const formPage = `<!doctype html><html><head><title>ECHA form approval fixture</title></head><body>
        <main><h1>Review the exact local form before submitting</h1></main>
        <form id="lookup" method="post" action="/submit" enctype="application/x-www-form-urlencoded">
          <label for="search-term">Query</label><input id="search-term" name="query" value="old-value">
          <button id="submit" type="submit">Search</button>
        </form>
        <script>
          if (new URLSearchParams(location.search).has('replace')) {
            document.getElementById('search-term').addEventListener('input', () => {
              const oldForm = document.getElementById('lookup');
              oldForm.replaceWith(oldForm.cloneNode(true));
            });
          }
          fetch('/blocked-write', { method: 'POST', body: 'not-approved' }).catch(() => {});
          fetch('http://127.0.0.1:${outsidePort}/outside-write', { method: 'POST', body: 'not-approved' }).catch(() => {});
        </script>
      </body></html>`;
      const formServer = createHttpServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (request.method === 'POST' && url.pathname === '/submit') {
          const chunks = [];
          request.on('data', chunk => chunks.push(chunk));
          request.on('end', () => {
            submittedBodies.push(Buffer.concat(chunks).toString('utf8'));
            if (submissionResponseMode === 'redirect') {
              response.writeHead(302, { location: '/redirect-destination', 'cache-control': 'no-store' });
              response.end('The action outcome must be reviewed.');
              return;
            }
            response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
            response.end('<!doctype html><title>Form accepted</title><main><h1>ECHA_APPROVED_FORM_ACCEPTED</h1></main>');
          });
          return;
        }
        if (url.pathname === '/redirect-destination') redirectVisits++;
        if (request.method === 'POST') blockedPosts.push(url.pathname);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        response.end(url.pathname === '/' ? formPage : '');
      });
      const formPort = await listenHttp(formServer);
      localServers.push(outsideServer, formServer);
      const pageUrl = `http://127.0.0.1:${formPort}/`;
      const destinationUrl = `http://127.0.0.1:${formPort}/submit`;
      const submittedValue = `ECHA_FORM_VALUE_${randomBytes(8).toString('hex')}`;
      citationProvider?.browserFormState && Object.assign(citationProvider.browserFormState,
        { expectedValue: submittedValue, expectedDestination: destinationUrl });
      const projectResponse = await fetch(`${apiOrigin}/v1/projects`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(projectResponse.status, 200);
      const projectPayload = await projectResponse.json();
      const project = projectPayload.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id, 'The project created through the UI is available to the authenticated task API.');
      const smokeAuth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await click('#workspace-tasks');
      await waitSelector('#tasks-workspace-title');
      const taskObjective = 'Submit the exact reviewed local form once, then inspect its result.';
      await type('#new-task-objective', taskObjective);
      await click('.tasks-create-card button[type="submit"]');
      const task = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
          headers: { authorization: `Bearer ${token}` }
        });
        if (!response.ok) return null;
        const payload = await response.json();
        return payload.tasks?.find(item => item.objective === taskObjective) ?? null;
      }, 'task created through the Tasks UI');
      const taskCard = `.tasks-list-item[data-task-id="${task.id}"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(taskCard)}) &&
        document.querySelector(${JSON.stringify(taskCard)}).textContent.includes('Queued'))`), 'queued browser task in the Tasks workspace');
      await type('#task-local-browser-url', pageUrl);
      await click('details.tasks-browser-form-action > summary');
      await type('#task-browser-destination-url', destinationUrl);
      await type('#task-browser-form-id', 'lookup');
      await type('#task-browser-field-name', 'query');
      await type('#task-browser-field-value', submittedValue);
      await type('#task-browser-submit-id', 'submit');
      assert.equal(await evaluate('Boolean(document.querySelector("label[for=task-browser-destination-url]") && document.querySelector("label[for=task-browser-field-value]"))'), true,
        'The exact local destination and submitted value are visibly labelled for review.');
      assert.equal(await evaluate(`(() => {
        const button = document.querySelector('details.tasks-browser-form-action button');
        return Boolean(button && !button.disabled && button.textContent.trim() === 'Approve and submit once');
      })()`), true, 'One explicit approval control is available after all reviewed fields are valid.');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 390'), 'browser form mobile viewport');
      const mobileAction = JSON.parse(await evaluate(`JSON.stringify((() => {
        const button = document.querySelector('details.tasks-browser-form-action button');
        const rect = button?.getBoundingClientRect();
        return { width:document.documentElement.scrollWidth, height:rect?.height ?? 0, visible:Boolean(rect && rect.width > 0) };
      })())`));
      assert.ok(mobileAction.width <= 390 && mobileAction.visible && mobileAction.height >= 44,
        `The reviewed action remains visible, accessible and touch-sized on mobile: ${JSON.stringify(mobileAction)}`);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor(async () => await evaluate('innerWidth === 1280'), 'browser form desktop viewport restoration');
      await click('details.tasks-browser-form-action button');
      await waitFor(async () => await evaluate('document.querySelector("#task-browser-field-value")?.value === ""'),
        'the submitted value clears from the editor immediately');
      const completedTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}`, {
          headers: { authorization: `Bearer ${token}` }
        });
        if (!response.ok) return null;
        const current = await response.json();
        return ['verifying', 'failed', 'blocked', 'cancelled'].includes(current.state) ? current : null;
      }, 'browser form task outcome', 30_000);
      assert.equal(completedTask.state, 'verifying', completedTask.evidence ?? 'The local form task did not reach independent review.');
      assert.deepEqual(submittedBodies, [`query=${encodeURIComponent(submittedValue)}`], 'Exactly one POST used the reviewed field/value.');
      assert.deepEqual(blockedPosts, [], 'The fixture page could not send a second local write.');
      assert.deepEqual(outsidePosts, [], 'The fixture page could not post to a different origin.');
      const recentResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(recentResponse.status, 200);
      const recentEvents = await recentResponse.json();
      const browserEvents = recentEvents.events.filter(event => event.type.startsWith('browser.'));
      assert.ok(browserEvents.some(event => event.type === 'browser.form-approved' && event.payload?.outcome === 'granted'));
      assert.ok(browserEvents.some(event => event.type === 'browser.form-submitted' && event.payload?.outcome === 'succeeded'));
      assert.doesNotMatch(JSON.stringify(browserEvents), new RegExp(`${submittedValue}|${formPort}|/submit`, 'u'),
        'Persisted browser events contain outcomes but no form value or destination.');
      const adapterState = citationProvider?.browserFormState;
      assert.ok(adapterState && adapterState.calls >= 2 && adapterState.sawApprovedPage,
        'The local test adapter inspected the real browser result page before recording the task report.');
      assert.equal(adapterState.sideEffectToolAdvertised, false, 'No browser form side-effect tool is exposed to the model.');
      assert.equal(adapterState.valueLeaked, false, 'The submitted form value stays out of model context.');
      assert.equal(adapterState.destinationLeaked, false, 'The exact form destination stays out of model context.');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(taskCard)})?.textContent.includes('Needs review')`),
        'Tasks shows the completed form run awaiting independent review');
      await screenshot(join(evidenceDir, 'production-browser-form-approval-cdp.png'));
      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      const activityRowExpression = `Array.from(document.querySelectorAll('.activity-event')).find(item =>
        item.dataset.taskId === ${JSON.stringify(task.id)} && item.querySelector('h3')?.textContent?.includes('Local form submitted'))`;
      await waitFor(async () => await evaluate(`Boolean((${activityRowExpression})?.querySelector('.activity-event-link'))`),
        'Activity shows the persisted browser result linked to its task').catch(async error => {
        const uiState = await evaluate(`JSON.stringify({status:document.querySelector('.activity-live-status')?.textContent?.trim(),
          events:Array.from(document.querySelectorAll('.activity-event')).map(item=>({taskId:item.dataset.taskId,label:item.querySelector('h3')?.textContent?.trim(),hasTaskLink:Boolean(item.querySelector('.activity-event-link')),
            html:item.querySelector('h3')?.textContent?.includes('Local form submitted') ? item.outerHTML.slice(0,1200) : undefined}))})`);
        const serverStateResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, {
          headers: { authorization: `Bearer ${token}` }
        });
        const serverState = serverStateResponse.ok ? await serverStateResponse.json() : { status: serverStateResponse.status };
        const relevantTypes = serverState.events?.filter(event => event.payload?.taskId === task.id).map(event => event.type) ?? [];
        throw new Error(`${error.message}; expected task ${task.id}; UI activity state ${uiState}; server task events ${JSON.stringify(relevantTypes)}`);
      });
      await evaluate(`(() => {
        const item = ${activityRowExpression};
        const link = item?.querySelector('.activity-event-link');
        if (!link) throw new Error('The activity event does not expose its linked task.');
        link.click();
      })()`);
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-list-item[aria-current="true"][data-task-id="${task.id}"]')?.textContent.includes(${JSON.stringify(task.objective)})`),
        'The Activity event opens the task that produced it');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-header-actions button')?.textContent?.trim() !== 'Running a task…'`),
        'the successful browser task releases the task-run control before starting the next task', 30_000);

      await click('#workspace-tasks');
      await waitSelector('#tasks-workspace-title');
      const uncertainObjective = 'Review one local form whose response redirects before confirmation.';
      await type('#new-task-objective', uncertainObjective);
      await click('.tasks-create-card button[type="submit"]');
      const uncertainTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, { headers: smokeAuth });
        if (!response.ok) return null;
        const payload = await response.json();
        return payload.tasks?.find(item => item.objective === uncertainObjective) ?? null;
      }, 'the second browser task created through the Tasks UI');
      const uncertainTaskCard = `.tasks-list-item[data-task-id="${uncertainTask.id}"]`;
      await click(uncertainTaskCard);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(uncertainTaskCard)})?.getAttribute('aria-current') === 'true'`),
        'the second task is selected before reviewing the form');
      await waitFor(async () => await evaluate(`['#task-local-browser-url','#task-browser-destination-url','#task-browser-form-id',
        '#task-browser-field-name','#task-browser-field-value','#task-browser-submit-id'].every(selector => document.querySelector(selector)?.value === '')`),
        'the previous task’s form values clear when the new task is selected');
      await type('#task-local-browser-url', pageUrl);
      await click('details.tasks-browser-form-action > summary');
      const uncertainValue = `ECHA_UNCERTAIN_VALUE_${randomBytes(8).toString('hex')}`;
      await type('#task-browser-destination-url', destinationUrl);
      await type('#task-browser-form-id', 'lookup');
      await type('#task-browser-field-name', 'query');
      await type('#task-browser-field-value', uncertainValue);
      await type('#task-browser-submit-id', 'submit');
      assert.deepEqual(JSON.parse(await evaluate(`JSON.stringify(['#task-local-browser-url','#task-browser-destination-url','#task-browser-form-id',
        '#task-browser-field-name','#task-browser-field-value','#task-browser-submit-id'].map(selector=>document.querySelector(selector)?.value))`)),
        [pageUrl, destinationUrl, 'lookup', 'query', uncertainValue, 'submit'], 'Every reviewed field belongs to the second selected task before approval.');
      submissionResponseMode = 'redirect';
      const callsBeforeUncertainAction = citationProvider?.browserFormState?.calls ?? 0;
      await click('details.tasks-browser-form-action button');
      const blockedTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(uncertainTask.id)}`, {
          headers: smokeAuth
        });
        if (!response.ok) return null;
        const current = await response.json();
        return current.state === 'blocked' ? current : null;
      }, 'the redirected form action is blocked for review', 30_000).catch(async error => {
        const taskResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(uncertainTask.id)}`, {
          headers: smokeAuth
        });
        const taskState = taskResponse.ok ? await taskResponse.json() : { status: taskResponse.status };
        const eventResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, {
          headers: { authorization: `Bearer ${token}` }
        });
        const projectEvents = eventResponse.ok ? await eventResponse.json() : { status: eventResponse.status };
        const eventTypes = projectEvents.events?.filter(event => event.payload?.taskId === uncertainTask.id)
          .map(event => ({ type: event.type, payload: event.payload })) ?? [];
        const uiState = await evaluate(`JSON.stringify({selectedTask:Array.from(document.querySelectorAll('.tasks-list-item')).find(item=>item.getAttribute('aria-current')==='true')?.textContent,
          browserPanel:document.querySelector('.tasks-detail-panel')?.innerText.slice(0,1800),notice:document.querySelector('[role=alert]')?.textContent,
          fields:['#task-local-browser-url','#task-browser-destination-url','#task-browser-form-id','#task-browser-field-name','#task-browser-field-value','#task-browser-submit-id']
            .map(selector=>({selector,value:document.querySelector(selector)?.value,disabled:document.querySelector(selector)?.disabled})),
          actionButton:(()=>{const button=document.querySelector('details.tasks-browser-form-action button');return {text:button?.textContent,disabled:button?.disabled}})(),
          runtimeIssues:${JSON.stringify(runtimeIssues)}})`);
        throw new Error(`${error.message}; task=${JSON.stringify(taskState)}; events=${JSON.stringify(eventTypes)}; ui=${uiState}; submissions=${JSON.stringify(submittedBodies)}`);
      });
      assert.match(blockedTask.evidence ?? '', /outcome is uncertain/u);
      assert.deepEqual(submittedBodies, [`query=${encodeURIComponent(submittedValue)}`, `query=${encodeURIComponent(uncertainValue)}`],
        'The second approved form generated exactly one POST and was not replayed.');
      assert.equal(redirectVisits, 0, 'the browser did not follow the unconfirmed redirect');
      assert.equal((citationProvider?.browserFormState?.calls ?? 0), callsBeforeUncertainAction,
        'No model inference runs after the action outcome becomes uncertain.');

      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      const uncertainRowExpression = `Array.from(document.querySelectorAll('.activity-event')).find(item =>
        item.dataset.taskId === ${JSON.stringify(uncertainTask.id)} && item.querySelector('h3')?.textContent?.trim() === 'Local form outcome uncertain')`;
      await waitFor(async () => await evaluate(`Boolean((${uncertainRowExpression})?.textContent.includes('check its result before retrying') &&
        (${uncertainRowExpression})?.querySelector('.activity-event-link'))`),
        'Activity distinguishes the uncertain outcome and links directly to its task').catch(async error => {
        const activityUi = await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('.activity-event')).slice(0,30).map(item=>({taskId:item.dataset.taskId,
          label:item.querySelector('h3')?.textContent?.trim(),description:item.querySelector('p')?.textContent?.trim(),link:Boolean(item.querySelector('.activity-event-link'))})))`);
        const eventResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, {
          headers: { authorization: `Bearer ${token}` }
        });
        const projectEvents = eventResponse.ok ? await eventResponse.json() : { status: eventResponse.status };
        const taskEvents = projectEvents.events?.filter(event => event.payload?.taskId === uncertainTask.id)
          .map(event => ({ type: event.type, payload: event.payload })) ?? [];
        throw new Error(`${error.message}; activity=${activityUi}; serverTaskEvents=${JSON.stringify(taskEvents)}`);
      });
      await evaluate(`(() => {
        const link = ${uncertainRowExpression}?.querySelector('.activity-event-link');
        if (!link) throw new Error('The uncertain activity has no task review route.');
        link.click();
      })()`);
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(uncertainTaskCard)})?.getAttribute('aria-current') === 'true'`),
        'the uncertain activity opens the exact blocked task');
      await click('.tasks-detail-panel details.task-effects > summary');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-detail-panel details.task-effects')?.textContent.includes('browser.submitForm · uncertain')`),
        'the task details expose the unresolved effect and its review route');
      assert.equal(await evaluate(`Boolean(document.querySelector('.tasks-detail-panel .tasks-browser-form-action') ||
        Array.from(document.querySelectorAll('.tasks-detail-panel button')).some(button => /retry|run again|resume/iu.test(button.textContent ?? '')))`), false,
        'The blocked task exposes effect review but no same-task retry control.');

      await waitFor(async () => await evaluate(`document.querySelector('.tasks-header-actions button')?.textContent?.trim() !== 'Running a task…'`),
        'the uncertain action releases the task-run control before the stale-element case', 30_000);
      const staleObjective = 'Stop if the reviewed form is replaced while the page updates.';
      await type('#new-task-objective', staleObjective);
      await click('.tasks-create-card button[type="submit"]');
      const staleTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, { headers: smokeAuth });
        if (!response.ok) return null;
        const payload = await response.json();
        return payload.tasks?.find(item => item.objective === staleObjective) ?? null;
      }, 'a new task for the dynamic form fixture');
      const staleTaskCard = `.tasks-list-item[data-task-id="${staleTask.id}"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(staleTaskCard)}))`),
        'the new dynamic-form task appears in Tasks');
      await click(staleTaskCard);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(staleTaskCard)})?.getAttribute('aria-current') === 'true'`),
        'the stale-element task is selected before reviewing its form');
      const stalePageUrl = `${pageUrl}?replace=1`;
      const staleValue = `ECHA_STALE_VALUE_${randomBytes(8).toString('hex')}`;
      await type('#task-local-browser-url', stalePageUrl);
      await click('details.tasks-browser-form-action > summary');
      await type('#task-browser-destination-url', destinationUrl);
      await type('#task-browser-form-id', 'lookup');
      await type('#task-browser-field-name', 'query');
      await type('#task-browser-field-value', staleValue);
      await type('#task-browser-submit-id', 'submit');
      const postsBeforeStale = submittedBodies.length;
      const modelCallsBeforeStale = citationProvider?.browserFormState?.calls ?? 0;
      await click('details.tasks-browser-form-action button');
      await waitFor(async () => await evaluate('document.querySelector("#task-browser-field-value")?.value === ""'),
        'the stale reviewed value clears from the visible editor');
      const staleFailure = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(staleTask.id)}`, {
          headers: smokeAuth
        });
        if (!response.ok) return null;
        const current = await response.json();
        return current.state === 'failed' ? current : null;
      }, 'same-ID form replacement stops before dispatch', 30_000);
      assert.match(staleFailure.evidence ?? '', /page changed.*review the form again/iu,
        'the failed task asks for a fresh review without exposing element details');
      assert.equal(submittedBodies.length, postsBeforeStale, 'the stale form caused zero additional POSTs.');
      assert.equal(citationProvider?.browserFormState?.calls ?? 0, modelCallsBeforeStale,
        'ECHA does not call the model after the reviewed DOM controls became stale.');
      const staleEventResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, {
        headers: smokeAuth
      });
      assert.equal(staleEventResponse.status, 200);
      const staleEventBody = await staleEventResponse.json();
      assert.ok(staleEventBody.events.some(event => event.type === 'browser.form-submitted' && event.payload?.taskId === staleTask.id && event.payload?.outcome === 'failed'));
      assert.doesNotMatch(JSON.stringify(staleEventBody.events.filter(event => event.payload?.taskId === staleTask.id)),
        new RegExp(`${staleValue}|${formPort}|/submit`, 'u'), 'The stale-action event omits the reviewed value and destination.');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(staleTaskCard)})?.textContent.includes('Failed')`),
        'Tasks shows the stale form as stopped rather than submitted');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-header-actions button')?.textContent?.trim() !== 'Running a task…'`),
        'the stale action releases the task-run control before a fresh review', 30_000);

      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      const staleRowExpression = `Array.from(document.querySelectorAll('.activity-event')).find(item =>
        item.dataset.taskId === ${JSON.stringify(staleTask.id)} && item.querySelector('h3')?.textContent?.trim() === 'Local form submission stopped')`;
      await waitFor(async () => await evaluate(`Boolean((${staleRowExpression})?.querySelector('.activity-event-link'))`),
        'Activity labels the stale form as stopped and links the event to its task');
      await evaluate(`(() => { const link=${staleRowExpression}?.querySelector('.activity-event-link'); if(!link) throw new Error('missing stale task link'); link.click(); })()`);
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(staleTaskCard)})?.getAttribute('aria-current') === 'true'`),
        'the stale Activity event opens its exact task');
      assert.equal(await evaluate(`Boolean(document.querySelector('.tasks-detail-panel details.tasks-browser-form-action') ||
        Array.from(document.querySelectorAll('.tasks-detail-panel button')).some(button => /retry|run again|resume/iu.test(button.textContent ?? '')))`), false,
        'the stale task cannot reuse the old approval; fresh review requires a new task');

      await waitFor(async () => await evaluate(`document.querySelector('.tasks-header-actions button')?.textContent?.trim() !== 'Running a task…'`),
        'the stale-task review returns an idle task workspace');
      const freshObjective = 'Review the new form controls after the dynamic page changes.';
      await type('#new-task-objective', freshObjective);
      await click('.tasks-create-card button[type="submit"]');
      const freshTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, { headers: smokeAuth });
        if (!response.ok) return null;
        const payload = await response.json();
        return payload.tasks?.find(item => item.objective === freshObjective) ?? null;
      }, 'a separately reviewed fresh browser task');
      const freshTaskCard = `.tasks-list-item[data-task-id="${freshTask.id}"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(freshTaskCard)}))`),
        'the fresh-review task appears in Tasks');
      await click(freshTaskCard);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(freshTaskCard)})?.getAttribute('aria-current') === 'true'`),
        'the fresh review task is selected');
      await type('#task-local-browser-url', pageUrl);
      await click('details.tasks-browser-form-action > summary');
      const freshValue = `ECHA_FRESH_VALUE_${randomBytes(8).toString('hex')}`;
      await type('#task-browser-destination-url', destinationUrl);
      await type('#task-browser-form-id', 'lookup');
      await type('#task-browser-field-name', 'query');
      await type('#task-browser-field-value', freshValue);
      await type('#task-browser-submit-id', 'submit');
      submissionResponseMode = 'success';
      const freshAdapterState = citationProvider?.browserFormState;
      const callsBeforeFreshReview = freshAdapterState?.calls ?? 0;
      if (freshAdapterState) Object.assign(freshAdapterState, { expectedValue: freshValue, sawApprovedPage: false });
      const postsBeforeFresh = submittedBodies.length;
      await click('details.tasks-browser-form-action button');
      const freshCompletedTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(freshTask.id)}`, {
          headers: smokeAuth
        });
        if (!response.ok) return null;
        const current = await response.json();
        return ['verifying', 'failed', 'blocked', 'cancelled'].includes(current.state) ? current : null;
      }, 'the separately reviewed replacement form result', 30_000);
      assert.equal(freshCompletedTask.state, 'verifying', freshCompletedTask.evidence ?? 'freshly reviewed form did not complete');
      assert.deepEqual(submittedBodies.slice(postsBeforeFresh), [`query=${encodeURIComponent(freshValue)}`],
        'the new human review sends one POST after the old DOM handles were rejected');
      assert.equal(freshAdapterState?.calls ?? 0, callsBeforeFreshReview + 2,
        'only the fresh review invokes local page inspection and result recording');

      await click('#workspace-inbox');
      await waitSelector('#inbox-list-title');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-inbox-card')).some(item =>
        item.querySelector('h3')?.textContent?.includes(${JSON.stringify(uncertainObjective)}) &&
        item.textContent.includes('confirm what happened before retrying'))`),
        'Inbox explains the uncertain dispatch and routes it to human review');
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log('Browser form approval and recovery passed through the actual Tasks, Activity and Inbox UI, authenticated API, Harness and isolated Chrome: same-ID stale replacement sends zero POSTs and requires fresh review; a matching scripted Fetch cannot consume approval; only the exact main-frame form POST is allowed; redirect is blocked; uncertain outcome is labeled and reviewable; no same-task retry; records are redacted; mobile actions meet target sizing. The local adapter is deterministic test infrastructure, not production inference.');
      return;
    }
    if (browserLinkOnly) {
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(option => option.textContent?.includes('echa-browser-link-test-model'))`),
        'deterministic local browser link model');
      await evaluate(`(() => {
        const select = document.querySelector('#model-select');
        const option = Array.from(select?.options ?? []).find(item => item.textContent?.includes('echa-browser-link-test-model'));
        if (!select || !option) throw new Error('The browser link test model is unavailable.');
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent?.includes('echa-browser-link-test-model')`),
        'selected browser link test model');
      let resultVisits = 0;
      let assetVisits = 0;
      let unreviewedRedirectVisits = 0;
      let clickHandlerVisits = 0;
      const linkPage = `<!doctype html><html><body><a id="results-link" href="/results">Open reviewed results</a>
        <script>document.getElementById('results-link').addEventListener('click', () => location.assign('/click-handler'));</script></body></html>`;
      const resultPage = `<!doctype html><html><head><title>ECHA reviewed link result</title><script src="/asset.js"></script>
        <script>setTimeout(() => location.assign('/unreviewed-redirect'), 150);</script></head>
        <body><main><h1>ECHA_APPROVED_LINK_RESULT</h1><p>The reviewed result was loaded.</p></main></body></html>`;
      const linkServer = createHttpServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (url.pathname === '/results') resultVisits++;
        if (url.pathname === '/asset.js') assetVisits++;
        if (url.pathname === '/unreviewed-redirect') unreviewedRedirectVisits++;
        if (url.pathname === '/click-handler') clickHandlerVisits++;
        if (url.pathname === '/asset.js') {
          response.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
          response.end('window.reviewedLinkAssetLoaded = true;');
          return;
        }
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        response.end(url.pathname === '/' ? linkPage : url.pathname === '/results' ? resultPage : 'unreviewed page');
      });
      const linkPort = await listenHttp(linkServer);
      localServers.push(linkServer);
      const pageUrl = `http://127.0.0.1:${linkPort}/`;
      const destinationUrl = `http://127.0.0.1:${linkPort}/results`;
      citationProvider?.browserLinkState && Object.assign(citationProvider.browserLinkState, { expectedDestination: destinationUrl });
      const projectResponse = await fetch(`${apiOrigin}/v1/projects`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(projectResponse.status, 200);
      const projectPayload = await projectResponse.json();
      const project = projectPayload.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id, 'The project created through the UI is available to the authenticated task API.');
      const smokeAuth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await click('#workspace-tasks');
      await waitSelector('#tasks-workspace-title');
      const objective = 'Open the exact reviewed local results link and inspect its visible contents.';
      await type('#new-task-objective', objective);
      await click('.tasks-create-card button[type="submit"]');
      const task = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, { headers: smokeAuth });
        if (!response.ok) return null;
        const payload = await response.json();
        return payload.tasks?.find(item => item.objective === objective) ?? null;
      }, 'the task created through the Dots-inspired Tasks UI');
      const taskCard = `.tasks-list-item[data-task-id="${task.id}"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(taskCard)}) &&
        document.querySelector(${JSON.stringify(taskCard)}).textContent.includes('Queued'))`), 'queued link-navigation task');
      await type('#task-local-browser-url', pageUrl);
      await evaluate(`(() => { const details=Array.from(document.querySelectorAll('details.tasks-browser-form-action'))
        .find(item=>item.querySelector('summary')?.textContent?.includes('Review one same-origin link destination'));
        if(!details) throw new Error('Reviewed link controls are missing.'); details.open=true; })()`);
      await type('#task-browser-link-destination-url', destinationUrl);
      await type('#task-browser-link-id', 'results-link');
      assert.equal(await evaluate(`Boolean(document.querySelector('label[for="task-browser-link-destination-url"]') &&
        document.querySelector('label[for="task-browser-link-id"]'))`), true, 'The full URL and anchor ID have visible accessible labels.');
      assert.equal(await evaluate(`(() => { const action = Array.from(document.querySelectorAll('details.tasks-browser-form-action'))
        .find(item => item.querySelector('summary')?.textContent?.includes('same-origin link'));
        const button = action?.querySelector('button'); return Boolean(button && !button.disabled && button.textContent.trim() === 'Review and navigate once'); })()`), true,
        'One explicit user review control is enabled only after the exact local destination and anchor are entered.');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 390'), 'link-review mobile viewport');
      const mobileAction = JSON.parse(await evaluate(`JSON.stringify((() => { const action = Array.from(document.querySelectorAll('details.tasks-browser-form-action'))
        .find(item => item.querySelector('summary')?.textContent?.includes('same-origin link')); const rect=action?.querySelector('button')?.getBoundingClientRect();
        return { width:document.documentElement.scrollWidth, height:rect?.height ?? 0, visible:Boolean(rect && rect.width > 0) }; })())`));
      assert.ok(mobileAction.width <= 390 && mobileAction.visible && mobileAction.height >= 44,
        `The reviewed link action remains touch-sized on mobile: ${JSON.stringify(mobileAction)}`);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor(async () => await evaluate('innerWidth === 1280'), 'link-review desktop viewport restoration');
      await evaluate(`(() => { const details=Array.from(document.querySelectorAll('details.tasks-browser-form-action'))
        .find(item=>item.querySelector('summary')?.textContent?.includes('Review one same-origin link destination'));
        const button=details?.querySelector('button'); if(!button) throw new Error('Reviewed link approval is missing.'); button.click(); })()`);
      const result = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const current = await response.json();
        return ['verifying', 'failed', 'blocked', 'cancelled'].includes(current.state) ? current : null;
      }, 'the exact reviewed link task outcome', 30_000);
      assert.equal(result.state, 'verifying', result.evidence ?? 'the reviewed destination did not reach verification');
      assert.equal(resultVisits, 1, 'Only the exact approved main-frame destination was requested.');
      assert.equal(assetVisits, 1, 'The approved page loaded its same-origin script asset.');
      assert.equal(clickHandlerVisits, 0, 'Page-owned anchor click handlers were not invoked.');
      assert.equal(unreviewedRedirectVisits, 0, 'The page cannot navigate to another document after the one-use approval.');
      const recent = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, { headers: smokeAuth });
      assert.equal(recent.status, 200);
      const recentEvents = await recent.json();
      const taskEvents = recentEvents.events.filter(event => event.payload?.taskId === task.id);
      assert.ok(taskEvents.some(event => event.type === 'browser.link-approved' && event.payload?.outcome === 'granted'));
      assert.ok(taskEvents.some(event => event.type === 'browser.link-navigated' && event.payload?.outcome === 'succeeded'));
      assert.doesNotMatch(JSON.stringify(taskEvents), new RegExp(`${linkPort}|/results|unreviewed-redirect`, 'u'),
        'Activity records the result without persisting the page URL.');
      const adapterState = citationProvider?.browserLinkState;
      assert.ok(adapterState && adapterState.calls >= 2 && adapterState.sawApprovedPage,
        'The deterministic adapter read the destination result through the visible browser page.');
      assert.equal(adapterState.sideEffectToolAdvertised, false, 'The model is given no link-navigation side-effect tool.');
      assert.equal(adapterState.destinationLeaked, false, 'The exact destination stays out of model context.');
      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      const activityRow = `Array.from(document.querySelectorAll('.activity-event')).find(item => item.dataset.taskId === ${JSON.stringify(task.id)} &&
        item.querySelector('h3')?.textContent?.includes('Local link opened'))`;
      await waitFor(async () => await evaluate(`Boolean((${activityRow})?.querySelector('.activity-event-link'))`),
        'Activity links the real browser result to its task');
      await screenshot(join(evidenceDir, 'production-browser-link-navigation-cdp.png'));
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log('Browser link review passed through the production Tasks, Activity and authenticated API, Harness and installed Chrome: exact same-origin main-frame destination, allowed page asset, no click handler, blocked follow-on navigation, durable redacted outcome, accessible mobile action and task-linked Activity. The local adapter is deterministic test infrastructure, not production inference.');
      return;
    }
    if (browserDownloadOnly) {
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(option => option.textContent?.includes('echa-browser-download-test-model'))`),
        'deterministic local browser download model');
      await evaluate(`(() => {
        const select = document.querySelector('#model-select');
        const option = Array.from(select?.options ?? []).find(item => item.textContent?.includes('echa-browser-download-test-model'));
        if (!select || !option) throw new Error('The browser download test model is unavailable.');
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.selectedOptions[0]?.textContent?.includes('echa-browser-download-test-model')`),
        'selected browser download model');
      const contentMarker = `ECHA_LOCAL_BROWSER_DOWNLOAD_${randomBytes(10).toString('hex')}`;
      const content = `${contentMarker}\nVerified from the exact local response.\n`;
      const fileBytes = Buffer.from(content, 'utf8');
      let downloadRequests = 0;
      let otherRequests = 0;
      const downloadPage = '<!doctype html><html><head><link rel="icon" href="data:,"></head><body><main><h1>Local report source</h1><a id="report-download" href="/report.txt">Download report</a></main></body></html>';
      const downloadServer = createHttpServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (request.method === 'GET' && url.pathname === '/') {
          response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          response.end(downloadPage);
          return;
        }
        if (request.method === 'GET' && url.pathname === '/report.txt') {
          downloadRequests++;
          response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-length': String(fileBytes.byteLength),
            'content-disposition': 'attachment; filename="report.txt"', 'cache-control': 'no-store' });
          response.end(fileBytes);
          return;
        }
        otherRequests++;
        response.writeHead(404, { 'cache-control': 'no-store' });
        response.end();
      });
      const downloadPort = await listenHttp(downloadServer);
      localServers.push(downloadServer);
      const pageUrl = `http://127.0.0.1:${downloadPort}/`;
      const destinationUrl = `http://127.0.0.1:${downloadPort}/report.txt`;
      Object.assign(citationProvider.browserDownloadState, { expectedFileName: 'report.txt', expectedDestination: destinationUrl,
        expectedContent: contentMarker });
      const projectResponse = await fetch(`${apiOrigin}/v1/projects`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(projectResponse.status, 200);
      const projectPayload = await projectResponse.json();
      const project = projectPayload.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id, 'The project created through the UI is available to the authenticated task API.');
      const smokeAuth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      await click('#workspace-tasks');
      await waitSelector('#tasks-workspace-title');
      const objective = 'Prepare the exact reviewed local report for me to save.';
      await type('#new-task-objective', objective);
      await click('.tasks-create-card button[type="submit"]');
      const task = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, { headers: smokeAuth });
        if (!response.ok) return null;
        const payload = await response.json();
        return payload.tasks?.find(item => item.objective === objective) ?? null;
      }, 'task created through the Dots-inspired Tasks UI');
      const taskCard = `.tasks-list-item[data-task-id="${task.id}"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(taskCard)}) &&
        document.querySelector(${JSON.stringify(taskCard)}).textContent.includes('Queued'))`), 'queued browser download task');
      await click(taskCard);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(taskCard)})?.getAttribute('aria-current') === 'true'`),
        'browser download task selection');
      await type('#task-local-browser-url', pageUrl);
      await evaluate(`(() => { const details=Array.from(document.querySelectorAll('details.tasks-browser-form-action'))
        .find(item=>item.querySelector('summary')?.textContent?.includes('Review one local file download'));
        if(!details) throw new Error('Reviewed browser download controls are missing.'); details.open=true; })()`);
      await type('#task-browser-download-destination-url', destinationUrl);
      await type('#task-browser-download-anchor-id', 'report-download');
      await replace('#task-browser-download-file-name', 'report.txt');
      await evaluate(`(() => { const select=document.querySelector('#task-browser-download-media-type'); if(!select) throw new Error('Download type picker missing.');
        select.value='text/plain'; select.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      assert.equal(await evaluate(`Boolean(document.querySelector('label[for="task-browser-download-destination-url"]') &&
        document.querySelector('label[for="task-browser-download-anchor-id"]') &&
        document.querySelector('label[for="task-browser-download-file-name"]'))`), true,
        'The exact source URL, observed link ID and local save name have accessible labels.');
      const approvalState = JSON.parse(await evaluate(`JSON.stringify((()=>{const action=Array.from(document.querySelectorAll('details.tasks-browser-form-action'))
        .find(item=>item.querySelector('summary')?.textContent?.includes('Review one local file download'));
        const button=action?.querySelector('button'); return {enabled:Boolean(button&&!button.disabled),text:button?.textContent.trim(),
          page:document.querySelector('#task-local-browser-url')?.value,destination:document.querySelector('#task-browser-download-destination-url')?.value,
          anchor:document.querySelector('#task-browser-download-anchor-id')?.value,fileName:document.querySelector('#task-browser-download-file-name')?.value,
          mediaType:document.querySelector('#task-browser-download-media-type')?.value,limit:document.querySelector('#task-browser-download-max-bytes')?.value,
          selectedTask:document.querySelector(${JSON.stringify(taskCard)})?.getAttribute('aria-current')};})())`));
      assert.equal(approvalState.enabled, false, 'The download cannot start before explicit one-time approval.');
      assert.equal(approvalState.text, 'Approve and download once');
      await click('#task-browser-download-confirm');
      await waitFor(async () => await evaluate(`(() => { const details=Array.from(document.querySelectorAll('details.tasks-browser-form-action'))
        .find(item=>item.querySelector('summary')?.textContent?.includes('Review one local file download'));
        return details?.querySelector('input[type=checkbox]')?.checked===true && details?.querySelector('button')?.disabled===false; })()`),
        'one-time approval enables only the exact reviewed download');
      const mobileWidth = 390;
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: mobileWidth, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate(`innerWidth === ${mobileWidth}`), 'browser download mobile viewport');
      const mobileAction = JSON.parse(await evaluate(`JSON.stringify((()=>{const action=Array.from(document.querySelectorAll('details.tasks-browser-form-action'))
        .find(item=>item.querySelector('summary')?.textContent?.includes('Review one local file download'));const rect=action?.querySelector('button')?.getBoundingClientRect();
        return {width:document.documentElement.scrollWidth,height:rect?.height??0,visible:Boolean(rect&&rect.width>0)};})())`));
      assert.ok(mobileAction.width <= mobileWidth && mobileAction.visible && mobileAction.height >= 44,
        `The reviewed download action remains touch-sized on mobile: ${JSON.stringify(mobileAction)}`);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor(async () => await evaluate('innerWidth === 1280'), 'browser download desktop viewport restoration');
      const downloadDirectory = join(temp, 'browser-downloads');
      mkdirSync(downloadDirectory, { recursive: true });
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDirectory, eventsEnabled: true });
      await click('#task-browser-download-approve');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('#browser-download-ready-title')?.textContent?.includes('Your file is ready') &&
        document.querySelector('.tasks-browser-download-ready button')?.textContent?.includes('Save to this device'))`),
        'accessible one-use save action after the authenticated handoff', 30_000);
      const completedTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(task.id)}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const current = await response.json();
        return ['verifying', 'failed', 'blocked', 'cancelled'].includes(current.state) ? current : null;
      }, 'browser download task outcome', 30_000);
      assert.equal(completedTask.state, 'verifying', completedTask.evidence ?? 'the reviewed file did not reach independent task review');
      assert.equal(downloadRequests, 1, 'the exact approved response is fetched only once.');
      assert.equal(otherRequests, 0, 'The page cannot reach another local endpoint.');
      const recent = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, { headers: smokeAuth });
      assert.equal(recent.status, 200);
      const events = await recent.json();
      const taskEvents = events.events.filter(event => event.payload?.taskId === task.id);
      assert.ok(taskEvents.some(event => event.type === 'browser.file-download-approved' && event.payload?.outcome === 'granted'));
      assert.ok(taskEvents.some(event => event.type === 'browser.file-downloaded' && event.payload?.outcome === 'succeeded'));
      assert.doesNotMatch(JSON.stringify({ taskEvents, completedTask }), new RegExp(`${downloadPort}|report\.txt|${contentMarker}`, 'u'),
        'The durable event and task history omit the source URL, save name and file bytes.');
      const adapterState = citationProvider.browserDownloadState;
      assert.equal(adapterState.calls, 1, 'The local adapter records the result once.');
      assert.equal(adapterState.fileNameLeaked || adapterState.destinationLeaked || adapterState.contentLeaked || adapterState.browserToolAdvertised, false,
        'The file name, URL, response content and browser tools stay out of model context.');
      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      const eventExpression = `Array.from(document.querySelectorAll('.activity-event')).find(item=>item.dataset.taskId===${JSON.stringify(task.id)}&&
        item.querySelector('h3')?.textContent?.includes('Local file ready to save'))`;
      await waitFor(async () => await evaluate(`Boolean((${eventExpression})?.querySelector('.activity-event-link'))`),
        'Activity shows the actual persisted file-download event and links to its task');
      await screenshot(join(evidenceDir, 'production-browser-download-activity-cdp.png'));
      await evaluate(`(() => { const link=(${eventExpression})?.querySelector('.activity-event-link'); if(!link) throw new Error('Download Activity task link missing.'); link.click(); })()`);
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('#browser-download-ready-title'))`), 'task-linked file handoff');
      await click('.tasks-browser-download-ready button');
      const savedPath = join(downloadDirectory, 'report.txt');
      await waitFor(() => existsSync(savedPath), 'saved file from the accessible user control', 10_000);
      assert.deepEqual(readFileSync(savedPath), fileBytes, 'The UI save control writes the exact reviewed response bytes.');
      assert.equal(await evaluate(`Boolean(document.querySelector('#browser-download-ready-title'))`), false,
        'The one-use in-memory handoff is cleared after saving.');
      await waitFor(async () => await evaluate(`document.querySelector('.notice')?.textContent?.includes('Saved report.txt to this device')`),
        'clear save confirmation');
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log('Browser download passed through the actual Tasks, Activity and save UI, authenticated Hono API, Harness, bounded CDP stream and installed Chrome: exact loopback link review, one-time approval, 512 KiB cap, task-linked redacted Activity, model-context privacy, accessible mobile sizing, authenticated one-use handoff and byte-identical user save. Model output came from a deterministic local test adapter, not production inference.');
      return;
    }
    if (activityStreamRecoveryOnly) {
      assert.ok(production, 'Run activity stream recovery against the production build.');
      await click('#workspace-activity');
      await waitSelector('.activity-live-status.offline');
      const retry = '.activity-error button';
      await waitSelector(retry);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(retry)})?.textContent`), 'Retry live updates');
      assert.equal(await evaluate('window.__echaStreamProbe.attempts'), 1);
      // A terminal authorization failure must not enter the automatic reconnect loop.
      await new Promise(resolve => setTimeout(resolve, 2_000));
      assert.equal(await evaluate('window.__echaStreamProbe.attempts'), 1, 'No automatic retry after 403.');
      await screenshot(join(evidenceDir, 'activity-stream-offline.png'));
      await evaluate(`window.__echaStreamProbe.denied = false; document.querySelector(${JSON.stringify(retry)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitSelector('.activity-live-status.connected');
      assert.equal(await evaluate('window.__echaStreamProbe.attempts'), 2, 'One explicit retry reaches the real stream.');
      assert.equal(await evaluate(`document.activeElement?.classList.contains('activity-live-status')`), true, 'Focus remains on the status after retry.');
      await screenshot(join(evidenceDir, 'activity-stream-connected.png'));
      assert.deepEqual(runtimeIssues, []);
      console.log('Activity stream recovery production direct-CDP passed: controlled 403 stops retries, keyboard retry reconnects to the authenticated real stream and restores status focus.');
      return;
    }
    if (activityFilterFocusOnly) {
      assert.ok(production, 'Run filter focus against the production build.');
      for (const view of ['inbox', 'activity']) {
        await click(`#workspace-${view}`);
        const search = `.${view}-filters input[type=search]`;
        const clear = `.${view}-filters .activity-secondary-button`;
        await waitSelector(search);
        await type(search, 'no matching fixture');
        await waitSelector(clear);
        await evaluate(`document.querySelector(${JSON.stringify(clear)})?.focus()`);
        await press('Enter', 'Enter', 13);
        await waitFor(async () => await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(search)})`), `${view} search focus restored`);
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(search)})?.value`), '');
        assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(clear)}))`), false);
      }
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const project = projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project, 'The isolated smoke project exists.');
      const createTask = async objective => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
          method: 'POST', headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') }, body: JSON.stringify({ objective })
        });
        assert.equal(response.status, 201); return response.json();
      };
      const prior = await createTask('Activity before pause');
      const eventSelector = id => `.activity-event[data-task-id="${id}"]`;
      await waitSelector(eventSelector(prior.id));
      await waitSelector('.activity-live-status.connected');
      const timelineButton = '.activity-timeline-controls button';
      await waitSelector(timelineButton);
      await evaluate(`document.querySelector(${JSON.stringify(timelineButton)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.activity-timeline-controls [role=status]')?.textContent.includes('Timeline paused. 0 newer loaded updates.')`), 'accessible paused status');
      assert.equal(await accessibleName(timelineButton), 'Resume timeline updates');
      const frozen = await evaluate(`Array.from(document.querySelectorAll('.activity-event')).map(event => event.dataset.sequence)`);
      const during = await createTask('Activity while paused');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-timeline-controls [role=status]')?.textContent.includes('1 newer loaded update.')`), 'new real event counted while paused');
      assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(eventSelector(during.id))}))`), false, 'New event is hidden while paused.');
      assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.activity-event')).map(event => event.dataset.sequence)`), frozen, 'Visible timeline remains frozen.');
      assert.equal(await evaluate(`document.querySelector('.activity-live-status')?.textContent.includes('connected')`), true, 'Live transport stays connected.');
      await evaluate(`document.querySelector(${JSON.stringify(timelineButton)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitSelector(eventSelector(during.id));
      assert.equal(await accessibleName(timelineButton), 'Pause timeline updates');
      assert.equal(await evaluate(`Boolean(document.querySelector('.activity-timeline-controls [role=status]'))`), false);
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(timelineButton)})`), true, 'Keyboard focus remains on the control.');
      await screenshot(join(evidenceDir, 'activity-filter-focus.png'));
      assert.deepEqual(runtimeIssues, []);
      console.log('Activity and Inbox production direct-CDP passed: keyboard filter focus, accessible timeline pause status, real event counted without changing the frozen feed, and keyboard resume reveals the event.');
      return;
    }
    if (mediaControlsOnly) {
      assert.ok(production, 'Run lazy media controls against the production build.');
      const toggle = async title => {
        const selector = `.composer-media-capture`;
        await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(panel => panel.querySelector('summary')?.textContent === ${JSON.stringify(title)})?.querySelector('summary')?.focus()`);
        assert.equal(await evaluate(`document.activeElement?.textContent`), title);
        await press('Enter', 'Enter', 13);
        await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.composer-media-capture[open]')).some(panel => panel.querySelector('summary')?.textContent === ${JSON.stringify(title)})`), `${title} opened`);
      };
      await waitSelector('.push-to-talk-button');
      await toggle('Capture camera, screen or video frame');
      await waitSelector('section[aria-label="Capture an image for the draft"]');
      assert.ok(await evaluate(`Array.from(document.querySelectorAll('.media-capture button')).some(button => button.textContent.includes('Open camera preview'))`));
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.video-frame-capture'))`), 'lazy video frame controls');
      await toggle('Transcribe a local audio file');
      await waitSelector('.audio-transcription-import');
      assert.ok(await evaluate(`Boolean(document.querySelector('.audio-transcription-import input[type=file]'))`));
      await toggle('Wake phrase settings');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('section[aria-label="Wake phrase listening"] button')).some(button => button.textContent.includes('Listen for wake phrase'))`), 'lazy wake controls');
      await screenshot(join(evidenceDir, 'media-controls-loaded.png'));
      assert.deepEqual(codexEngineApiRequests.filter(request => /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Opening media controls does not invoke inference.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Lazy media controls production direct-CDP passed: microphone, camera/screen, video frame, WAV import and wake controls rendered on demand. No capture or inference.');
      return;
    }
    if (researchNavigationOnly) {
      assert.ok(production, 'Run research navigation against the production build.');
      await waitSelector('#conversation-mode');
      await evaluate(`document.querySelector('#conversation-mode')?.focus()`);
      await press('ArrowDown', 'ArrowDown', 40);
      await press('ArrowDown', 'ArrowDown', 40);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('#conversation-mode')?.value === 'research'`), 'research mode selected');
      const guidance = await evaluate(`document.querySelector('#conversation-mode-help')?.textContent`);
      assert.match(guidance, /saved project sources.*verified source ranges.*Projects.*configured service.*cloud-assisted project privacy/u);
      await evaluate(`Array.from(document.querySelectorAll('.composer-mode-control button')).find(button => button.textContent.includes('Manage project research sources'))?.focus()`);
      assert.equal(await evaluate(`document.activeElement?.textContent`), 'Manage project research sources');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.app-shell')?.dataset.primaryView === 'projects' && document.activeElement?.id === 'remote-research-title'`), 'research heading focus handoff');
      assert.equal(await accessibleName('#remote-research-title'), 'Remote research sources');
      assert.equal(await evaluate(`document.querySelector('#remote-research-title')?.getAttribute('tabindex')`), '-1');
      await screenshot(join(evidenceDir, 'research-sources-focused.png'));
      assert.deepEqual(codexEngineApiRequests.filter(request => /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Navigation does not invoke inference.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Research navigation production direct-CDP passed: accurate scope guidance, keyboard activation, Projects navigation and focus on the remote research sources heading. No inference.');
      return;
    }
    if (skipLinkOnly) {
      assert.ok(production, 'Run keyboard skip navigation against the production build.');
      const focusSkipFromNavigation = async () => {
        await evaluate(`document.querySelector('.brand-button')?.focus()`);
        await press('Tab', 'Tab', 9, 8);
        assert.equal(await evaluate(`document.activeElement?.matches('a.skip-workspace-link[href="#workspace-main"]')`), true,
          'Shift+Tab from the first navigation control reaches the skip link.');
        assert.equal(await accessibleName('.skip-workspace-link'), 'Skip to workspace content');
        await waitFor(async () => await evaluate(`document.querySelector('.skip-workspace-link')?.getBoundingClientRect().top >= 0`), 'focused skip link visible');
        await press('Enter', 'Enter', 13);
        await waitFor(async () => await evaluate(`document.activeElement?.id === 'workspace-main'`), 'workspace main focus');
        assert.equal(await evaluate(`document.querySelector('#workspace-main')?.getAttribute('tabindex')`), '-1');
      };
      await focusSkipFromNavigation();
      await screenshot(join(evidenceDir, 'workspace-skip-focused.png'));
      await click('#workspace-settings');
      await waitFor(async () => await evaluate(`document.querySelector('.app-shell')?.dataset.primaryView === 'settings'`), 'settings workspace');
      await focusSkipFromNavigation();
      assert.equal(await evaluate(`document.querySelector('#workspace-main')?.getAttribute('role')`), 'main', 'Settings exposes its own main landmark.');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 800, deviceScaleFactor: 1, mobile: false });
      await evaluate(`document.querySelector('.skip-workspace-link')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.activeElement?.id === 'workspace-main'`), 'mobile settings main focus');
      assert.equal(await evaluate(`Boolean(document.querySelector('#workspace-main')?.getClientRects().length)`), true, 'Mobile target is visible.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Keyboard skip-link production direct-CDP passed: visible accessible link, keyboard traversal and activation, main focus in workspace and settings, and narrow viewport target.');
      return;
    }
    if (process.argv.includes('--voice-output-lifecycle-only')) {
      assert.ok(production, 'Run speech output lifecycle against the production build.');
      const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers })).json()).projects;
      const project = projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/conversations`;
      await ensureChatWorkspace();
      await click('.chats-heading button'); await waitSelector('#conversation-title');
      await type('#conversation-title', 'Speech lifecycle fixture'); await click('form:has(#conversation-title) button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === 'Speech lifecycle fixture'`), 'speech fixture conversation');
      const conversation = { id: await evaluate(`document.querySelector('.conversation-item[aria-current=page]')?.dataset.conversationId`) };
      assert.ok(conversation.id);
      const message = await fetch(`${base}/${conversation.id}/messages`, { method: 'POST',
        headers: { ...headers, 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ role: 'assistant', content: 'Voice lifecycle fixture answer.' }) });
      assert.equal(message.status, 201);
      await evaluate(`(() => {
        const NativeWorker = window.Worker;
        const probe = window.__speechOutputProbe = { workers: [], urls: [], revoked: [], hold: true, hidden: false };
        const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
        URL.createObjectURL = blob => { const url = create(blob); probe.urls.push(url); return url; };
        URL.revokeObjectURL = url => { probe.revoked.push(url); revoke(url); };
        const visibility = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => probe.hidden ? 'hidden' : (visibility?.get?.call(document) ?? 'visible') });
        window.Worker = class {
          constructor(url, options) {
            if (options?.name !== 'echa-local-kokoro') return new NativeWorker(url, options);
            const record = { terminated: false, request: null, release: null }; probe.workers.push(record);
            this.postMessage = message => {
              if (message.type !== 'synthesize') return;
              record.request = message.requestId;
              record.release = () => {
                const samples = new Float32Array(2400); samples.fill(0.1);
                this.onmessage?.({ data: { type: 'result', requestId: message.requestId, samples: samples.buffer, sampleRate: 24000 } });
              };
              if (!probe.hold) record.release();
            };
            this.terminate = () => { record.terminated = true; };
          }
        };
      })()`);
      await evaluate(`document.querySelector('.new-conversation-action')?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === 'New conversation'`), 'blank conversation');
      await evaluate(`document.querySelector('.conversation-item[data-conversation-id="${conversation.id}"]')?.click()`);
      const read = 'button[aria-label="Read this answer aloud"]';
      await waitSelector(read);
      await evaluate(`document.querySelector(${JSON.stringify(read)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`Boolean(window.__speechOutputProbe.workers[0]?.release)`), 'held speech generation');
      await evaluate(`window.__speechOutputProbe.hidden = true; document.dispatchEvent(new Event('visibilitychange'))`);
      await waitFor(async () => await evaluate(`window.__speechOutputProbe.workers[0].terminated && document.querySelector('.local-speech-output [role=status]')?.textContent.includes('hidden')`), 'hidden page stops generation').catch(async error => {
        throw new Error(`${error.message}; state=${await evaluate(`JSON.stringify({terminated:window.__speechOutputProbe.workers[0].terminated,hidden:document.visibilityState,ui:document.querySelector('.local-speech-output')?.textContent})`)}`);
      });
      await evaluate(`window.__speechOutputProbe.workers[0].release(); window.__speechOutputProbe.hidden = false; document.dispatchEvent(new Event('visibilitychange'))`);
      assert.equal(await evaluate(`Boolean(document.querySelector('.local-speech-player'))`), false, 'Late generation cannot create a player.');
      await evaluate(`window.__speechOutputProbe.hold = false`);
      await click(read);
      await waitSelector('.local-speech-player audio');
      await evaluate(`window.__speechOutputProbe.hidden = true; document.dispatchEvent(new Event('visibilitychange'))`);
      await waitFor(async () => await evaluate(`!document.querySelector('.local-speech-player') && window.__speechOutputProbe.revoked.includes(window.__speechOutputProbe.urls.at(-1))`), 'hidden page revokes generated audio');
      await evaluate(`window.__speechOutputProbe.hidden = false; document.dispatchEvent(new Event('visibilitychange'))`);
      await click(read); await waitSelector('.local-speech-player audio');
      await evaluate(`window.dispatchEvent(new Event('pagehide'))`);
      await waitFor(async () => await evaluate(`!document.querySelector('.local-speech-player') && window.__speechOutputProbe.revoked.includes(window.__speechOutputProbe.urls.at(-1))`), 'pagehide revokes generated audio');
      await click(read); await waitSelector('.local-speech-player audio');
      await click('button[aria-label="Disconnect and clear token"]');
      await waitSelector('#api-token');
      assert.equal(await evaluate(`window.__speechOutputProbe.revoked.includes(window.__speechOutputProbe.urls.at(-1))`), true, 'Disconnect revokes the audio URL.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Voice output lifecycle production direct-CDP passed: controlled worker generation cancelled on visibility loss, late result fenced, generated audio URLs revoked on visibility loss and pagehide. No physical audio or live synthesis claim.');
      return;
    }
    if (messageCopyOnly) {
      assert.ok(production, 'Run message copy against the production build.');
      const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = (await (await fetch(`${apiOrigin}/v1/projects`, { headers: auth })).json()).projects;
      const project = projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project);
      const base = `${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/conversations`;
      await click('.chats-heading button'); await waitSelector('#conversation-title');
      await type('#conversation-title', 'Copy fixture'); await click('form:has(#conversation-title) button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === 'Copy fixture'`), 'copy fixture conversation');
      const conversationId = await evaluate(`document.querySelector('.conversation-item[aria-current=page]')?.dataset.conversationId`);
      assert.ok(conversationId);
      const text = 'Original assistant text\n\n**with Markdown** and Unicode ✓';
      const message = await fetch(`${base}/${encodeURIComponent(conversationId)}/messages`, {
        method: 'POST', headers: auth, body: JSON.stringify({ role: 'assistant', content: text }) });
      assert.equal(message.status, 201);
      await evaluate(`document.querySelector('.new-conversation-action')?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === 'New conversation'`), 'blank conversation');
      await evaluate(`document.querySelector(${JSON.stringify(`.conversation-item[data-conversation-id="${conversationId}"]`)})?.click()`);
      await waitSelector('button[aria-label="Copy message"]');
      const copyButton = 'button[aria-label="Copy message"]';
      await evaluate(`document.querySelector(${JSON.stringify(copyButton)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.message-copy [role=status]')?.textContent === 'Message copied.'`), 'clipboard success status');
      assert.equal((await evaluateAsync('navigator.clipboard.readText()')).replace(/\r\n/g, '\n'), text, 'Clipboard contains the original Markdown message, allowing Windows newline normalization.');
      await evaluate(`Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async () => { throw new DOMException('Controlled denial', 'NotAllowedError'); } })`);
      await evaluate(`document.querySelector(${JSON.stringify(copyButton)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitSelector('textarea[aria-label="Message text to copy"]');
      assert.deepEqual(await evaluate(`(() => { const field = document.querySelector('textarea[aria-label="Message text to copy"]');
        return { value: field?.value, focused: document.activeElement === field, start: field?.selectionStart, end: field?.selectionEnd }; })()`),
      { value: text, focused: true, start: 0, end: text.length }, 'Denied clipboard presents focused, selected original text.');
      await screenshot(join(evidenceDir, 'message-copy-manual.png'));
      await evaluate(`Array.from(document.querySelectorAll('.message-copy button')).find(button => button.textContent.includes('Close copy field'))?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`!document.querySelector('textarea[aria-label="Message text to copy"]')`), 'manual copy closed');
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(copyButton)})`), true, 'Closing returns focus to Copy.');
      assert.deepEqual(codexEngineApiRequests.filter(request => /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Copy does not invoke inference.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Message copy production direct-CDP passed: original Markdown copied to browser clipboard, denied access exposes selected manual fallback, and closing restores keyboard focus. No inference.');
      return;
    }
    if (voiceRecoveryOnly) {
      assert.ok(production, 'Run voice recovery against the production build.');
      const requestBaseline = codexEngineApiRequests.length;
      await evaluate(`(() => {
        const devices = navigator.mediaDevices;
        if (!devices?.getUserMedia) throw new Error('Microphone API unavailable on loopback');
        window.__echaVoiceFailure = 'NotAllowedError';
        Object.defineProperty(devices, 'getUserMedia', { configurable: true, value: async () => {
          throw new DOMException('Controlled verification failure', window.__echaVoiceFailure);
        }});
      })()`);
      const startVoice = async () => {
        await waitFor(async () => await evaluate(`Boolean(document.querySelector('.push-to-talk-button:not(:disabled)'))`), 'enabled voice control');
        await evaluate(`document.querySelector('.push-to-talk-button')?.focus()`);
        assert.equal(await evaluate(`document.activeElement === document.querySelector('.push-to-talk-button')`), true, 'Voice control receives keyboard focus.');
        await press('Enter', 'Enter', 13);
      };
      await startVoice();
      await waitFor(async () => await evaluate(`document.querySelector('.push-to-talk-status[role=alert]')?.textContent.includes('Microphone permission was denied')`), 'permission denial alert').catch(async error => {
        throw new Error(`${error.message}; voice=${await evaluate(`JSON.stringify({status:document.querySelector('.push-to-talk-status')?.textContent,button:document.querySelector('.push-to-talk-button')?.outerHTML,focused:document.activeElement?.outerHTML.slice(0,180)})`)}`);
      });
      assert.equal(await evaluate(`document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed')`), 'false');
      assert.equal(await evaluate(`Boolean(document.querySelector('.voice-level-meter'))`), false);
      await evaluate(`Array.from(document.querySelectorAll('.push-to-talk-control button')).find(button => button.textContent.includes('Review microphone settings'))?.focus()`);
      assert.equal(await evaluate(`document.activeElement?.textContent.includes('Review microphone settings')`), true);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.voice-device-settings[open]'))`), 'microphone settings opened');
      assert.equal(await evaluate(`document.activeElement?.id`), 'voice-microphone', 'Recovery moves keyboard focus to the input selector.');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.voice-device-settings [role=status]')?.textContent)`), 'microphone refresh status');
      await screenshot(join(evidenceDir, 'voice-recovery-settings.png'));
      await evaluate(`window.__echaVoiceFailure = 'NotFoundError'`);
      await startVoice();
      await waitFor(async () => await evaluate(`document.querySelector('.push-to-talk-status[role=alert]')?.textContent.includes('selected microphone is unavailable')`), 'unavailable input recovery alert');
      await evaluate(`window.__echaVoiceFailure = 'NotReadableError'`);
      await startVoice();
      await waitFor(async () => await evaluate(`document.querySelector('.push-to-talk-status[role=alert]')?.textContent.includes('could not be read')`), 'busy input recovery alert');
      assert.equal(await evaluate(`document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed')`), 'false');
      assert.deepEqual(codexEngineApiRequests.slice(requestBaseline).filter(request => /^\/v1\/chat(?:\/|$)/u.test(request.path)), [], 'Failed capture never invokes inference.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Voice recovery production direct-CDP passed: controlled permission, unavailable and busy errors, accessible recovery action, settings focus and device refresh. No audio captured or inference.');
      return;
    }
    if (spokenTurnOnly) {
      assert.ok(production, 'Run the spoken-turn check against the production build.');
      const baseline = voiceApiMutations.length;
      const externalBaseline = externalVoiceRequests.length;
      await evaluate(`(() => {
        const settings = document.querySelector('.voice-device-settings');
        if (!settings) throw new Error('Voice settings unavailable');
        settings.open = true;
        const option = Array.from(settings.querySelectorAll('label')).find(label => label.textContent.includes('Stop after a spoken turn'))?.querySelector('input');
        if (!option || option.checked) throw new Error('Spoken turn must be opt-in');
        option.click();
      })()`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.voice-device-settings input[type=checkbox]:checked'))`), 'spoken turn enabled');
      await evaluate(`document.querySelector('.push-to-talk-button')?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed') === 'true'`), 'spoken turn capture started');
      await waitFor(async () => await evaluate(`document.querySelector('.push-to-talk-status')?.textContent.includes('audio was discarded')`),
        'automatic spoken-turn transcription', 120_000);
      const result = await evaluate(`JSON.stringify({ draft:document.querySelector('#message-draft')?.value,
        pressed:document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed'),
        meter:Boolean(document.querySelector('.voice-level-meter')) })`);
      const parsed = JSON.parse(result);
      assert.ok(parsed.draft?.trim(), 'The locally transcribed turn is an unsent draft.');
      assert.equal(parsed.pressed, 'false');
      assert.equal(parsed.meter, false);
      assert.deepEqual(voiceApiMutations.slice(baseline), [], 'Automatic stop never sends the draft or audio.');
      assert.deepEqual(externalVoiceRequests.slice(externalBaseline), [], 'No external network requests.');
      assert.deepEqual(runtimeIssues, []);
      console.log('Spoken turn production CDP passed with local Whisper and a fake microphone fixture. Opt-in VAD stopped capture and left an unsent draft without network uploads.');
      return;
    }
    if (localVoiceOnly) {
      assert.equal(await evaluate('document.querySelector(".app-shell")?.dataset.primaryView'), 'chat');
      const localModelAsset = await fetch(`${apiOrigin}/v1/system/voice/models/onnx-community/whisper-tiny.en/3a6d57ee9c665610614068e8592d8baee0188181/config.json`, {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(localModelAsset.status, 200, 'The authenticated ECHA service exposes the pinned local speech model.');
      await localModelAsset.arrayBuffer();
      const mutationBaseline = voiceApiMutations.length;
      const externalRequestBaseline = externalVoiceRequests.length;
      await evaluate(`(() => {
        window.__echaVoiceLivePreviewSeen = false;
        window.__echaVoiceLivePreviewObserver = new MutationObserver(() => {
          const button = document.querySelector('.push-to-talk-button');
          const status = document.querySelector('.push-to-talk-status');
          if (status?.textContent?.includes('Live transcript preview') && button?.getAttribute('aria-pressed') === 'true') {
            window.__echaVoiceLivePreviewSeen = true;
          }
        });
        window.__echaVoiceLivePreviewObserver.observe(document.body, {childList:true,characterData:true,subtree:true});
      })()`);
      await cdp.send('Page.bringToFront');
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await click('.push-to-talk-button');
      await waitFor(async () => await evaluate('document.querySelector(".push-to-talk-button")?.getAttribute("aria-pressed") === "true"'),
        'permission-gated microphone recording');
      await new Promise(resolve => setTimeout(resolve, 14_000));
      await waitFor(async () => await evaluate(`Boolean(window.__echaVoiceLivePreviewSeen) &&
        document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed') === 'true'`),
        'local transcript preview while microphone capture remains active', 15_000);
      const livePreviewState = JSON.parse(await evaluate(`JSON.stringify({
        status:document.querySelector('.push-to-talk-status')?.textContent,
        ariaPressed:document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed'),
        stopEnabled:!document.querySelector('.push-to-talk-button')?.disabled,
        seen:Boolean(window.__echaVoiceLivePreviewSeen)
      })`));
      assert.equal(livePreviewState.ariaPressed, 'true', 'The live preview is shown before Stop while recording remains active.');
      assert.equal(livePreviewState.stopEnabled, true, 'Stop remains available while local Whisper previews speech.');
      assert.match(livePreviewState.status ?? '', /Live transcript preview/);
      await click('.push-to-talk-button');
      await waitFor(async () => await evaluate(`(() => {
        const transcript = (document.querySelector('#message-draft')?.value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
        const status = document.querySelector('.push-to-talk-status');
        return transcript.includes('ask not what your country can do for you') || status?.classList.contains('error');
      })()`), 'real local browser Whisper terminal result', 120_000);
      const voiceState = await evaluate(`JSON.stringify({status:document.querySelector('.push-to-talk-status')?.textContent,
        ariaPressed:document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed'),
        livePreviewSeen:Boolean(window.__echaVoiceLivePreviewSeen),
        transcript:(document.querySelector('#message-draft')?.value ?? '').slice(0,180),
        runtime:${JSON.stringify(runtimeIssueDetails.slice(-6))},
        httpFailures:${JSON.stringify(voiceHttpFailures.slice(-10))}, failedAssets:${JSON.stringify(failedBrowserAssets.slice(-10))},
        workerResources:${JSON.stringify(Array.from(browserResourceUrls.values()).map(value=>{const u=new URL(value);return u.origin+u.pathname;}).filter(value=>/speech|whisper|onnx|wasm/i.test(value)).slice(-15))}})`);
      const voiceResult = JSON.parse(voiceState);
      const normalizedTranscript = voiceResult.transcript.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
      assert.ok(normalizedTranscript.includes('ask not what your country can do for you') && voiceResult.status.includes('audio was discarded'),
        `Real local browser Whisper transcription unavailable; voice=${voiceState}`);
      assert.equal(voiceResult.livePreviewSeen, true, 'A real local Whisper preview was produced before Stop.');
      await waitFor(async () => await evaluate(`Boolean(Array.from(document.querySelectorAll('summary')).find(el => el.textContent === 'Voice turn timing'))`), 'voice turn timing summary');
      await evaluate(`Array.from(document.querySelectorAll('summary')).find(el => el.textContent === 'Voice turn timing')?.click()`);
      const turnTiming = await evaluate(`Array.from(document.querySelectorAll('summary')).find(el => el.textContent === 'Voice turn timing')?.parentElement.textContent`);
      assert.match(turnTiming, /Speech detected after \d+ ms/u);
      assert.match(turnTiming, /First preview after \d+ ms/u);
      assert.match(turnTiming, /Final transcript \d+ ms after Stop/u);
      assert.equal(voiceApiMutations.length, mutationBaseline, 'Transcription made no ECHA API mutation or audio upload.');
      assert.equal(externalVoiceRequests.length, externalRequestBaseline, 'The browser loaded speech model assets only from ECHA on loopback.');
      assert.deepEqual(externalVoiceMutations, [], 'The browser made no external POST/PUT/PATCH request while transcribing.');
      await click('.voice-privacy-details summary');
      assert.match(await evaluate('document.querySelector(".voice-privacy-details")?.textContent ?? ""'), /never sent to ECHA or a model provider/i);
      await evaluate('window.__echaVoiceLivePreviewObserver?.disconnect()');

      await click('.push-to-talk-button');
      await waitFor(async () => await evaluate('document.querySelector(".push-to-talk-button")?.getAttribute("aria-pressed") === "true"'),
        'second microphone permission session');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('summary')).some(el => el.textContent === 'Voice turn timing')`), false,
        'A new recording clears the previous turn timing.');
      await click('.push-to-talk-cancel');
      await waitFor(async () => await evaluate(`document.querySelector('.push-to-talk-status')?.textContent.includes('recording was discarded')`),
        'mic cancellation and audio discard');
      assert.equal(voiceApiMutations.length, mutationBaseline, 'Cancelling capture made no ECHA API mutation.');
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log('Local voice direct-CDP flow passed: fake microphone permission, live preview while capture remained active, real pinned Whisper browser-worker inference, reviewed unsent draft, no ECHA audio mutation or external POST, explicit privacy disclosure, cancellation and discard.');
      return;
    }
    if (personalAgentsOnly) {
      const unique = randomBytes(6).toString('hex');
      const firstName = `Research agent ${unique}`;
      const firstGoal = `Keep evidence distinct ${unique}`;
      const secondName = `Release agent ${unique}`;
      const secondGoal = `Track deployment readiness ${unique}`;
      const daemonCompletionMarker = personalAgentDaemonInferenceOnly ? `ECHA_BACKGROUND_LOCAL_COMPLETION_${unique}` : null;
      const firstObjective = personalAgentDaemonInferenceOnly
        ? `This is an isolated local inference verification; no external work is needed. Call task_recordCompletion exactly once with this exact argument object and no additional properties: ${JSON.stringify({ evidence: daemonCompletionMarker })}. Do not claim any other work.`
        : `Resume the first personal-agent task ${unique}`;
      const secondObjective = `Resume the second personal-agent task ${unique}`;
      const smokeAuth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const projects = await (await fetch(`${apiOrigin}/v1/projects`, { headers: { authorization: `Bearer ${token}` } })).json();
      const project = projects.projects.find(item => item.name === 'CDP smoke project');
      assert.ok(project?.id, 'The newly created project is returned by the authenticated API.');
      const agentsPath = `/v1/projects/${encodeURIComponent(project.id)}/personal-agents`;

      await click('#workspace-agents');
      await waitSelector('#personal-agents-title');
      await type('#personal-agent-new-name', firstName);
      await type('#personal-agent-new-goal', firstGoal);
      await click('.personal-agent-form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelectorAll('.personal-agent-card').length === 1 && document.querySelector('#agent-profile-title')?.textContent === ${JSON.stringify(firstName)}`),
        'first personal agent to persist and become selected');

      await type('#personal-agent-task-draft', firstObjective);
      await click('.personal-agent-task-form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-task-list')?.textContent.includes(${JSON.stringify(firstObjective)})`),
        'first task to appear in its agent history');

      await type('#personal-agent-new-name', secondName);
      await type('#personal-agent-new-goal', secondGoal);
      await click('#personal-agent-new-privacy');
      await press('ArrowDown', 'ArrowDown', 40);
      await press('Enter', 'Enter', 13);
      assert.equal(await evaluate('document.querySelector("#personal-agent-new-privacy")?.value'), 'cloud-assisted',
        'The second identity explicitly selects cloud-assisted privacy.');
      await click('.personal-agent-form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelectorAll('.personal-agent-card').length === 2 && document.querySelector('#agent-profile-title')?.textContent === ${JSON.stringify(secondName)}`),
        'second personal agent to persist as a distinct identity');
      await type('#personal-agent-task-draft', secondObjective);
      await click('.personal-agent-task-form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-task-list')?.textContent.includes(${JSON.stringify(secondObjective)})`),
        'second task to appear in its agent history');

      await evaluate(`Array.from(document.querySelectorAll('.personal-agent-card')).find(button => button.textContent.includes(${JSON.stringify(firstName)}))?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('#agent-profile-title')?.textContent === ${JSON.stringify(firstName)}`), 'first agent selection');
      await replace('#personal-agent-edit-goal', `Updated goal ${unique}`);
      await click('#personal-agent-edit-privacy');
      await press('ArrowDown', 'ArrowDown', 40);
      await press('Enter', 'Enter', 13);
      assert.equal(await evaluate('document.querySelector("#personal-agent-edit-privacy")?.value'), 'cloud-assisted');
      await click('.personal-agent-profile form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agents-status')?.textContent.includes('saved tasks keep their original goal and privacy')`),
        'profile update to disclose that saved task context remains unchanged');

      const storedAgents = (await (await fetch(`${apiOrigin}${agentsPath}`, { headers: { authorization: `Bearer ${token}` } })).json()).agents;
      assert.equal(storedAgents.length, 2, 'Both profiles are persisted under the current project.');
      const firstAgent = storedAgents.find(agent => agent.name === firstName);
      const secondAgent = storedAgents.find(agent => agent.name === secondName);
      assert.ok(firstAgent?.id && secondAgent?.id && firstAgent.id !== secondAgent.id, 'The identities have separate persisted IDs.');
      assert.equal(firstAgent.goal, `Updated goal ${unique}`);
      assert.equal(secondAgent.goal, secondGoal);
      assert.equal(secondAgent.privacy, 'cloud-assisted');
      const firstTasks = (await (await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}/tasks`, { headers: { authorization: `Bearer ${token}` } })).json()).tasks;
      const secondTasks = (await (await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(secondAgent.id)}/tasks`, { headers: { authorization: `Bearer ${token}` } })).json()).tasks;
      assert.equal(firstTasks.length, 1);
      assert.equal(secondTasks.length, 1);
      assert.equal(firstTasks[0].objective, firstObjective);
      assert.equal(secondTasks[0].objective, secondObjective);
      assert.deepEqual(firstTasks[0].personalAgentContextSnapshot, { name: firstName, goal: firstGoal, personality: '', instructions: '', privacy: 'local-only' },
        'The server preserves the complete creation-time context after profile edits.');
      assert.equal(secondTasks[0].personalAgentContextSnapshot.goal, secondGoal);
      assert.equal(secondTasks[0].personalAgentContextSnapshot.privacy, 'cloud-assisted');
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-context')?.textContent.includes(${JSON.stringify(firstGoal)})`),
        'the task card to display its saved context');

      await click('.personal-agent-controls button');
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-state.paused') && document.querySelector('.personal-agents-status')?.textContent.includes('No active-task cancellation was requested')`),
        'pause state and honest no-running-work feedback');
      assert.equal((await (await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}`, { headers: { authorization: `Bearer ${token}` } })).json()).agent.state, 'paused');
      assert.equal((await (await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}/tasks`, { headers: { authorization: `Bearer ${token}` } })).json()).tasks[0].state, 'queued',
        'Pausing leaves saved queued tasks available for later resumption.');

      await evaluate(`Array.from(document.querySelectorAll('.personal-agent-card')).find(button => button.textContent.includes(${JSON.stringify(firstName)}))?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-controls button')?.textContent.includes('Resume agent')`), 'resume control');
      await click('.personal-agent-controls button');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.personal-agent-state.active'))`), 'personal agent resume');
      await cdp.send('Page.reload');
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await click('#workspace-agents');
      await waitSelector('#personal-agents-title');
      await waitFor(async () => await evaluate('document.querySelectorAll(".personal-agent-card").length === 2'), 'profiles to reload after application restart');
      await evaluate(`Array.from(document.querySelectorAll('.personal-agent-card')).find(button => button.textContent.includes(${JSON.stringify(firstName)}))?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-context')?.textContent.includes(${JSON.stringify(firstGoal)})`),
        'the creation-time context to remain visible after reload');

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      const mobile = JSON.parse(await evaluate(`JSON.stringify({width:innerWidth,documentWidth:document.documentElement.scrollWidth,
        agentControls:document.querySelectorAll('.personal-agent-controls button').length,selected:document.querySelector('.personal-agent-card[aria-pressed="true"]')?.textContent,
        detailVisible:Boolean(document.querySelector('.personal-agent-context summary')?.getClientRects().length)})`));
      assert.equal(mobile.width, 390);
      assert.ok(mobile.documentWidth <= mobile.width, 'Personal-agent settings and task history have no mobile horizontal overflow.');
      assert.equal(mobile.agentControls > 0, true, 'Pause/resume controls remain reachable on mobile.');
      assert.ok(String(mobile.selected).includes(firstName), 'The selected agent is exposed to assistive technology.');
      assert.equal(mobile.detailVisible, true, 'Saved task context disclosure remains available on mobile.');
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      if (personalAgentDaemonInferenceOnly) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await click('#personal-agent-edit-privacy');
        await press('ArrowUp', 'ArrowUp', 40);
        await press('Enter', 'Enter', 13);
        assert.equal(await evaluate('document.querySelector("#personal-agent-edit-privacy")?.value'), 'local-only',
          'The user returns the profile to local-only before granting background execution.');
        await click('.personal-agent-profile form button[type="submit"]');
        await waitFor(async () => {
          const response = await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}`, { headers: { authorization: `Bearer ${token}` } });
          return response.ok && (await response.json()).agent.privacy === 'local-only';
        }, 'the saved local-only profile policy');
        await waitSelector('.personal-agent-task-background input');
        await click('.personal-agent-task-background input');
        await waitFor(async () => await evaluate('document.querySelector(".personal-agent-task-background input")?.checked === true'),
          'the visible per-task background grant');
        const grantedTasks = (await (await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}/tasks`, {
          headers: { authorization: `Bearer ${token}` }
        })).json()).tasks;
        assert.equal(grantedTasks[0].personalAgentBackgroundAllowed, true, 'The user-visible task grant is persisted independently of daemon opt-in.');
      }
      const daemonPath = '/v1/system/background-daemon';
      const readDaemonStatus = async () => {
        const response = await fetch(`${apiOrigin}${daemonPath}`, { headers: { authorization: `Bearer ${token}` } });
        assert.equal(response.status, 200, 'Background-agent status is protected by the authenticated API.');
        return response.json();
      };
      await click('section.personal-agent-daemon-panel input[type="checkbox"]');
      await waitFor(async () => {
        const status = await readDaemonStatus();
        return status.enabled && status.running ? status : null;
      }, 'opt-in background daemon to become healthy');
      if (personalAgentDaemonInferenceOnly) {
        const inferenceTaskId = firstTasks[0].id;
        await waitFor(async () => {
          const [status, taskResponse] = await Promise.all([
            readDaemonStatus(), fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(inferenceTaskId)}`, {
              headers: { authorization: `Bearer ${token}` }
            })
          ]);
          const task = taskResponse.ok ? await taskResponse.json() : null;
          return status.activeTaskId === inferenceTaskId && task?.state === 'running';
        }, 'the real local task to be claimed by the detached daemon', 20_000);
      } else {
        assert.equal((await (await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}/tasks`, { headers: { authorization: `Bearer ${token}` } })).json()).tasks[0].personalAgentBackgroundAllowed,
          false, 'Global opt-in does not grant a task permission by itself.');
      }
      if (!personalAgentDaemonInferenceOnly) {
        const triggerObjective = `Review the blocked task and prepare a recovery recommendation ${unique}`;
        await click('#personal-agent-trigger-event');
        await press('ArrowDown', 'ArrowDown', 40);
        await press('Enter', 'Enter', 13);
        assert.equal(await evaluate('document.querySelector("#personal-agent-trigger-event")?.value'), 'task.blocked',
          'The trigger event selector chooses a real project task state change.');
        await replace('#personal-agent-trigger-objective', triggerObjective);
        await click('.personal-agent-trigger-form button[type="submit"]');
        await waitFor(async () => await evaluate(`document.querySelector('.personal-agents-panel[aria-labelledby="agent-trigger-title"] .personal-agent-schedule-list')?.textContent.includes(${JSON.stringify(triggerObjective)})`),
          'the new event trigger to appear in the personal-agent workspace');
        const triggerListResponse = await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}/event-triggers`, {
          headers: { authorization: `Bearer ${token}` }
        });
        assert.equal(triggerListResponse.status, 200);
        const triggers = (await triggerListResponse.json()).triggers;
        const trigger = triggers.find(item => item.objective === triggerObjective);
        assert.ok(trigger?.id && trigger.state === 'enabled' && trigger.notificationsEnabled,
          'The UI saves an enabled, notification-aware project trigger.');

        const sourceObjective = `CDP blocked task for event trigger ${unique}`;
        const sourceResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks`, {
          method: 'POST', headers: { ...smokeAuth, 'idempotency-key': `trigger-source-${unique}` }, body: JSON.stringify({ objective: sourceObjective })
        });
        assert.equal(sourceResponse.status, 201);
        const sourceTask = await sourceResponse.json();
        const blocked = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(sourceTask.id)}/transition`, {
          method: 'POST', headers: smokeAuth, body: JSON.stringify({ revision: sourceTask.revision, state: 'blocked' })
        });
        assert.equal(blocked.status, 200, 'The event source is a persisted project task transition.');
        const triggeredTask = await waitFor(async () => {
          const response = await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}/tasks`, {
            headers: { authorization: `Bearer ${token}` }
          });
          if (!response.ok) return null;
          const result = await response.json();
          return result.tasks.find(task => task.objective.includes(sourceTask.id)) ?? null;
        }, 'the daemon to create the linked follow-up from the blocked task event');
        assert.equal(triggeredTask.state, 'queued');
        assert.equal(triggeredTask.personalAgentBackgroundAllowed, false,
          'The trigger saves a queued task without granting unattended execution.');
        await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-task-list')?.textContent.includes(${JSON.stringify(sourceTask.id)})`),
          'the actual trigger-created task to appear in the agent task history');
        const projectEvents = (await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, {
          headers: { authorization: `Bearer ${token}` }
        })).json()).events;
        assert.ok(projectEvents.some(event => event.type === 'personal-agent.trigger-fired' && event.payload?.taskId === triggeredTask.id));
        assert.ok(projectEvents.some(event => event.type === 'personal-agent.trigger-notification' && event.payload?.taskId === triggeredTask.id),
          'The enabled notification is a persisted project event, not a UI animation.');
        if (notificationReceiptOnly) {
          assert.ok(production, 'Run notification receipt verification against the production build.');
          await click('.mobile-nav button:first-child');
          await click('#workspace-inbox');
          await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-inbox-card')).some(card => card.textContent.includes(${JSON.stringify(sourceObjective)}) && card.textContent.includes('Save local receipt'))`), 'notification receipt action');
          await evaluate(`Array.from(document.querySelectorAll('.activity-inbox-card')).find(card => card.textContent.includes(${JSON.stringify(sourceObjective)})).querySelector('button.activity-secondary-button').focus()`);
          await press('Enter', 'Enter', 13);
          await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-inbox-card')).some(card => card.textContent.includes(${JSON.stringify(sourceObjective)}) && card.textContent.includes('Local receipt · Saved'))`), 'saved local receipt status');
          const inbox = await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/inbox`, { headers: smokeAuth })).json();
          const notice = inbox.items.find(item => item.kind === 'personal-agent-notification' && item.taskId === triggeredTask.id);
          assert.equal(notice?.localReceiptState, 'delivered');
          const receipt = readFileSync(`${apiEnv.ECHA_DB_PATH}.notification-receipts/${notice.eventId}.json`, 'utf8');
          assert.equal(JSON.parse(receipt).eventId, notice.eventId);
          assert.ok(!receipt.includes(sourceObjective), 'The receipt excludes task text.');
          const card = `Array.from(document.querySelectorAll('.activity-inbox-card')).find(card => card.textContent.includes(${JSON.stringify(sourceObjective)}))`;
          const cardButton = label => `Array.from((${card})?.querySelectorAll('button') ?? []).find(button => button.textContent.trim() === ${JSON.stringify(label)})`;
          await evaluate(`(${cardButton('Remove local receipt')})?.focus()`);
          await press('Enter', 'Enter', 13);
          await waitFor(async () => await evaluate(`document.querySelector('[aria-label="Confirm local receipt removal"]')?.textContent.includes('Changed files will be preserved')`), 'removal confirmation');
          await waitFor(async () => await evaluate(`document.activeElement === (${cardButton('Cancel')})`), 'cancel receives confirmation focus');
          await press('Escape', 'Escape', 27);
          await waitFor(async () => await evaluate(`!document.querySelector('[aria-label="Confirm local receipt removal"]')`), 'removal cancelled');
          await waitFor(async () => await evaluate(`document.activeElement === (${cardButton('Remove local receipt')})`), 'cancel returns focus to removal trigger');
          assert.equal(readFileSync(`${apiEnv.ECHA_DB_PATH}.notification-receipts/${notice.eventId}.json`, 'utf8'), receipt, 'Cancel preserves receipt bytes.');
          await evaluate(`(${cardButton('Remove local receipt')})?.focus()`);
          await press('Enter', 'Enter', 13);
          await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Confirm local receipt removal"]'))`), 'second removal confirmation');
          await evaluate(`(${cardButton('Confirm removal')})?.focus()`);
          await press('Enter', 'Enter', 13);
          await waitFor(async () => await evaluate(`(${card})?.textContent.includes('Local receipt · Removed')`), 'durable removed state');
          await waitFor(async () => await evaluate(`document.activeElement === document.querySelector('#inbox-list-title')`), 'removed trigger falls back to inbox heading');
          assert.equal(existsSync(`${apiEnv.ECHA_DB_PATH}.notification-receipts/${notice.eventId}.json`), false);
          const after = await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/inbox`, { headers: smokeAuth })).json();
          assert.equal(after.items.find(item => item.kind === 'personal-agent-notification' && item.taskId === triggeredTask.id)?.localReceiptState, 'cleaned');
          console.log('Notification receipt production direct-CDP passed: keyboard opt-in, metadata-only private receipt, Cancel focus, Escape and trigger focus return, confirmed removal, heading focus and durable Inbox status.');
          return;
        }
        await click('.mobile-nav button:nth-child(3)');
        await waitSelector('#activity-center-title');
        await waitFor(async () => await evaluate('Array.from(document.querySelectorAll(".activity-event h3")).some(node => node.textContent === "Personal-agent update")'),
          'the notification to appear in the real Activity center');
        await click('.mobile-nav button:first-child');
        await click('#workspace-agents');
        await waitSelector('#personal-agents-title');
        await evaluate(`Array.from(document.querySelectorAll('.personal-agent-card')).find(button => button.textContent.includes(${JSON.stringify(firstName)}))?.click()`);
        await waitFor(async () => await evaluate(`document.querySelector('#agent-profile-title')?.textContent === ${JSON.stringify(firstName)}`), 'the source agent selection after reviewing Activity');

        await evaluate(`Array.from(document.querySelectorAll('.personal-agents-panel[aria-labelledby="agent-trigger-title"] button'))
          .find(button => button.textContent.trim() === 'Revoke trigger')?.click()`);
        await waitFor(async () => await evaluate(`document.querySelector('.personal-agents-status')?.textContent.includes('Trigger revoked')`),
          'the visible revocation confirmation');
        const [revokedResponse, cancelledResponse] = await Promise.all([
          fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}/event-triggers/${encodeURIComponent(trigger.id)}`, {
            method: 'DELETE', headers: { authorization: `Bearer ${token}` }
          }),
          fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(triggeredTask.id)}`, {
            headers: { authorization: `Bearer ${token}` }
          })
        ]);
        assert.equal(revokedResponse.status, 200);
        assert.equal((await revokedResponse.json()).trigger.state, 'disabled');
        assert.equal((await cancelledResponse.json()).state, 'cancelled', 'Revocation immediately cancels the unstarted triggered task.');
      }

      await cdp.send('Page.navigate', { url: 'about:blank' });
      await stopOwnedProcess(apiProcess);
      apiProcess = start(process.execPath, ['dist/main.js'], rootDir, apiEnv);
      await waitFor(async () => (await fetch(`${apiOrigin}/health`)).ok, 'ECHA API after UI and API closure');
      const continuedDaemon = await waitFor(async () => {
        const status = await readDaemonStatus();
        return status.enabled && status.running ? status : null;
      }, 'detached local daemon continuity after API restart');
      if (personalAgentDaemonInferenceOnly) {
        const inferenceTaskId = firstTasks[0].id;
        let verifiedTask;
        try {
          verifiedTask = await waitFor(async () => {
            const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(inferenceTaskId)}`, {
              headers: { authorization: `Bearer ${token}` }
            });
            if (!response.ok) return null;
            const task = await response.json();
            return task.state === 'verifying' && task.evidence?.includes(daemonCompletionMarker) ||
              ['failed', 'blocked', 'cancelled'].includes(task.state) ? task : null;
          }, 'real local Ollama tool-call completion after daemon and API restart', 180_000);
        } catch (error) {
          const [taskResponse, daemonStatus, eventResponse] = await Promise.all([
            fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/tasks/${encodeURIComponent(inferenceTaskId)}`, {
              headers: { authorization: `Bearer ${token}` }
            }),
            readDaemonStatus(),
            fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, {
              headers: { authorization: `Bearer ${token}` }
            })
          ]);
          const task = taskResponse.ok ? await taskResponse.json() : { httpStatus: taskResponse.status };
          const events = eventResponse.ok ? (await eventResponse.json()).events : [];
          const taskEvents = events.filter(event => event.payload?.taskId === inferenceTaskId || event.payload?.id === inferenceTaskId)
            .map(event => ({ type: event.type, payload: event.payload }));
          throw new Error(`${error instanceof Error ? error.message : String(error)}; bounded daemon acceptance diagnostic=${JSON.stringify({
            task: { state: task.state, evidence: String(task.evidence ?? '').slice(0, 800) },
            daemon: { enabled: daemonStatus.enabled, running: daemonStatus.running, activeTaskId: daemonStatus.activeTaskId,
              errorCode: daemonStatus.errorCode, authorizedQueuedTasks: daemonStatus.authorizedQueuedTasks }, taskEvents
          })}`);
        }
        if (verifiedTask.state !== 'verifying' || !verifiedTask.evidence?.includes(daemonCompletionMarker)) {
          const failureEvents = (await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, {
            headers: { authorization: `Bearer ${token}` }
          })).json()).events
            .filter(event => event.payload?.taskId === inferenceTaskId || event.payload?.id === inferenceTaskId)
            .map(event => ({ type: event.type, payload: event.payload }));
          throw new Error(`Local daemon task ended in ${verifiedTask.state}; evidence=${String(verifiedTask.evidence ?? '').slice(0, 800)}; taskEvents=${JSON.stringify(failureEvents)}`);
        }
        assert.match(verifiedTask.evidence, new RegExp(daemonCompletionMarker));
        const recent = await (await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(project.id)}/events/recent?limit=100`, {
          headers: { authorization: `Bearer ${token}` }
        })).json();
        const taskEvents = recent.events.filter(event => event.payload?.taskId === inferenceTaskId || event.payload?.id === inferenceTaskId);
        assert.ok(taskEvents.some(event => event.type === 'personal-agent.background-started'), 'The worker persisted its start event.');
        assert.ok(taskEvents.some(event => event.type === 'personal-agent.background-stopped'), 'The worker persisted its stop event.');
        assert.ok(taskEvents.some(event => event.type === 'task.transitioned' && event.payload?.to === 'verifying'),
          'The actual model completion-tool call left the task waiting for independent verification.');
        const completionEffect = taskEvents.find(event => event.type === 'tool.claimed' && event.payload?.toolId === 'task.recordCompletion');
        assert.ok(completionEffect, 'The actual local model invoked the registered task completion tool.');
        assert.ok(taskEvents.some(event => event.type === 'tool.finished' && event.payload?.id === completionEffect.payload.id && event.payload?.state === 'succeeded'),
          'The registered completion tool returned successfully.');
        const revoked = await fetch(`${apiOrigin}${agentsPath}/${encodeURIComponent(firstAgent.id)}/tasks/${encodeURIComponent(inferenceTaskId)}/background`, {
          method: 'PATCH', headers: smokeAuth, body: JSON.stringify({ allowed: false })
        });
        assert.equal(revoked.status, 200, 'The test revokes its one-task background authorization after the inference proof.');
        assert.equal(continuedDaemon.authorizedQueuedTasks, 0, 'The verified task is no longer queued for daemon execution.');
      } else {
        assert.equal(continuedDaemon.authorizedQueuedTasks, 0, 'No background task runs without its separate per-task grant.');
      }

      await cdp.send('Page.navigate', { url: webOrigin });
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await cdp.send('Emulation.clearDeviceMetricsOverride');
      await click('.mobile-nav button:first-child');
      await click('#workspace-agents');
      await waitFor(async () => await evaluate('document.querySelectorAll(".personal-agent-card").length === 2'), 'agent workspace after daemon restart');
      await waitSelector('#personal-agents-title');
      await waitFor(async () => await evaluate('Boolean(document.querySelector("section.personal-agent-daemon-panel input[type=checkbox]"))'),
        'background-agent controls after API restart');
      await waitFor(async () => await evaluate('document.querySelector("section.personal-agent-daemon-panel input[type=checkbox]")?.checked === true'),
        'persisted background-agent opt-in in the UI');
      assert.equal(await evaluate('document.querySelector("section.personal-agent-daemon-panel input[type=checkbox]")?.checked'), true,
        'The UI reflects persisted daemon opt-in after restart.');
      await click('section.personal-agent-daemon-panel input[type="checkbox"]');
      await waitFor(async () => {
        const status = await readDaemonStatus();
        return !status.enabled && !status.running ? status : null;
      }, 'background daemon to stop after opt-out');
      await screenshot(join(evidenceDir, 'personal-agent-background-daemon-cdp.png'));
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log(personalAgentDaemonInferenceOnly
        ? `Personal-agent daemon real-inference CDP flow passed: actual Ollama qwen2.5:3b completion-tool call for ${daemonCompletionMarker}, durable task and daemon events across UI/API closure and API restart, post-inference task grant revocation, daemon opt-out, and mobile layout. The task remains in verification for independent human review.`
        : 'Personal-agent and background-daemon direct-CDP flow passed against the built ECHA UI/API: separate project identities and task snapshots, accessible local-only opt-in, detached worker continuity while the UI and API were closed, explicit per-task grant boundary, restart persistence, opt-out shutdown, and mobile layout. The queue was intentionally ungranted, so no model inference was started.');
      return;
    }
    if (personalWorkspaceOnly) {
      const unique = randomBytes(6).toString('hex');
      const taskObjective = `CDP verified personal workspace task ${unique}`;
      const memoryText = `CDP verified project memory ${unique}`;
      await click('#workspace-home');
      await waitSelector('#home-task-objective');
      await waitFor(async () => await evaluate(`document.querySelector('.home-live-status')?.classList.contains('connected')`),
        'Home live event connection');
      assert.match(await evaluate('document.querySelector("#home-title")?.textContent ?? ""'), /^(?:Good morning|Good afternoon|Good evening)[.]$/i,
        'Home presents the personal-assistant greeting.');
      assert.match(await evaluate('document.querySelector(".home-task-composer")?.textContent ?? ""'), /Create task/,
        'Home exposes the integrated task composer.');
      assert.equal(await evaluate('document.querySelector("#home-task-objective")?.rows'), 2,
        'The quick-task field keeps the Home header compact.');
      const homeSectionOrder = await evaluate(`(() => {
        const activity = document.querySelector('#home-activity-title');
        const work = document.querySelector('#home-agent-work-title');
        const review = document.querySelector('#home-review-title');
        return Boolean(activity && work && review &&
          (activity.compareDocumentPosition(work) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          (work.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING));
      })()`);
      assert.equal(homeSectionOrder, true,
        'Home presents activity first, followed by current work and decisions.');
      const daemonStatusResponse = await fetch(`${apiOrigin}/v1/system/background-daemon`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(daemonStatusResponse.status, 200, 'Home background status is connected to the authenticated daemon endpoint.');
      const daemonStatus = await daemonStatusResponse.json();
      const daemonStateClass = !daemonStatus.enabled ? 'off' : daemonStatus.errorCode ? 'attention'
        : !daemonStatus.running ? 'starting' : daemonStatus.activeTaskId ? 'working' : 'ready';
      await waitFor(async () => await evaluate(`document.querySelector('.home-daemon-status')?.classList.contains(${JSON.stringify(daemonStateClass)})`),
        'Home renders the persisted background-agent status');
      const homeDaemonView = JSON.parse(await evaluate(`JSON.stringify({label:document.querySelector('.home-daemon-status')?.textContent.trim(),
        description:document.querySelector('.home-daemon-description')?.textContent ?? '',
        heading:document.querySelector('#home-background-title')?.textContent ?? ''})`));
      assert.equal(homeDaemonView.heading, 'Background status', 'The Home background status panel has a clear accessible heading.');
      assert.equal(homeDaemonView.label, daemonStateClass === 'working' ? 'Working' : daemonStateClass === 'attention' ? 'Needs attention'
        : daemonStateClass === 'starting' ? 'Starting' : daemonStateClass === 'ready' ? 'Ready' : 'Off',
        'The status label matches the authenticated daemon API response.');
      if (daemonStatus.authorizedQueuedTasks > 0) {
        assert.ok(homeDaemonView.description.includes(String(daemonStatus.authorizedQueuedTasks)),
          'The Home status reports the server-authorized queued-task count.');
      }
      await click('.home-daemon-manage');
      await waitSelector('#personal-agents-title');
      assert.ok(await evaluate('Boolean(document.querySelector("section.personal-agent-daemon-panel input[type=checkbox]"))'),
        'Home routes to the real persistent-agent controls.');
      await click('#workspace-home');
      await waitSelector('#home-task-objective');
      const daemonTextContrast = JSON.parse(await evaluate(`JSON.stringify((() => {
        const luminance = color => {
          const channels = color.match(/[\\d.]+/g)?.slice(0, 3).map(Number) ?? [];
          if (channels.length !== 3) return 0;
          const linear = channels.map(value => { const channel = value / 255; return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; });
          return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
        };
        const contrast = (foreground, background) => {
          const first = luminance(foreground); const second = luminance(background);
          return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
        };
        const card = document.querySelector('.home-background-card');
        const eyebrow = card?.querySelector('.home-eyebrow');
        const description = card?.querySelector('.home-daemon-description');
        return { eyebrow: contrast(getComputedStyle(eyebrow).color, getComputedStyle(card).backgroundColor),
          description: contrast(getComputedStyle(description).color, getComputedStyle(card).backgroundColor),
          eyebrowColor: getComputedStyle(eyebrow).color, descriptionColor: getComputedStyle(description).color,
          cardColor: getComputedStyle(card).backgroundColor, descriptionBackground: getComputedStyle(card).backgroundColor };
      })())`));
      assert.ok(daemonTextContrast.eyebrow >= 4.5, `Home background eyebrow contrast is ${daemonTextContrast.eyebrow}:1, below 4.5:1.`);
      assert.ok(daemonTextContrast.description >= 4.5,
        `Home background description contrast is ${daemonTextContrast.description}:1, below 4.5:1 (${daemonTextContrast.descriptionColor} on ${daemonTextContrast.descriptionBackground}).`);
      await type('#home-task-objective', taskObjective);
      await click('.home-task-composer button[type="submit"]');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.home-task-list button')).some(button => button.textContent.includes(${JSON.stringify(taskObjective)}))`),
        'persisted task visible on Home');
      const createdTask = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent((await (await fetch(`${apiOrigin}/v1/projects`, { headers: { authorization: `Bearer ${token}` } })).json()).projects[0].id)}/tasks`, {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(createdTask.status, 200, 'The task screen uses the authenticated project task API.');
      const createdTaskPayload = await createdTask.json();
      assert.ok(createdTaskPayload.tasks.some(task => task.objective === taskObjective), 'Home task creation persisted to the backend.');
      const smokeProjectId = createdTaskPayload.tasks.find(task => task.objective === taskObjective).projectId;

      const smokeAuth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
      const agentObjective = `Home review task ${unique}`;
      const agentResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/personal-agents`, {
        method: 'POST', headers: smokeAuth,
        body: JSON.stringify({ name: `Research agent ${unique}`, goal: 'Keep the Home activity identity project-scoped.' })
      });
      assert.equal(agentResponse.status, 201, 'The activity fixture uses a real project-scoped personal agent.');
      const agent = (await agentResponse.json()).agent;
      const agentTaskResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/personal-agents/${encodeURIComponent(agent.id)}/tasks`, {
        method: 'POST', headers: smokeAuth, body: JSON.stringify({ objective: agentObjective })
      });
      assert.equal(agentTaskResponse.status, 201, 'The task is linked through the authenticated personal-agent API.');
      let agentTask = (await agentTaskResponse.json()).task;
      for (const state of ['running', 'verifying']) {
        const transition = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks/${encodeURIComponent(agentTask.id)}/transition`, {
          method: 'POST', headers: smokeAuth, body: JSON.stringify({ revision: agentTask.revision, state,
            ...(state === 'verifying' ? { evidence: `Local browser fixture report ${unique}: the task review flow is connected to its saved project event.` } : {}) })
        });
        assert.equal(transition.status, 200, `The persisted task entered ${state} for the live Home fixture.`);
        agentTask = await transition.json();
      }
      assert.equal(agentTask.reviewMode, 'personal-agent-report', 'The project API classifies the unbound personal-agent outcome for explicit human review.');
      await waitFor(async () => await evaluate(`document.querySelector('.home-active-work-list')?.textContent.includes(${JSON.stringify(taskObjective)}) &&
        document.querySelector('.home-review-list')?.textContent.includes(${JSON.stringify(agentObjective)})`),
      'Home separates queued work from its real pending review item');
      assert.equal(await evaluate(`document.querySelectorAll('.home-overview button')[0]?.querySelector('strong')?.textContent`), '1',
        'Home excludes the verifying task from its active-work count.');
      assert.equal(await evaluate(`document.querySelectorAll('.home-overview button')[1]?.querySelector('strong')?.textContent`), '1',
        'Home counts the pending verification decision.');
      await waitFor(async () => await evaluate(`document.querySelector('.home-event-list')?.textContent.includes(${JSON.stringify(agentObjective)}) &&
        document.querySelector('.home-event-list')?.textContent.includes('awaiting review')`),
      'Home activity shows the real task transition and review status');
      assert.equal(await evaluate(`document.querySelector('.home-review-list .home-review-action')?.getAttribute('aria-label')`),
        `Open review for ${agentObjective}`, 'The pending decision has an accessible action tied to its real task.');
      assert.ok(await evaluate(`getComputedStyle(document.querySelector('.home-activity-card')).display !== 'none' &&
        document.querySelector('.home-activity-card').getBoundingClientRect().height > 0`),
      'The project-backed activity feed is rendered as visible Home content.');
      await waitFor(async () => await evaluate(`document.querySelector('.agent-presence small')?.textContent.includes('1 personal agent in this project')`),
        'the navigation refreshes the real project-agent count');
      const reviewLink = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/personal-agent-activity`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(reviewLink.status, 200, 'Home agent activity comes from the authenticated project API.');
      assert.ok((await reviewLink.json()).items.some(item => item.taskId === agentTask.id && item.agentName === agent.name && item.state === 'verifying'),
        'The agent task label and status come from its durable project record.');
      await click('.home-review-action');
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-detail-panel')?.textContent.includes(${JSON.stringify(agentObjective)})`),
        'Home review action opens the exact task requiring verification');
      assert.ok(await evaluate(`document.querySelector('.tasks-detail-panel')?.textContent.includes(${JSON.stringify(`Local browser fixture report ${unique}`)}) &&
        Boolean(document.querySelector('[data-review-decision="accept"]')) && Boolean(document.querySelector('[data-review-decision="reject"]'))`),
      'The report and explicit approve/decline controls are visible before a decision.');
      await click('#workspace-activity');
      await waitSelector('#activity-decisions-title');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-decisions')?.textContent.includes(${JSON.stringify(agentObjective)})`),
        'Activity shows the persisted pending review');
      // Resolve the actual inbox title, which may include a review prefix.
      const activityReviewSelector = await evaluate(`(() => {
        const card = Array.from(document.querySelectorAll('.activity-decisions .activity-inbox-card'))
          .find(item => item.textContent.includes(${JSON.stringify(agentObjective)}));
        const button = card?.querySelector('button');
        if (!button) return null;
        button.setAttribute('data-smoke-activity-review', 'true');
        return '[data-smoke-activity-review="true"]';
      })()`);
      assert.ok(activityReviewSelector, 'The pending review has an explicit action.');
      await click(activityReviewSelector);
      await waitSelector('#selected-task-title');
      assert.equal(await evaluate(`document.querySelector('#selected-task-title')?.textContent`), agentObjective,
        'Activity review opens the exact persisted task.');
      await click('#workspace-home');
      await waitSelector('#home-task-objective');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 390'), 'Home mobile review viewport');
      await evaluate(`document.querySelector('.home-review-action')?.scrollIntoView({ block: 'center' })`);
      await waitFor(async () => await evaluate(`(() => { const rect = document.querySelector('.home-review-action')?.getBoundingClientRect(); return matchMedia('(max-width: 520px)').matches && rect?.height >= 44 && rect.bottom > 0 && rect.top < innerHeight; })()`), 'mobile Home review touch target');
      const homeReviewTarget = JSON.parse(await evaluate(`JSON.stringify((() => {
        const button = document.querySelector('.home-review-action');
        const rect = button?.getBoundingClientRect();
        return { label:button?.getAttribute('aria-label') ?? '', width:rect?.width ?? 0, height:rect?.height ?? 0,
          inViewport:Boolean(rect && rect.bottom > 0 && rect.top < innerHeight), documentWidth:document.documentElement.scrollWidth };
      })())`));
      assert.equal(homeReviewTarget.label, `Open review for ${agentObjective}`, 'Mobile review action retains its specific accessible name.');
      assert.ok(homeReviewTarget.documentWidth <= 390, 'The Home review layout does not overflow the mobile viewport.');
      assert.equal(homeReviewTarget.inViewport, true, 'Scrolling to the Home review action brings it into the mobile viewport.');
      assert.ok(homeReviewTarget.height >= 44, 'The visible Home approval action meets the 44px mobile touch target.');
      await evaluate('document.querySelector(".home-daemon-manage")?.scrollIntoView({ block: "center" })');
      const daemonManageTarget = JSON.parse(await evaluate(`JSON.stringify((() => {
        const button = document.querySelector('.home-daemon-manage');
        const rect = button?.getBoundingClientRect();
        return { label:button?.textContent?.trim() ?? '', height:rect?.height ?? 0,
          inViewport:Boolean(rect && rect.bottom > 0 && rect.top < innerHeight), documentWidth:document.documentElement.scrollWidth };
      })())`));
      assert.equal(daemonManageTarget.label, 'Manage personal agents', 'The background-status action remains clearly named on mobile.');
      assert.ok(daemonManageTarget.documentWidth <= 390, 'The background-status card does not overflow a mobile viewport.');
      assert.equal(daemonManageTarget.inViewport, true, 'The background-agent control can be brought into the mobile viewport.');
      assert.ok(daemonManageTarget.height >= 44, 'The background-agent control meets the 44px mobile touch target.');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor(async () => await evaluate('innerWidth === 1280'), 'Home desktop viewport restoration');
      await evaluate('document.querySelector(".main-panel")?.scrollTo(0, 0)');
      await screenshot(join(evidenceDir, 'dots-home-activity-first-cdp.png'));

      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-event-list')?.textContent.includes('Task created') &&
        document.querySelector('.activity-live-status')?.classList.contains('connected')`),
        'activity feed reflects the persisted task event');
      const activitySummary = await evaluate('document.querySelector(".activity-summary")?.textContent ?? ""');
      assert.ok(activitySummary.includes('2 open tasks'), 'Activity summarizes unresolved project tasks without calling queued or waiting work active.');
      const activityTextContrast = JSON.parse(await evaluate(`JSON.stringify((() => {
        const luminance = color => {
          const channels = color.match(/[\\d.]+/g)?.slice(0, 3).map(Number) ?? [];
          if (channels.length !== 3) return 0;
          const linear = channels.map(value => { const channel = value / 255; return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; });
          return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
        };
        const contrast = (foreground, background) => {
          const first = luminance(foreground); const second = luminance(background);
          return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
        };
        const opaque = color => {
          const channels = color.match(/[\\d.]+/g) ?? [];
          return channels.length < 4 || Number(channels[3]) >= 0.99;
        };
        const selectors = '.activity-eyebrow,.activity-intro,.activity-live-status,.activity-agent-intro,.activity-agent-run-heading time,' +
          '.activity-agent-task-id,.activity-agent-state,.activity-agent-parent,.activity-agent-progress-copy,.activity-agent-step,' +
          '.activity-agent-last-event,.activity-agent-review-note,.activity-card-copy p,.activity-card-copy time,.activity-agent-name,' +
          '.activity-task-list time,.activity-task-status,.activity-approval-note';
        return Array.from(document.querySelectorAll(selectors)).filter(node => node.textContent.trim()).map(node => {
          const foreground = getComputedStyle(node).color;
          let surface = node; let background = getComputedStyle(surface).backgroundColor;
          while (surface.parentElement && !opaque(background)) { surface = surface.parentElement; background = getComputedStyle(surface).backgroundColor; }
          return { selector: node.className?.toString() || node.tagName.toLowerCase(), text: node.textContent.trim().slice(0, 50),
            ratio: contrast(foreground, background), foreground, background };
        });
      })())`));
      assert.ok(activityTextContrast.length >= 12, `Expected rendered Activity labels and details; measured ${activityTextContrast.length}.`);
      const activityLowContrast = activityTextContrast.filter(item => item.ratio < 4.5);
      assert.deepEqual(activityLowContrast, [], `Activity secondary text must meet WCAG AA 4.5:1: ${JSON.stringify(activityLowContrast)}`);
      console.log(`Activity open-work labels and ${activityTextContrast.length} rendered text samples passed; minimum contrast ${Math.min(...activityTextContrast.map(item => item.ratio)).toFixed(2)}:1.`);
      assert.ok(await evaluate(`Array.from(document.querySelectorAll('.activity-event')).some(item =>
        item.textContent.includes(${JSON.stringify(taskObjective)}) && Boolean(item.querySelector('.activity-event-link')))`),
      'Live activity shows safe task context and an actionable task link.');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-task-list .activity-agent-name')).some(item =>
        item.textContent.includes(${JSON.stringify(agent.name)}))`), 'Activity shows the task’s personal-agent identity');

      const specialistParentObjective = `CDP specialist activity parent ${unique}`;
      const specialistObjective = `Inspect build configuration ${unique}`;
      const specialistParentResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks`, {
        method: 'POST', headers: smokeAuth, body: JSON.stringify({ objective: specialistParentObjective })
      });
      assert.equal(specialistParentResponse.status, 201, 'The specialist activity fixture uses the authenticated task API.');
      const specialistParent = await specialistParentResponse.json();
      const specialistAssignmentResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks/${encodeURIComponent(specialistParent.id)}/assignments`, {
        method: 'POST', headers: { ...smokeAuth, 'idempotency-key': `cdp-specialist-${unique}` },
        body: JSON.stringify({ specialist: 'coding', objective: specialistObjective,
          acceptance: 'Inspect the saved build configuration and report a verifiable next step.' })
      });
      assert.equal(specialistAssignmentResponse.status, 201, 'The specialist is a durable project assignment.');
      const specialistAssignment = (await specialistAssignmentResponse.json()).assignment;
      const specialistCard = `.activity-agent-run[data-agent-assignment-id="${specialistAssignment.id}"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(specialistCard)})?.textContent.includes('Coding specialist') &&
        document.querySelector(${JSON.stringify(specialistCard)})?.textContent.includes('Queued') &&
        document.querySelector(${JSON.stringify(specialistCard)})?.textContent.includes('0 of 1 steps') &&
        document.querySelector(${JSON.stringify(specialistCard)})?.textContent.includes('Current step: ${specialistObjective}'))`),
      'Activity shows the specialist role, persisted state, plan milestone, and current objective');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(specialistCard)})?.textContent.includes('Latest update:') &&
        document.querySelector(${JSON.stringify(specialistCard)})?.textContent.includes('Assigned coding agent')`),
      'Activity shows the persisted specialist assignment event as its latest update');
      assert.ok(await evaluate(`Array.from(document.querySelectorAll('.activity-event')).some(item =>
        item.textContent.includes('Specialist assigned') && item.textContent.includes(${JSON.stringify(specialistObjective)}) &&
        Boolean(item.querySelector('.activity-event-link')))`), 'The live timeline includes a persisted and actionable specialist assignment event.');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-center > .sr-only[role="status"][aria-live="polite"]')?.textContent.includes('Specialist assigned')`),
        'the live Activity timeline politely announces a newly delivered event to assistive technology');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(specialistCard)})?.querySelector('progress')?.getAttribute('aria-label')`),
        'Coding plan progress', 'Plan progress has an accessible name.');
      await click(`${specialistCard} .activity-agent-actions button`);
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-detail-panel')?.textContent.includes(${JSON.stringify(specialistObjective)})`),
        'Open specialist task links to the exact task in Tasks');

      const historyMarkerObjective = `CDP older Activity marker ${unique}`;
      const historyMarkerResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks`, {
        method: 'POST', headers: smokeAuth, body: JSON.stringify({ objective: historyMarkerObjective })
      });
      assert.equal(historyMarkerResponse.status, 201, 'The pagination marker is a real persisted project task.');
      const historyMarkerTask = await historyMarkerResponse.json();
      for (let index = 0; index < 51; index++) {
        const objective = `CDP history page fixture ${index + 1} ${unique}`;
        const createdResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks`, {
          method: 'POST', headers: smokeAuth, body: JSON.stringify({ objective })
        });
        assert.equal(createdResponse.status, 201, `History fixture ${index + 1} is saved through the authenticated task API.`);
        const created = await createdResponse.json();
        const cancelledResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks/${encodeURIComponent(created.id)}/transition`, {
          method: 'POST', headers: smokeAuth, body: JSON.stringify({ revision: created.revision, state: 'cancelled' })
        });
        assert.equal(cancelledResponse.status, 200, `History fixture ${index + 1} reaches a terminal state without opening work.`);
      }
      const recentMarkerCheck = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/events/recent?limit=100`, { headers: smokeAuth });
      assert.equal(recentMarkerCheck.status, 200);
      const recentMarkerEvents = (await recentMarkerCheck.json()).events;
      const eventTaskId = event => event.payload?.taskId ?? event.payload?.id;
      assert.equal(recentMarkerEvents.some(event => eventTaskId(event) === historyMarkerTask.id), false,
        'The old marker is outside the recent-event window and must be reached through history pages.');
      const firstHistoryResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/events/history?limit=50`, { headers: smokeAuth });
      assert.equal(firstHistoryResponse.status, 200);
      const firstHistoryPage = await firstHistoryResponse.json();
      assert.equal(firstHistoryPage.events.length, 50, 'The history API returns one bounded page.');
      assert.equal(firstHistoryPage.hasMore, true);
      assert.equal(firstHistoryPage.events.some(event => eventTaskId(event) === historyMarkerTask.id), false);
      let nextHistoryCursor = firstHistoryPage.nextCursor;
      let markerInHistory = false;
      let historyPagesRead = 0;
      while (nextHistoryCursor !== null && historyPagesRead < 8 && !markerInHistory) {
        const historyPageResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/events/history?limit=50&beforeSequence=${nextHistoryCursor}`, {
          headers: smokeAuth
        });
        assert.equal(historyPageResponse.status, 200);
        const historyPage = await historyPageResponse.json();
        assert.ok(historyPage.events.every(event => event.sequence < nextHistoryCursor), 'History page cursors are exclusive.');
        markerInHistory ||= historyPage.events.some(event => eventTaskId(event) === historyMarkerTask.id);
        nextHistoryCursor = historyPage.nextCursor;
        historyPagesRead++;
      }
      assert.equal(markerInHistory, true, 'The old task marker is reachable by walking the persisted history cursors.');

      await cdp.send('Page.reload');
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(smokeProjectId)}`),
        'the same active project after re-authentication');
      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(specialistCard)}))`),
        'the durable specialist run survives a full browser reload');
      const reloadedAgentCardText = await evaluate(`document.querySelector(${JSON.stringify(specialistCard)})?.textContent ?? ''`);
      assert.ok(reloadedAgentCardText.includes('Queued'), `The persisted specialist assignment should still be queued; received ${reloadedAgentCardText}`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.activity-load-older-button')) &&
        !Array.from(document.querySelectorAll('.activity-event')).some(item => item.textContent.includes(${JSON.stringify(historyMarkerObjective)}))`),
      'Activity starts with a recent page while older entries remain available');
      assert.equal(await evaluate(`document.querySelector('.activity-event-list')?.dataset.historyPages`), '1',
        'Activity begins with one bounded event-history page.');
      await evaluate(`(() => {
        const original = window.fetch.bind(window);
        let failed = false;
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (!failed && url.includes('/events/history') && url.includes('beforeSequence=')) {
            failed = true;
            return new Response(JSON.stringify({ error: 'FIXTURE_HISTORY_UNAVAILABLE' }),
              { status: 503, headers: { 'content-type': 'application/json' } });
          }
          return original(input, init);
        };
      })()`);
      await click('.activity-load-older-button');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.activity-history-error[role="alert"] .activity-secondary-button'))`),
        'Activity presents a recoverable older-history error after the injected local failure');
      assert.equal(await evaluate(`document.querySelector('.activity-history-error')?.textContent.includes('FIXTURE_HISTORY_UNAVAILABLE')`), false,
        'The history error UI does not expose internal provider or route details.');
      const liveHistoryObjective = `CDP live SSE during history paging ${unique}`;
      const liveHistoryTaskResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks`, {
        method: 'POST', headers: smokeAuth, body: JSON.stringify({ objective: liveHistoryObjective })
      });
      assert.equal(liveHistoryTaskResponse.status, 201, 'The SSE continuity check creates a real task in the same project.');
      const liveHistoryTask = await liveHistoryTaskResponse.json();
      const liveEventsResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/events/recent?limit=100`, { headers: smokeAuth });
      assert.equal(liveEventsResponse.status, 200);
      const liveEvents = (await liveEventsResponse.json()).events;
      const liveTopSequence = Math.max(...liveEvents.map(event => event.sequence));
      await waitFor(async () => await evaluate(`document.querySelector('.activity-event-list')?.querySelector('li[data-sequence="${liveTopSequence}"]')?.textContent.includes(${JSON.stringify(liveHistoryObjective)})`),
        'the actual project SSE stream adds its new task event while history paging is in error recovery');
      await click('.activity-history-error .activity-secondary-button');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-event-list')?.dataset.historyPages === '2' &&
        !document.querySelector('.activity-history-error')`), 'Activity successfully retries the failed cursor page', 8_000);
      assert.equal(await evaluate(`document.querySelector('.activity-event-list')?.querySelector('li:first-child')?.getAttribute('data-sequence')`),
        String(liveTopSequence), 'Loading an older page leaves the live SSE event at the top of the timeline.');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 390'), 'Activity history mobile viewport');
      await evaluate(`document.querySelector('.activity-load-older-button')?.scrollIntoView({ block:'center' })`);
      const historyControlMobile = JSON.parse(await evaluate(`JSON.stringify((() => {
        const button = document.querySelector('.activity-load-older-button');
        return { height:button?.getBoundingClientRect().height ?? 0, documentWidth:document.documentElement.scrollWidth };
      })())`));
      assert.ok(historyControlMobile.height >= 44, 'The available history action keeps a 44px minimum touch target.');
      assert.ok(historyControlMobile.documentWidth <= 390, 'The history timeline does not overflow a mobile viewport.');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor(async () => await evaluate('innerWidth === 1280'), 'Activity desktop viewport restoration');
      let markerVisible = await evaluate(`Array.from(document.querySelectorAll('.activity-event')).some(item => item.textContent.includes(${JSON.stringify(historyMarkerObjective)}))`);
      for (let page = 2; page < 8 && !markerVisible; page++) {
        await click('.activity-load-older-button');
        await waitFor(async () => await evaluate(`document.querySelector('.activity-event-list')?.dataset.historyPages === ${JSON.stringify(String(page + 1))}`),
          'the next persisted Activity page to finish loading', 8_000);
        markerVisible = await evaluate(`Array.from(document.querySelectorAll('.activity-event')).some(item => item.textContent.includes(${JSON.stringify(historyMarkerObjective)}))`);
      }
      assert.equal(markerVisible, true, 'Loading older Activity pages reveals the real marker task outside the recent-event window.');
      const renderedHistorySequences = JSON.parse(await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('.activity-event')).map(item => Number(item.dataset.sequence)))`));
      assert.deepEqual(renderedHistorySequences, [...new Set(renderedHistorySequences)].sort((left, right) => right - left),
        'The merged recent, live, and historical timeline remains strictly newest-first with no duplicate sequences.');
      assert.equal(renderedHistorySequences[0], liveTopSequence, 'The newest live event remains first after every older page is loaded.');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.activity-event')).filter(item => item.textContent.includes(${JSON.stringify(historyMarkerObjective)})).length`), 1,
        'The old persisted marker appears once after pages are merged.');
      console.log(`Activity history passed against saved project events: a marker beyond the recent 100-entry window appeared after ${historyPagesRead} exclusive API cursors and the live timeline loaded it through its UI control.`);
      await screenshot(join(evidenceDir, 'dots-specialist-activity-cdp.png'));

      const scheduledObjective = `CDP verified one-time agent schedule ${unique}`;
      await click('#workspace-agents');
      await waitSelector('#personal-agents-title');
      await waitFor(async () => await evaluate(`document.querySelector('#agent-profile-title')?.textContent === ${JSON.stringify(agent.name)}`),
        'the scheduled task agent profile');
      assert.equal(await evaluate('document.querySelector("#personal-agent-schedule-time")?.value.length === 16'), true,
        'The schedule form provides a local date and minute.');
      assert.equal(await evaluate('Boolean(document.querySelector("#personal-agent-schedule-zone")?.value)'), true,
        'The schedule shows the browser IANA time zone.');
      assert.equal(await evaluate('document.querySelector(".personal-agent-schedule-consent input")?.checked'), false,
        'Unattended permission is unchecked by default.');
      await type('#personal-agent-schedule-objective', scheduledObjective);
      await click('.personal-agent-schedule-form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-schedule-list')?.textContent.includes(${JSON.stringify(scheduledObjective)})`),
        'one-time schedule to persist and appear in the agent workspace');
      const scheduleResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/personal-agents/${encodeURIComponent(agent.id)}/schedules`, {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(scheduleResponse.status, 200, 'The schedule workspace is connected to its authenticated API.');
      const savedSchedules = (await scheduleResponse.json()).schedules;
      assert.ok(savedSchedules.some(schedule => schedule.objective === scheduledObjective && schedule.state === 'scheduled' && schedule.backgroundAllowed === false),
        'The database stores the same due task without granting unattended work.');
      await evaluate('document.querySelector("#agent-schedule-title")?.scrollIntoView({block:"start"})');
      await screenshot(join(evidenceDir, 'dots-one-time-schedules-cdp.png'));
      await click('.personal-agent-schedule-card button');
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-schedule-list')?.textContent.includes('Disabled')`),
        'the user can disable a pending schedule');
      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-event')).some(item =>
        item.textContent.includes('Task scheduled') && item.textContent.includes(${JSON.stringify(scheduledObjective)}) === false) &&
        Array.from(document.querySelectorAll('.activity-event')).some(item => item.textContent.includes('Schedule disabled'))`),
      'the live activity timeline shows scheduled and disabled events in plain language');
      const weeklyObjective = `CDP verified weekly agent schedule ${unique}`;
      await click('#workspace-agents');
      await waitSelector('#personal-agents-title');
      await waitFor(async () => await evaluate(`document.querySelector('#agent-profile-title')?.textContent === ${JSON.stringify(agent.name)}`),
        'the weekly schedule agent profile');
      await type('#personal-agent-schedule-objective', weeklyObjective);
      await click('#personal-agent-schedule-frequency');
      await press('ArrowDown', 'ArrowDown', 40);
      await press('ArrowDown', 'ArrowDown', 40);
      await press('Enter', 'Enter', 13);
      assert.equal(await evaluate('document.querySelector("#personal-agent-schedule-frequency")?.value'), 'weekly',
        'The real schedule form selects weekly recurrence.');
      assert.equal(await evaluate('document.querySelector(".personal-agent-schedule-form button[type=submit]")?.disabled'), true,
        'A weekly schedule cannot submit without a selected weekday and overlap policy.');
      const wednesday = '.personal-agent-weekday-options label:nth-child(3) input';
      assert.equal(await accessibleName(wednesday), 'Wednesday', 'The visible weekday checkbox has a full accessible name.');
      await click(wednesday);
      await click('#personal-agent-schedule-overlap');
      await press('ArrowDown', 'ArrowDown', 40);
      await press('Enter', 'Enter', 13);
      assert.equal(await evaluate('document.querySelector("#personal-agent-schedule-overlap")?.value'), 'earlier',
        'The user explicitly chooses a fall-back overlap policy.');
      assert.equal(await evaluate('document.querySelector(".personal-agent-schedule-form button[type=submit]")?.disabled'), false,
        'The recurrence form becomes available after valid weekday and overlap choices.');
      const requestedStart = await evaluate('document.querySelector("#personal-agent-schedule-time")?.value');
      await click('.personal-agent-schedule-form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-schedule-list')?.textContent.includes(${JSON.stringify(weeklyObjective)})`),
        'the weekly schedule to persist and appear in the agent workspace');
      const weeklyScheduleResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/personal-agents/${encodeURIComponent(agent.id)}/schedules`, {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(weeklyScheduleResponse.status, 200, 'Weekly scheduling is backed by the authenticated API.');
      const weeklySchedules = (await weeklyScheduleResponse.json()).schedules;
      const weeklySchedule = weeklySchedules.find(schedule => schedule.objective === weeklyObjective);
      assert.ok(weeklySchedule?.id && weeklySchedule.state === 'scheduled' && weeklySchedule.backgroundAllowed === false,
        'The backend persists a pending weekly schedule without granting unattended execution.');
      assert.deepEqual(weeklySchedule.recurrence, { frequency: 'weekly', weekdays: [3] },
        'The API stores the selected ISO weekday in its canonical recurrence rule.');
      assert.equal(weeklySchedule.disambiguation, 'earlier', 'The backend persists the explicit overlap choice.');
      assert.equal(weeklySchedule.localDateTime.slice(11), requestedStart.slice(11), 'The selected wall-clock minute is retained.');
      assert.ok(weeklySchedule.localDateTime >= requestedStart && new Date(`${weeklySchedule.localDateTime}:00Z`).getUTCDay() === 3,
        'The first occurrence is Wednesday on or after the requested local date boundary.');
      assert.ok(weeklySchedule.dueAt.endsWith('Z'), 'The API also persists the resolved UTC instant.');
      assert.ok(await evaluate(`Array.from(document.querySelectorAll('.personal-agent-schedule-card')).some(card =>
        card.textContent.includes(${JSON.stringify(weeklyObjective)}) && card.textContent.includes('Every Wed') && card.textContent.includes('Next occurrence 1'))`),
      'The UI shows the saved weekly cadence and next occurrence index from API data.');
      await evaluate('document.querySelector("#agent-schedule-title")?.scrollIntoView({block:"start"})');
      await screenshot(join(evidenceDir, 'dots-recurring-schedules-cdp.png'));
      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-event')).some(item =>
        item.querySelector('h3')?.textContent === 'Task scheduled' &&
        item.querySelector('p')?.textContent.includes('Recurring weekly task planned for') &&
        item.querySelector('p')?.textContent.includes(${JSON.stringify(weeklySchedule.timeZone)}))`),
      'the recurring schedule creation appears in the live Activity feed');
      assert.equal(await evaluate('document.querySelector(".activity-event-type") === null'), true,
        'The timeline does not expose internal event type strings.');
      await evaluate('document.querySelector(".activity-center-header")?.scrollIntoView({block:"start"})');
      await screenshot(join(evidenceDir, 'dots-live-activity-cdp.png'));

      const linkedObjective = `CDP live activity linked task ${unique}`;
      const linkedTaskResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ objective: linkedObjective })
      });
      assert.equal(linkedTaskResponse.status, 201, 'A task can be created through the authenticated project API while Activity is open.');
      const linkedTask = await linkedTaskResponse.json();
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-event')).some(item =>
        item.textContent.includes(${JSON.stringify(linkedObjective)}) && Boolean(item.querySelector('.activity-event-link')))`),
      'new task event appears live with its task link');
      await evaluate(`Array.from(document.querySelectorAll('.activity-event')).find(item => item.textContent.includes(${JSON.stringify(linkedObjective)}))?.querySelector('.activity-event-link')?.click()`);
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-content')?.textContent.includes(${JSON.stringify(linkedObjective)})`),
        'activity task link opens its exact persisted task');

      await click('#workspace-tasks');
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-content')?.textContent.includes(${JSON.stringify(taskObjective)})`),
        'Tasks shows the persisted task and detail');
      assert.match(await evaluate('document.querySelector(".tasks-detail-panel")?.textContent ?? ""'), /TASK DETAILS/,
        'Tasks exposes the selected task record.');
      const pauseTaskButton = `.tasks-detail-panel button[aria-label=${JSON.stringify(`Pause task: ${linkedObjective}`)}]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(pauseTaskButton)}))`),
        'queued task exposes an accessible pause action');
      await click(pauseTaskButton);
      const tasksApiUrl = `${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks`;
      const fetchLinkedTask = async () => {
        const response = await fetch(tasksApiUrl, { headers: { authorization: `Bearer ${token}` } });
        assert.equal(response.status, 200);
        return (await response.json()).tasks.find(task => task.id === linkedTask.id);
      };
      await waitFor(async () => (await fetchLinkedTask())?.state === 'paused',
        'pause is persisted as a revisioned task state');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-detail-panel')?.textContent.includes('Paused') &&
        Boolean(document.querySelector('.tasks-detail-panel button[aria-label=${JSON.stringify(`Resume task: ${linkedObjective}`)}]'))`),
      'paused task shows its state and resume action');
      await screenshot(join(evidenceDir, 'dots-task-paused-cdp.png'));
      await evaluate(`document.querySelector('.tasks-filter select').value = 'paused';
        document.querySelector('.tasks-filter select').dispatchEvent(new Event('change', { bubbles: true }));`);
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-list-panel')?.textContent.includes(${JSON.stringify(linkedObjective)})`),
        'paused task is available in the paused filter');
      const resumeTaskButton = `.tasks-detail-panel button[aria-label=${JSON.stringify(`Resume task: ${linkedObjective}`)}]`;
      await click(resumeTaskButton);
      await waitFor(async () => (await fetchLinkedTask())?.state === 'queued',
        'resume returns the task to the executable queue');
      await evaluate(`document.querySelector('.tasks-filter select').value = 'all';
        document.querySelector('.tasks-filter select').dispatchEvent(new Event('change', { bubbles: true }));`);
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-list-panel')?.textContent.includes(${JSON.stringify(linkedObjective)})`),
        'resumed task returns to the all-tasks list');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-detail-panel')?.textContent.includes('Queued') &&
        !document.querySelector('.tasks-detail-panel button[aria-label=${JSON.stringify(`Resume task: ${linkedObjective}`)}]')`),
      'resumed task no longer appears paused');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-scheduled-list [data-schedule-id="${weeklySchedule.id}"]')?.textContent.includes(${JSON.stringify(weeklyObjective)})`),
        'Tasks shows the persisted weekly personal-agent schedule');
      assert.equal(await evaluate(`document.querySelector('.tasks-scheduled-list [data-schedule-id="${weeklySchedule.id}"] button')?.getAttribute('aria-label')`),
        `Manage schedules for ${agent.name}`, 'The schedule management action names its owner.');
      await screenshot(join(evidenceDir, 'dots-scheduled-tasks-cdp.png'));
      await evaluate(`document.querySelector('.tasks-scheduled-list [data-schedule-id="${weeklySchedule.id}"] button')?.click()`);
      await waitSelector('#personal-agents-title');
      await waitFor(async () => await evaluate(`document.querySelector('#agent-profile-title')?.textContent === ${JSON.stringify(agent.name)} &&
        document.querySelector('.personal-agent-schedule-list [data-schedule-id="${weeklySchedule.id}"]')?.textContent.includes(${JSON.stringify(weeklyObjective)})`),
      'the schedule link opens its owning agent and exact schedule');
      await evaluate(`document.querySelector('.personal-agent-schedule-list [data-schedule-id="${weeklySchedule.id}"] button')?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('.personal-agent-schedule-list [data-schedule-id="${weeklySchedule.id}"]')?.textContent.includes('Disabled')`),
        'the exact schedule can be disabled in its Personal Agents profile');
      await click('#workspace-tasks');
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`!document.querySelector('.tasks-scheduled-list [data-schedule-id="${weeklySchedule.id}"]')`),
        'the Tasks schedule summary updates after disable');

      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      assert.match(await evaluate('document.querySelector(".projects-grid")?.textContent ?? ""'), /CDP smoke project/,
        'Projects lists the live project record.');

      await click('#workspace-memory');
      await waitSelector('#memory-workspace-title');
      await type('#memory-workspace-draft', memoryText);
      await click('.memory-create button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.memory-list')?.textContent.includes(${JSON.stringify(memoryText)})`),
        'Memory reflects saved backend data');
      const memoryResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(createdTaskPayload.tasks.find(task => task.objective === taskObjective).projectId)}/memories`, {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(memoryResponse.status, 200, 'Saved memory is queryable from its project API.');
      assert.ok((await memoryResponse.json()).memories.some(memory => memory.content === memoryText), 'Memory creation persisted to SQLite.');

      const summaryBase = `/v1/projects/${encodeURIComponent(smokeProjectId)}`;
      const summaryResponses = await Promise.all([
        fetch(`${apiOrigin}${summaryBase}/tasks`, { headers: { authorization: `Bearer ${token}` } }),
        fetch(`${apiOrigin}${summaryBase}/conversations?view=active`, { headers: { authorization: `Bearer ${token}` } }),
        fetch(`${apiOrigin}${summaryBase}/memories`, { headers: { authorization: `Bearer ${token}` } }),
        fetch(`${apiOrigin}${summaryBase}/knowledge`, { headers: { authorization: `Bearer ${token}` } }),
        fetch(`${apiOrigin}${summaryBase}/personal-agents`, { headers: { authorization: `Bearer ${token}` } })
      ]);
      assert.ok(summaryResponses.every(response => response.status === 200), 'Every project summary count comes from an authenticated API response.');
      const [summaryTasks, summaryConversations, summaryMemories, summaryKnowledge, summaryAgents] = await Promise.all(summaryResponses.map(response => response.json()));
      const expectedProjectCounts = {
        Tasks: summaryTasks.tasks.length,
        'Active conversations': summaryConversations.conversations.length,
        Memories: summaryMemories.memories.length,
        'Knowledge files': summaryKnowledge.index.documentCount,
        'Personal agents': summaryAgents.agents.length
      };
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      await waitFor(async () => await evaluate(`JSON.stringify(Object.fromEntries(Array.from(document.querySelectorAll('.project-summary-grid li')).map(item =>
        [item.querySelector('.project-summary-label')?.textContent?.trim(), Number(item.querySelector('strong')?.textContent)])))`) === JSON.stringify(expectedProjectCounts),
      'Projects reflects live counts from the selected project APIs');
      assert.deepEqual(JSON.parse(await evaluate(`JSON.stringify(Object.fromEntries(Array.from(document.querySelectorAll('.project-summary-grid li')).map(item =>
        [item.querySelector('.project-summary-label')?.textContent?.trim(), Number(item.querySelector('strong')?.textContent)])))`)), expectedProjectCounts,
      'Projects renders task, active-conversation, memory, knowledge-file and agent counts from project APIs.');
      await screenshot(join(evidenceDir, 'dots-projects-summary-cdp.png'));
      await click('.project-summary-grid button[aria-label="Open tasks for the selected project"]');
      await waitSelector('#tasks-workspace-title');
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      await click('.project-summary-grid button[aria-label="Open the selected project conversation"]');
      assert.equal(await evaluate('document.querySelector(".app-shell")?.dataset.primaryView'), 'chat', 'The current project conversation action opens Chat.');
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      await click('.project-summary-grid button[aria-label="Open memory for the selected project"]');
      await waitSelector('#memory-workspace-title');
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      await click('.project-summary-grid button[aria-label="Open indexed knowledge files for the selected project"]');
      assert.equal(await evaluate('document.querySelector(".app-shell")?.dataset.primaryView'), 'developer', 'The project knowledge action opens Developer.');
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      await click('.project-summary-grid button[aria-label="Open personal agents for the selected project"]');
      await waitSelector('#personal-agents-title');

      await click('#workspace-apps');
      await waitSelector('#apps-workspace-title');
      assert.match(await evaluate('document.querySelector(".apps-boundary-note")?.textContent ?? ""'), /scoped to the selected project/i,
        'Connected Apps communicates project access boundaries.');
      assert.equal(await evaluate('Boolean(document.querySelector("#plugin-directory-title") && document.querySelector(".plugin-directory .apps-list"))'), true,
        'Connected Apps renders the actual plugin catalog area.');

      await click('#workspace-inbox');
      await waitSelector('#activity-center-title');
      assert.match(await evaluate('document.querySelector(".activity-inbox-list")?.textContent ?? ""'), new RegExp(agentObjective),
        'Inbox shows the unresolved review task from the backend.');
      const inboxResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/inbox`, {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(inboxResponse.status, 200, 'Inbox is backed by the authenticated project API.');
      assert.ok((await inboxResponse.json()).items.some(item => item.kind === 'task-review' && item.taskId === agentTask.id),
        'The inbox contains the exact task review action shown on Home.');

      await click('.activity-inbox-card .activity-primary-button');
      await waitSelector('#tasks-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-detail-panel')?.textContent.includes(${JSON.stringify(agentObjective)})`),
        'Inbox opens the exact task selected for verification');
      assert.ok(await evaluate(`document.querySelector('.tasks-detail-panel')?.textContent.includes(${JSON.stringify(`Local browser fixture report ${unique}`)}) &&
        Boolean(document.querySelector('[data-review-decision="accept"]')) && Boolean(document.querySelector('[data-review-decision="reject"]'))`),
      'Inbox review opens the report together with explicit approve/decline controls.');
      assert.match(await evaluate('document.querySelector(".tasks-verify-form")?.textContent ?? ""'),
        /report, not proof/i, 'The review form explains that the agent outcome remains an unverified report until the user decides.');
      const reviewNote = `I checked the saved local fixture report ${unique} and confirmed it is present in this project.`;
      await type('#task-verification', reviewNote);
      const switchTaskResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': `review-draft-switch-${unique}` },
        body: JSON.stringify({ objective: `Review draft navigation ${unique}` })
      });
      assert.equal(switchTaskResponse.status, 201);
      const switchTask = await switchTaskResponse.json();
      const switchSelector = `.tasks-list-item[data-task-id="${switchTask.id}"]`;
      await waitSelector(switchSelector);
      await click(switchSelector);
      await waitFor(async () => await evaluate(`document.querySelector('#selected-task-title')?.textContent === ${JSON.stringify(switchTask.objective)}`),
        'the other task opens without the review draft');
      await replace('#task-search', agentObjective);
      const originalTaskSelector = `.tasks-list-item[data-task-id="${agentTask.id}"]`;
      await waitSelector(originalTaskSelector);
      await click(originalTaskSelector);
      await waitFor(async () => await evaluate(`document.querySelector('#task-verification')?.value === ${JSON.stringify(reviewNote)}`),
        'the original task retains its review draft after switching');
      await click('.tasks-review-recovery button');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-review-recovery')?.textContent.includes('Recovery is enabled')`),
        'explicit task review recovery opt-in');
      assert.equal(await evaluate(`(() => { const value = sessionStorage.getItem('echa.task-review-vault.v1');
        return Boolean(value && !value.includes(${JSON.stringify(reviewNote)})); })()`), true, 'Only encrypted review data is stored in the tab.');
      await cdp.send('Page.reload');
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await click('#workspace-tasks');
      await waitSelector('#task-search');
      await replace('#task-search', agentObjective);
      await waitSelector(originalTaskSelector);
      await click(originalTaskSelector);
      await waitFor(async () => await evaluate(`document.querySelector('#task-verification')?.value === ${JSON.stringify(reviewNote)}`),
        'the authenticated reload restores the opted-in review draft');
      await click('.tasks-review-recovery button');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-review-recovery')?.textContent.includes('Recovery is off')`),
        'turning off recovery clears saved review data');
      assert.equal(await evaluate(`sessionStorage.getItem('echa.task-review-vault.v1') === null`), true);
      await click('.tasks-verify-form [data-review-decision="accept"]');
      await waitFor(async () => await evaluate(`document.querySelector('.tasks-detail-panel')?.textContent.includes('Completed')`),
        'an explicit human review decision moves the report-only task to completed');
      const reviewedTaskResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks`, {
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(reviewedTaskResponse.status, 200);
      const reviewedTask = (await reviewedTaskResponse.json()).tasks.find(task => task.id === agentTask.id);
      assert.ok(reviewedTask.evidence.includes(`Local browser fixture report ${unique}`) && reviewedTask.evidence.includes(reviewNote),
        'The accepted task retains both the agent report and reviewer note.');
      await click('#workspace-inbox');
      await waitFor(async () => await evaluate(`document.querySelector('.activity-inbox-list')?.textContent.includes('Completed report')`),
        'Inbox refreshes to show the persisted verified completion report');
      assert.equal(await evaluate(`document.querySelector('.activity-inbox-card [data-task-id="${agentTask.id}"]')?.getAttribute('aria-label')`),
        `Open task: ${agentObjective}`, 'The completed report links back to its exact task.');
      const completedInboxResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/inbox`, {
        headers: { authorization: `Bearer ${token}` }
      });
      const completedInbox = await completedInboxResponse.json();
      assert.ok(completedInbox.items.some(item => item.kind === 'verified-report' && item.taskId === agentTask.id &&
        item.state === 'completed' && item.evidence.startsWith('verified:') &&
        item.evidence.includes(`Local browser fixture report ${unique}`) && item.evidence.includes(reviewNote)),
      'The verified report is persisted by the actual project API and linked to the reviewed task.');
      await click(`.activity-inbox-card [data-task-id="${agentTask.id}"]`);
      await waitSelector('#tasks-workspace-title');
      assert.equal(await evaluate('document.querySelector("#selected-task-title")?.textContent'), agentObjective,
        'Opening a completed report returns to that exact task detail.');

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 390'), 'mobile viewport');
      await click('.mobile-nav button:first-child');
      await click('#workspace-memory');
      await waitSelector('#memory-workspace-title');
      const mobileLayout = JSON.parse(await evaluate(`JSON.stringify({ width: innerWidth, documentWidth: document.documentElement.scrollWidth,
        heading: document.querySelector('#memory-workspace-title')?.getBoundingClientRect().width,
        nav: Boolean(document.querySelector('.mobile-nav')?.getClientRects().length), selected: document.querySelector('#workspace-memory')?.getAttribute('aria-current'),
        buttons: Array.from(document.querySelectorAll('.mobile-nav button')).map(button => { const rect = button.getBoundingClientRect();
          return { label: button.getAttribute('aria-label') || button.textContent?.trim(), left: rect.left, right: rect.right,
            top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height, visible: rect.width > 0 && rect.height > 0,
            current: button.getAttribute('aria-current') }; }) })`));
      assert.equal(mobileLayout.width, 390, 'Mobile screen uses the configured viewport.');
      assert.ok(mobileLayout.documentWidth <= mobileLayout.width, 'Mobile personal workspace has no horizontal page overflow.');
      assert.ok(mobileLayout.nav, 'Mobile navigation remains available.');
      assert.equal(mobileLayout.selected, 'page', 'The current personal screen is exposed to assistive technology.');
      assert.equal(mobileLayout.buttons.length, 6, 'Mobile quick navigation keeps all primary destinations and search available.');
      assert.equal(new Set(mobileLayout.buttons.map(button => button.label)).size, 6, 'Every mobile navigation target has a distinct accessible name.');
      assert.ok(mobileLayout.buttons.every(button => button.visible && button.height >= 48), 'Every mobile navigation target has a visible 48px-or-larger touch area.');
      assert.ok(mobileLayout.buttons.every(button => Math.abs(button.top - mobileLayout.buttons[0].top) < 1), 'All mobile quick destinations share one unclipped row.');
      assert.ok(mobileLayout.buttons.every((button, index) => index === 0 || button.left >= mobileLayout.buttons[index - 1].right - 1), 'Mobile navigation targets do not overlap.');

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 320'), 'compact mobile viewport');
      const compactNav = JSON.parse(await evaluate(`JSON.stringify({ width: innerWidth, documentWidth: document.documentElement.scrollWidth,
        buttons: Array.from(document.querySelectorAll('.mobile-nav button')).map(button => { const rect = button.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height,
            visible: rect.width > 0 && rect.height > 0 }; }) })`));
      assert.ok(compactNav.documentWidth <= compactNav.width, 'Compact mobile navigation does not widen the page.');
      assert.equal(compactNav.buttons.length, 6, 'Compact mobile navigation retains every destination and search.');
      assert.ok(compactNav.buttons.every(button => button.visible && button.width >= 48 && button.height >= 48), 'Compact mobile targets remain visible and touchable.');
      assert.ok(compactNav.buttons.every(button => Math.abs(button.top - compactNav.buttons[0].top) < 1), 'Compact mobile destinations remain on one row.');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await click('.mobile-nav button:has(svg.lucide-activity)');
      await waitSelector('#activity-center-title');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(specialistCard)})?.textContent.includes(${JSON.stringify(specialistObjective)})`),
        'the persisted specialist activity card in the mobile Activity workspace');
      const mobileAgentCard = JSON.parse(await evaluate(`JSON.stringify((() => {
        const card = document.querySelector(${JSON.stringify(specialistCard)});
        const rect = card?.getBoundingClientRect();
        const action = card?.querySelector('button');
        const actionRect = action?.getBoundingClientRect();
        return { width:innerWidth, documentWidth:document.documentElement.scrollWidth,
          cardWidth:rect?.width ?? 0, cardRight:rect?.right ?? 0, actionWidth:actionRect?.width ?? 0,
          actionHeight:actionRect?.height ?? 0, state:card?.textContent?.includes('Queued') ?? false,
          text:card?.textContent ?? '' };
      })())`));
      assert.equal(mobileAgentCard.width, 390);
      assert.ok(mobileAgentCard.documentWidth <= mobileAgentCard.width, 'The Activity workspace has no horizontal overflow on mobile.');
      assert.ok(mobileAgentCard.cardWidth > 0 && mobileAgentCard.cardRight <= mobileAgentCard.width, 'The specialist card fits the phone viewport.');
      assert.ok(mobileAgentCard.actionWidth >= 48 && mobileAgentCard.actionHeight >= 44, 'The mobile task link remains an accessible touch target.');
      assert.equal(mobileAgentCard.state, true, `The mobile card retains its persisted queued state: ${mobileAgentCard.text}`);
      await screenshot(join(evidenceDir, 'dots-personal-workspace-mobile-cdp.png'));
      await screenshot(join(evidenceDir, 'dots-specialist-activity-mobile-cdp.png'));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor(async () => await evaluate('innerWidth === 1280'), 'project-instructions desktop viewport');
      const instructionProjectName = `CDP instructions project ${unique}`;
      const previousInstructionProjectId = await evaluate('document.querySelector("#project-context-select")?.value ?? ""');
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      await type('#new-project-name', instructionProjectName);
      await click('.projects-create button[type="submit"]');
      await waitFor(async () => await evaluate(`(() => {
        const activeProjectId = document.querySelector('#project-context-select')?.value;
        const editor = document.querySelector('.project-instructions');
        return Boolean(activeProjectId && activeProjectId !== ${JSON.stringify(previousInstructionProjectId)} &&
          editor?.dataset.projectId === activeProjectId && document.querySelector('#project-instructions-draft')?.disabled === false &&
          document.querySelector('#projects-current-title')?.textContent?.trim() === ${JSON.stringify(instructionProjectName)});
      })()`), 'the newly selected project instructions editor to load');
      const instructionProjectId = await evaluate('document.querySelector(".project-instructions")?.dataset.projectId ?? ""');
      assert.ok(instructionProjectId, 'The editor identifies the selected project without exposing its instructions to another workspace.');
      assert.notEqual(instructionProjectId, previousInstructionProjectId, 'The selected instructions editor belongs to the newly created project.');
      const initialProjectInstructionsResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(instructionProjectId)}/instructions`, { headers: smokeAuth });
      assert.equal(initialProjectInstructionsResponse.status, 200, 'A newly created project exposes its authenticated instruction record.');
      const initialProjectInstructions = await initialProjectInstructionsResponse.json();
      assert.deepEqual(initialProjectInstructions, { instructions: '', revision: 0, updatedAt: null }, 'New projects start with an empty instruction record.');
      assert.equal(await evaluate('document.querySelector("#project-instructions-draft")?.value'), '', 'The empty project record appears in its labelled editor.');
      assert.equal(await evaluate('document.querySelector("#project-instructions-count")?.textContent ?? ""'), '0 / 8,000 characters',
        'The empty state reports the full 8,000-character limit.');

      const savedProjectInstructions = `Use cited sources for this project ${unique}.`;
      await type('#project-instructions-draft', savedProjectInstructions);
      await waitFor(async () => await evaluate(`document.querySelector('#project-instructions-count')?.textContent === ${JSON.stringify(`${savedProjectInstructions.length} / 8,000 characters`)}`),
        'the accessible project-instructions character count to update');
      assert.equal(await evaluate('document.querySelector("#project-instructions-count")?.textContent ?? ""'), `${savedProjectInstructions.length} / 8,000 characters`,
        'The accessible count tracks the local draft.');
      const instructionsDraftState = JSON.parse(await evaluate(`JSON.stringify({ value:document.querySelector('#project-instructions-draft')?.value ?? null,
        saveDisabled:document.querySelector('.project-instructions-form button[type="submit"]')?.disabled ?? null })`));
      assert.equal(instructionsDraftState.value, savedProjectInstructions, 'The submitted editor value remains exactly equal to the visible draft.');
      assert.equal(instructionsDraftState.saveDisabled, false, 'A changed valid draft enables Save instructions.');
      await click('.project-instructions-form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.project-instructions-saved')?.textContent.includes('saved for this project')`),
        'project instructions saved through the integrated Projects editor');
      const savedInstructionsResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(instructionProjectId)}/instructions`, { headers: smokeAuth });
      assert.equal(savedInstructionsResponse.status, 200, 'The saved instructions can be read from the owning project API.');
      let savedInstructions = await savedInstructionsResponse.json();
      assert.deepEqual(projectInstructionsApiWrites.slice(-1), [{ projectId: instructionProjectId, revision: 0,
        instructionCodePoints: Array.from(savedProjectInstructions).length }],
      `The browser mutation must submit the visible draft against revision 0: ${JSON.stringify(projectInstructionsApiWrites.slice(-1))}`);
      assert.equal(savedInstructions.instructions, savedProjectInstructions, 'The API persisted exactly the text submitted in the editor.');
      assert.equal(savedInstructions.revision, 1, 'A successful first save increments the project instruction revision.');
      assert.equal(await evaluate('document.querySelectorAll(".project-instructions").length'), 1,
        'The selected project renders one project-instructions editor at a time.');
      await evaluate('document.querySelector(".project-instructions")?.scrollIntoView({block:"center",inline:"nearest"})');
      await evaluateAsync('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await screenshot(join(evidenceDir, 'dots-project-instructions-cdp.png'));

      const pendingSaveDraft = `Hold this project instruction save ${unique}.`;
      await replace('#project-instructions-draft', pendingSaveDraft);
      await waitFor(async () => await evaluate(`document.querySelector('#project-instructions-count')?.textContent === ${JSON.stringify(`${Array.from(pendingSaveDraft).length} / 8,000 characters`)}`),
        'the delayed project-instructions draft count');
      await evaluate(`(() => {
        window.__echaOriginalFetch = window.fetch.bind(window);
        window.__echaInstructionSaveHeld = false;
        window.__echaReleaseInstructionSave = null;
        window.fetch = (input, init) => {
          const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
          if (url.includes('/v1/projects/') && url.endsWith('/instructions') && init?.method === 'PUT') {
            window.__echaInstructionSaveHeld = true;
            return new Promise((resolve, reject) => {
              window.__echaReleaseInstructionSave = () => window.__echaOriginalFetch(input, init).then(resolve, reject);
            });
          }
          return window.__echaOriginalFetch(input, init);
        };
      })()`);
      await click('.project-instructions-form button[type="submit"]');
      await waitFor(async () => await evaluate('window.__echaInstructionSaveHeld === true && document.querySelector(".project-instructions-form button[type=submit]")?.textContent.includes("Saving")'),
        'the project-instructions request to remain pending');
      const pendingSaveUi = JSON.parse(await evaluate(`JSON.stringify({
        saveDisabled:document.querySelector('.project-instructions-form button[type=submit]')?.disabled,
        homeDisabled:document.querySelector('#workspace-home')?.disabled,
        disconnectDisabled:document.querySelector('button[aria-label="Disconnect and clear token"]')?.disabled,
        beforeUnload:(() => { const event = new Event('beforeunload', {cancelable:true}); window.dispatchEvent(event); return event.defaultPrevented; })()
      })`));
      assert.equal(pendingSaveUi.saveDisabled, true, 'Saving prevents a duplicate instructions request.');
      assert.equal(pendingSaveUi.homeDisabled, true, 'App navigation is disabled while the server save is pending.');
      assert.equal(pendingSaveUi.disconnectDisabled, true, 'Disconnect is disabled while the server save is pending.');
      assert.equal(pendingSaveUi.beforeUnload, true, 'Reload/close remains guarded while the request is pending.');
      await evaluate('window.__echaConfirmCalls = []; window.confirm = message => { window.__echaConfirmCalls.push(message); return true; };');
      await click('#workspace-home');
      await click('button[aria-label="Disconnect and clear token"]');
      assert.deepEqual(JSON.parse(await evaluate(`JSON.stringify({view:document.querySelector('.app-shell')?.dataset.primaryView,
        confirmCalls:window.__echaConfirmCalls?.length ?? 0})`)), { view: 'projects', confirmCalls: 0 },
      'Pending-save navigation and disconnect remain blocked without falsely offering to discard the submitted save.');
      const beforeReleaseResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(instructionProjectId)}/instructions`, { headers: smokeAuth });
      assert.deepEqual(await beforeReleaseResponse.json(), savedInstructions, 'A held network request has not changed the saved project revision.');
      await evaluate(`(() => { window.__echaReleaseInstructionSave?.(); window.fetch = window.__echaOriginalFetch; })()`);
      await waitFor(async () => await evaluate(`document.querySelector('.project-instructions-saved')?.textContent.includes('saved for this project')`),
        'the held project-instructions save to finish after release');
      const pendingSaveResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(instructionProjectId)}/instructions`, { headers: smokeAuth });
      const pendingSavedInstructions = await pendingSaveResponse.json();
      assert.equal(pendingSavedInstructions.instructions, pendingSaveDraft, 'Releasing the save persists the exact submitted draft.');
      assert.equal(pendingSavedInstructions.revision, 2, 'The pending save advances exactly one revision.');
      await replace('#project-instructions-draft', savedProjectInstructions);
      await waitFor(async () => await evaluate(`document.querySelector('#project-instructions-count')?.textContent === ${JSON.stringify(`${savedProjectInstructions.length} / 8,000 characters`)}`),
        'the editor to restore its original saved guidance');
      await click('.project-instructions-form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.project-instructions-saved')?.textContent.includes('saved for this project')`),
        'the editor to restore the original saved guidance');
      const restoredInstructionsResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(instructionProjectId)}/instructions`, { headers: smokeAuth });
      savedInstructions = await restoredInstructionsResponse.json();
      assert.equal(savedInstructions.instructions, savedProjectInstructions);
      assert.equal(savedInstructions.revision, 3, 'Restoring the original text creates the third exact revision.');

      await cdp.send('Page.reload');
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(instructionProjectId)}`),
        'the newly created project remains the active project after reload');
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector('#project-instructions-draft')?.value === ${JSON.stringify(savedProjectInstructions)}`),
        'saved project instructions reload from durable storage');

      const unsavedNavigationDraft = `Keep this draft while deciding whether to leave ${unique}.`;
      await replace('#project-instructions-draft', unsavedNavigationDraft);
      await waitFor(async () => await evaluate(`(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })()`),
        'unsaved instructions register a beforeunload guard');
      await evaluate('window.__echaConfirmCalls = []; window.confirm = message => { window.__echaConfirmCalls.push(message); return false; };');
      const originalInstructionProjectId = await evaluate('document.querySelector(".project-instructions")?.dataset.projectId ?? ""');
      await click('.project-card:not(.selected) button');
      await waitFor(async () => await evaluate('window.__echaConfirmCalls?.length === 1'), 'project selection asks before discarding a draft');
      assert.equal(await evaluate('document.querySelector(".project-instructions")?.dataset.projectId'), originalInstructionProjectId,
        'Cancel blocks switching to another project.');
      assert.equal(await evaluate('document.querySelector("#project-instructions-draft")?.value'), unsavedNavigationDraft,
        'Cancel keeps the current project draft intact.');

      await evaluate('window.confirm = message => { window.__echaConfirmCalls.push(message); return true; };');
      await click('.project-card:not(.selected) button');
      await waitFor(async () => await evaluate(`document.querySelector(".app-shell")?.dataset.primaryView === "home" &&
        document.querySelector("#project-context-select")?.value !== ${JSON.stringify(originalInstructionProjectId)}`),
      'confirming a project switch changes the active project');
      assert.equal(await evaluate('document.querySelector(".project-instructions") === null'), true,
        'Confirming a project switch discards and unmounts the prior project draft.');
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      // Activate the exact card while the grid may reflow during data loading.
      const returnProjectSelector = `.project-card[data-project-id="${instructionProjectId}"] button`;
      assert.equal(await evaluate(`(() => { const button = document.querySelector(${JSON.stringify(returnProjectSelector)});
        button?.focus(); return document.activeElement === button; })()`), true, 'The exact project card receives keyboard focus.');
      await evaluate(`document.querySelector(${JSON.stringify(returnProjectSelector)}).click()`);
      await waitFor(async () => await evaluate(`document.querySelector("#project-context-select")?.value === ${JSON.stringify(instructionProjectId)}`),
        'the user can return to the project whose instructions were saved').catch(async error => {
          const details = await evaluate(`JSON.stringify({view:document.querySelector('.app-shell')?.dataset.primaryView,
            selected:document.querySelector('#project-context-select')?.value,
            cards:Array.from(document.querySelectorAll('.project-card')).map(el=>({id:el.dataset.projectId,selected:el.classList.contains('selected'),disabled:el.querySelector('button')?.disabled})),
            confirms:window.__echaConfirmCalls?.length, draft:document.querySelector('#project-instructions-draft')?.value?.length})`);
          throw new Error(error.message + ': ' + JSON.stringify({ expected: instructionProjectId, original: originalInstructionProjectId, details }));
        });
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`document.querySelector('#project-instructions-draft')?.value === ${JSON.stringify(savedProjectInstructions)}`),
        'project switching leaves the saved server version intact');
      await replace('#project-instructions-draft', unsavedNavigationDraft);
      await waitFor(async () => await evaluate(`(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })()`),
        'the returned project draft registers beforeunload protection');
      await evaluate('window.confirm = message => { window.__echaConfirmCalls.push(message); return false; };');
      await click('#workspace-home');
      await waitFor(async () => await evaluate('window.__echaConfirmCalls?.length === 3'), 'app navigation asks before discarding a draft');
      assert.equal(await evaluate('document.querySelector(".app-shell")?.dataset.primaryView'), 'projects',
        'Cancel keeps the user on Projects while the draft is unsaved.');
      assert.equal(await evaluate('document.querySelector("#project-instructions-draft")?.value'), unsavedNavigationDraft,
        'Cancel leaves the typed instructions available for editing or saving.');
      await evaluate('window.confirm = message => { window.__echaConfirmCalls.push(message); return true; };');
      await click('#workspace-home');
      await waitFor(async () => await evaluate('document.querySelector(".app-shell")?.dataset.primaryView === "home"'),
        'confirming the discard proceeds with app navigation');
      assert.equal(await evaluate('document.querySelector("#project-instructions-draft") === null'), true,
        'Confirming discard unmounts the project editor and its local draft.');
      await click('#workspace-projects');
      await waitFor(async () => await evaluate(`document.querySelector('#project-instructions-draft')?.value === ${JSON.stringify(savedProjectInstructions)}`),
        'returning after discard loads the last saved project instructions');

      const conflictingDraft = `Keep this local draft after a conflict ${unique}.`;
      await replace('#project-instructions-draft', conflictingDraft);
      const inspectInstructionsLayout = async width => {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: width <= 390 ? 844 : 900,
          deviceScaleFactor: 1, mobile: width <= 390 });
        await waitFor(async () => await evaluate(`innerWidth === ${width}`), `${width}px project-instructions viewport`);
        await evaluateAsync(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        await evaluate('document.querySelector(".project-instructions")?.scrollIntoView({block:"center",inline:"nearest"})');
        return JSON.parse(await evaluate(`JSON.stringify((() => {
          const visible = element => { const rect = element?.getBoundingClientRect(); return Boolean(rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight); };
          const panel = document.querySelector('.main-panel');
          const label = document.querySelector('label[for="project-instructions-draft"]');
          const editor = document.querySelector('#project-instructions-draft');
          const save = document.querySelector('.project-instructions-form button[type="submit"]');
          const saveRect = save?.getBoundingClientRect();
          return { width:innerWidth, documentWidth:document.documentElement.scrollWidth, panelWidth:panel?.clientWidth ?? innerWidth,
            panelScrollWidth:panel?.scrollWidth ?? innerWidth,
            overflow: Array.from(panel?.querySelectorAll('*') ?? []).filter(el => el.getBoundingClientRect().right > innerWidth + 1)
              .slice(0, 8).map(el => ({ tag:el.tagName, className:typeof el.className === 'string' ? el.className : '', right:Math.round(el.getBoundingClientRect().right) })),
            labelVisible:visible(label), editorVisible:visible(editor), saveVisible:visible(save),
            saveWidth:saveRect?.width ?? 0, saveHeight:saveRect?.height ?? 0 };
        })())`));
      };
      for (const width of [320, 390, 768, 1024, 1440]) {
        const layout = await inspectInstructionsLayout(width);
        assert.ok(layout.documentWidth <= layout.width && layout.panelScrollWidth <= layout.panelWidth + 1,
          `The ${width}px Projects view has no horizontal overflow: ${JSON.stringify(layout)}.`);
        assert.equal(layout.labelVisible, true, `The labelled editor is visible at ${width}px.`);
        assert.equal(layout.editorVisible, true, `The instructions field is visible at ${width}px.`);
        assert.equal(layout.saveVisible, true, `The Save instructions action is visible at ${width}px.`);
        if (width <= 390) assert.ok(layout.saveHeight >= 44, `The mobile Save instructions target is at least 44px high at ${width}px.`);
      }
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 390'), '390px keyboard-focus viewport');
      await evaluate('document.querySelector("#project-instructions-draft")?.focus()');
      await press('Tab', 'Tab', 9);
      assert.equal(await evaluate('document.activeElement?.textContent?.trim()'), 'Save instructions',
        'The Save instructions button receives keyboard focus after the labelled editor.');

      const externalInstructions = `A newer instruction written elsewhere ${unique}.`;
      const externalWriteResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(instructionProjectId)}/instructions`, {
        method: 'PUT', headers: smokeAuth, body: JSON.stringify({ instructions: externalInstructions, revision: savedInstructions.revision })
      });
      assert.equal(externalWriteResponse.status, 200, 'The conflict fixture advances the record through the authenticated API.');
      await click('.project-instructions-form button[type="submit"]');
      await waitFor(async () => await evaluate('Boolean(document.querySelector(".project-instructions-conflict"))'),
        'the stale expected revision shows the conflict recovery state');
      assert.match(await evaluate('document.querySelector(".project-instructions-conflict")?.textContent ?? ""'), /Your draft is preserved/,
        'Conflict messaging explains that the local draft remains available.');
      assert.equal(await evaluate('document.querySelector("#project-instructions-draft")?.value'), conflictingDraft,
        'A stale write does not discard the text the user was editing.');
      await evaluate('document.querySelector(".project-instructions-conflict button")?.scrollIntoView({block:"center"})');
      await evaluateAsync('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      assert.equal(await evaluate('document.querySelectorAll(".project-instructions").length'), 1,
        'The selected project renders one project-instructions editor at a time.');
      const conflictAction390 = JSON.parse(await evaluate(`JSON.stringify((() => {
        const action = document.querySelector('.project-instructions-conflict button'); const rect = action?.getBoundingClientRect();
        return { visible:Boolean(rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight),
          width:rect?.width ?? 0, height:rect?.height ?? 0, text:action?.textContent?.trim() ?? '' };
      })())`));
      assert.equal(conflictAction390.text, 'Reload latest', 'The stale-write recovery action is visible on mobile.');
      assert.equal(conflictAction390.visible, true, 'The conflict reload action is within the 390px viewport.');
      assert.ok(conflictAction390.width >= 44 && conflictAction390.height >= 44, 'The mobile conflict reload target meets the 44px touch size.');
      await screenshot(join(evidenceDir, 'dots-project-instructions-mobile-conflict-cdp.png'));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate('innerWidth === 320'), '320px project-instructions viewport');
      await evaluate('document.querySelector(".project-instructions-conflict button")?.scrollIntoView({block:"center"})');
      const conflictAction320 = JSON.parse(await evaluate(`JSON.stringify((() => {
        const action = document.querySelector('.project-instructions-conflict button'); const rect = action?.getBoundingClientRect();
        return { width:innerWidth, documentWidth:document.documentElement.scrollWidth,
          visible:Boolean(rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight),
          actionWidth:rect?.width ?? 0, actionHeight:rect?.height ?? 0 };
      })())`));
      assert.ok(conflictAction320.documentWidth <= conflictAction320.width, 'The 320px conflict view has no horizontal overflow.');
      assert.equal(conflictAction320.visible, true, 'The conflict recovery control stays visible at 320px.');
      assert.ok(conflictAction320.actionWidth >= 44 && conflictAction320.actionHeight >= 44, 'The 320px conflict reload target remains touchable.');
      await click('.project-instructions-recovery-actions button:nth-child(2)');
      await waitFor(async () => await evaluate(`!document.querySelector('.project-instructions-conflict') &&
        document.querySelector('#project-instructions-draft')?.value === ${JSON.stringify(conflictingDraft)} &&
        document.activeElement?.id === 'project-instructions-draft'`), 'the conflicting draft and editor focus are preserved');
      await click('.project-instructions-latest summary');
      assert.equal(await evaluate('document.querySelector(".project-instructions-latest pre")?.textContent'), externalInstructions,
        'The user can review the loaded server revision before saving.');
      await click('.project-instructions-form button[type="submit"]');
      await waitFor(async () => await evaluate('Boolean(document.querySelector(".project-instructions-saved"))'),
        'the preserved draft is explicitly saved against the loaded revision');
      const rebasedResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(instructionProjectId)}/instructions`, { headers: smokeAuth });
      const rebased = await rebasedResponse.json();
      assert.equal(rebased.instructions, conflictingDraft);
      const secondExternalWrite = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(instructionProjectId)}/instructions`, {
        method: 'PUT', headers: smokeAuth, body: JSON.stringify({ instructions: externalInstructions, revision: rebased.revision })
      });
      assert.equal(secondExternalWrite.status, 200);
      await replace('#project-instructions-draft', conflictingDraft + ' Again.');
      await click('.project-instructions-form button[type="submit"]');
      await waitFor(async () => await evaluate('Boolean(document.querySelector(".project-instructions-conflict"))'),
        'a second stale write exposes the discard recovery option');
      await click('.project-instructions-conflict button');
      await waitFor(async () => await evaluate(`document.querySelector('#project-instructions-draft')?.value === ${JSON.stringify(externalInstructions)} &&
        !document.querySelector('.project-instructions-conflict')`), 'the user can reload the latest server instructions');
      assert.equal(await evaluate('document.querySelector(".project-instructions-form button[type=submit]")?.disabled'), true,
        'Reloading the clean server version disables an unnecessary save.');
      const clean320Layout = await inspectInstructionsLayout(320);
      assert.ok(clean320Layout.documentWidth <= 320 && clean320Layout.panelScrollWidth <= clean320Layout.panelWidth + 1,
        'The reloaded 320px Projects view has no horizontal overflow.');

      const isolatedProjectResponse = await fetch(`${apiOrigin}/v1/projects`, {
        method: 'POST', headers: smokeAuth, body: JSON.stringify({ name: `CDP isolated instructions ${unique}` })
      });
      assert.equal(isolatedProjectResponse.status, 201, 'The isolation fixture uses a second real project.');
      const isolatedProject = await isolatedProjectResponse.json();
      const isolatedInstructionsResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(isolatedProject.id)}/instructions`, { headers: smokeAuth });
      assert.equal(isolatedInstructionsResponse.status, 200, 'The second project has its own authenticated instructions record.');
      assert.deepEqual(await isolatedInstructionsResponse.json(), { instructions: '', revision: 0, updatedAt: null },
        'The first project instructions are not visible in a different project.');

      const browserRuntimeResponse = await fetch(`${apiOrigin}/v1/system/browser/status`, { headers: smokeAuth });
      assert.equal(browserRuntimeResponse.status, 200, 'Connected Apps uses an authenticated local-browser status endpoint.');
      const browserRuntime = await browserRuntimeResponse.json();
      assert.deepEqual(browserRuntime, { available: true, accessScope: 'one-task-at-a-time',
        networkScope: 'loopback-only', sessionLifetime: 'task' }, 'The browser status reports its actual startup availability and narrow task boundary.');
      await click('.mobile-nav button:first-child');
      await click('#workspace-apps');
      await waitSelector('#apps-workspace-title');
      await waitFor(async () => await evaluate(`document.querySelector('.browser-connection-card')?.textContent.includes('fresh isolated session')`),
        'Connected Apps shows the live local browser connection with its isolated-session scope');
      assert.equal(await evaluate(`document.querySelector('.apps-section[aria-labelledby="local-browser-title"] .app-status')?.textContent.trim()`),
        'Available', 'Connected Apps renders the browser availability returned by the backend.');
      for (const id of ['local-browser-title', 'github-connector-title', 'calendar-connector-title', 'plugin-directory-title']) {
        assert.equal(await evaluate(`Boolean(document.querySelector('nav[aria-label="Connected app sections"] a[href="#${id}"]') && document.getElementById('${id}') && document.querySelector('[aria-labelledby="${id}"]'))`), true,
          `Connected Apps navigation and accessible section labels resolve for ${id}.`);
      }
      await click('nav[aria-label="Connected app sections"] a[href="#plugin-directory-title"]');
      assert.equal(await evaluate('document.activeElement?.id'), 'plugin-directory-title', 'Section navigation moves keyboard focus to the heading.');
      assert.equal(await evaluate('Boolean(document.querySelector(".plugin-directory select[id$=status]"))'), true, 'Plugin access status filter is available.');
      const browserConnectionCopy = await evaluate(`document.querySelector('.browser-connection-card')?.textContent ?? ''`);
      assert.match(browserConnectionCopy, /Granted for one task only/u);
      assert.match(browserConnectionCopy, /Local loopback pages/u);
      assert.match(browserConnectionCopy, /Closes when the task ends/u);
      assert.match(browserConnectionCopy, /separate one-time review/u);
      // Section navigation can leave the panel scrolled to the plugin directory.
      // Bring the action into view before measuring the mobile touch target.
      await evaluate('document.querySelector(".browser-connection-card button")?.scrollIntoView({block:"center",inline:"nearest"})');
      await waitFor(async () => await evaluate(`(() => { const rect = document.querySelector('.browser-connection-card button')?.getBoundingClientRect(); return Boolean(rect && rect.bottom > 0 && rect.top < innerHeight); })()`), 'mobile browser task action scrolls into view');
      const connectedAppsMobile = JSON.parse(await evaluate(`JSON.stringify((() => {
        const card = document.querySelector('.browser-connection-card'); const button = card?.querySelector('button');
        const rect = button?.getBoundingClientRect();
        return { width:innerWidth, documentWidth:document.documentElement.scrollWidth,
          buttonName:button?.textContent?.trim() ?? '', buttonHeight:rect?.height ?? 0,
          visible:Boolean(rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight) };
      })())`));
      assert.ok(connectedAppsMobile.documentWidth <= 320, 'Connected Apps has no horizontal overflow at 320px.');
      assert.equal(connectedAppsMobile.buttonName, 'Open Tasks');
      assert.equal(connectedAppsMobile.visible, true, 'The local browser task action is visible in the 320px viewport.');
      assert.ok(connectedAppsMobile.buttonHeight >= 44, 'The browser task action meets the 44px mobile touch target.');
      await click('.browser-connection-card button');
      await waitSelector('#tasks-workspace-title');
      await click('.mobile-nav button:first-child');
      await click('#workspace-projects');
      await waitSelector('#projects-workspace-title');
      console.log('Connected Apps browser card is backed by the authenticated runtime status: installed Edge is available, page access is task-scoped, loopback-only, session-bounded, and the 320px Open Tasks action reaches the real task workspace.');

      const developerObjective = `CDP Developer workspace task ${unique}`;
      const developerTaskResponse = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks`, {
        method: 'POST', headers: { ...smokeAuth, 'idempotency-key': `developer-workspace-${unique}` },
        body: JSON.stringify({ objective: developerObjective })
      });
      assert.equal(developerTaskResponse.status, 201, 'Developer smoke creates one real, queued project task through the authenticated API.');
      const developerTask = await developerTaskResponse.json();
      assert.equal(developerTask.projectId, smokeProjectId, 'The real Developer task is created in the exact project used by this smoke flow.');
      await click('.mobile-nav button:first-child');
      await click('#workspace-developer');
      await waitFor(async () => await evaluate(`document.querySelector('.app-shell')?.dataset.primaryView === 'developer' &&
        Boolean(document.querySelector('.developer-workspace'))`), 'the separate Developer workspace on mobile');
      await evaluate(`(() => { const select = document.querySelector('#project-context-select');
        if (!select) return false; select.value = ${JSON.stringify(smokeProjectId)};
        select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(smokeProjectId)}`),
        'the exact project that owns the Developer task');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.developer-task-button[data-task-id=${JSON.stringify(developerTask.id)}]'))`),
        'the exact project task in the Developer task list');
      await click(`.developer-task-button[data-task-id=${JSON.stringify(developerTask.id)}]`);
      await waitFor(async () => await evaluate(`document.querySelector('.developer-task-detail')?.textContent.includes(${JSON.stringify(developerObjective)})`),
        'the selected task plan and review context in Developer');
      assert.equal(await evaluate(`document.querySelector('.developer-engineering-readiness')?.textContent.includes('Codex engineering execution')`), true,
        'Developer shows the live fail-closed engineering execution status.');
      const codexEngineResponse = await fetch(`${apiOrigin}/v1/system/codex-engine/status`, { headers: smokeAuth });
      assert.equal(codexEngineResponse.status, 200, 'Codex readiness is read from the authenticated local status route.');
      const codexEngineStatus = await codexEngineResponse.json();
      const renderedReadiness = await evaluate(`document.querySelector('.developer-engineering-readiness')?.textContent ?? ''`);
      if (codexEngineStatus.available) assert.match(renderedReadiness, /configured/u, 'The UI reports only a configured runner when the API proves it.');
      else assert.match(renderedReadiness, /unavailable|unverified|could not be verified/u,
        'Unavailable engineering remains unavailable in the workspace.');
      const connectionPanel = await evaluate(`document.querySelector('.developer-connection-probe')?.textContent ?? ''`);
      assert.match(connectionPanel, /No task or model inference is started/u,
        'The independent App Server connection probe never claims inference or task execution.');
      assert.ok(await evaluate(`document.querySelector('#developer-codex-title')?.textContent === 'Codex App Server'`));
      assert.match(await evaluate(`document.querySelector('.developer-terminal-controls')?.textContent ?? ''`), /Git status|Start inspection/u,
        'The engineering terminal panel exposes the existing bounded project controls.');
      assert.match(await evaluate(`document.querySelector('.developer-patch-controls')?.textContent ?? ''`), /No proposed changes are waiting/u,
        'The patch panel truthfully reports its empty state.');
      const developerTaskStatus = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks/${encodeURIComponent(developerTask.id)}`, { headers: smokeAuth });
      assert.equal(developerTaskStatus.status, 200);
      assert.equal((await developerTaskStatus.json()).state, 'queued', 'Opening Developer and checking readiness never starts the queued task.');
      const developerMobile = JSON.parse(await evaluate(`JSON.stringify((() => {
        const task = document.querySelector('.developer-task-button[data-task-id=${JSON.stringify(developerTask.id)}]');
        const box = task?.getBoundingClientRect();
        return { width: innerWidth, documentWidth: document.documentElement.scrollWidth, height: box?.height ?? 0,
          left: box?.left ?? 0, right: box?.right ?? 0, visible: Boolean(box && box.width > 0 && box.height > 0) };
      })())`));
      assert.equal(developerMobile.width, 320, 'The Developer layout is exercised at a narrow mobile width.');
      assert.ok(developerMobile.documentWidth <= 320, `Developer overflows at 320px (${developerMobile.documentWidth}px).`);
      assert.ok(developerMobile.visible && developerMobile.height >= 44 && developerMobile.left >= 0 && developerMobile.right <= 321,
        'Task selection is visible and touch-sized at 320px.');
      await screenshot(join(evidenceDir, 'dots-developer-workspace-mobile-cdp.png'));
      console.log('Developer workspace direct-CDP passed with an authenticated project task, API-backed Codex fail-closed status, separate no-task connection probe, existing bounded terminal and patch controls, no implicit task execution, and a 320px mobile layout. No model inference ran.');

      await evaluate(`Array.from(document.querySelectorAll('.developer-terminal-controls button'))
        .find(button => button.textContent.trim() === 'Node version')?.click()`);
      await waitFor(async () => await evaluate(`document.querySelector('.developer-terminal-controls pre')?.textContent.includes('node-version · succeeded')`),
        'actual bounded Node version output in the Developer workspace');
      const terminalOutputBeforeSwitch = await evaluate(`document.querySelector('.developer-terminal-controls pre')?.textContent ?? ''`);
      assert.match(terminalOutputBeforeSwitch, /node-version · succeeded/u,
        'Developer displays the real bounded command result for its owning project.');
      const originalProjectHeading = await evaluate(`document.querySelector('.developer-project strong')?.textContent ?? ''`);
      assert.ok(originalProjectHeading, 'Developer identifies the original project before switching.');
      await evaluate(`Array.from(document.querySelectorAll('.developer-terminal-controls button'))
        .find(button => button.textContent.trim() === 'Approve Git log')?.click()`);
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.developer-terminal-controls button'))
        .find(button => button.textContent.trim() === 'Run approved Git log')?.disabled === false`),
        'the one-use Git log approval in its owning project');

      await evaluate(`(() => {
        const originalFetch = window.fetch;
        window.__echaTerminalOriginalFetch = originalFetch;
        window.__echaTerminalResponseHeld = false;
        window.__echaHoldTerminalResponse = true;
        window.__echaReleaseTerminalResponse = null;
        window.fetch = async function(...args) {
          const response = await Reflect.apply(originalFetch, this, args);
          const input = args[0];
          const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
          if (window.__echaHoldTerminalResponse && url.includes('/terminal/run')) {
            window.__echaHoldTerminalResponse = false;
            window.__echaTerminalResponseHeld = true;
            await new Promise(resolve => { window.__echaReleaseTerminalResponse = resolve; });
            window.fetch = originalFetch;
          }
          return response;
        };
        return true;
      })()`);
      await evaluate(`Array.from(document.querySelectorAll('.developer-terminal-controls button'))
        .find(button => button.textContent.trim() === 'Node version')?.click()`);
      await waitFor(async () => await evaluate(`window.__echaTerminalResponseHeld === true`),
        'the real terminal response held before project navigation');
      assert.match(await evaluate(`document.querySelector('.developer-terminal-controls pre')?.textContent ?? ''`),
        /Running node-version/u, 'the terminal action is still pending while its real response is held.');

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor(async () => await evaluate('innerWidth === 1280'), 'desktop project scope selector');
      const secondProjectName = `Developer privacy scope ${unique}`;
      await click('.project-context-manage');
      await waitSelector('#projects-workspace-title');
      await type('#new-project-name', secondProjectName);
      await click('.projects-create button[type="submit"]');
      await waitFor(async () => await evaluate(`Boolean(Array.from(document.querySelectorAll('.project-card'))
        .find(card => card.querySelector('h2')?.textContent === ${JSON.stringify(secondProjectName)}))`),
        'the second project created through the Projects workspace');
      const secondProjectId = await evaluate(`Array.from(document.querySelectorAll('.project-card'))
        .find(card => card.querySelector('h2')?.textContent === ${JSON.stringify(secondProjectName)})?.dataset.projectId ?? ''`);
      assert.ok(secondProjectId && secondProjectId !== smokeProjectId, 'The second project has an independent project ID.');
      await click('#workspace-developer');
      await waitFor(async () => await evaluate(`document.querySelector('.app-shell')?.dataset.primaryView === 'developer' &&
        Boolean(document.querySelector('.developer-workspace'))`), 'Developer after creating and selecting the second project');
      await evaluate(`(() => { const select = document.querySelector('#project-context-select');
        if (!select) return false; select.value = ${JSON.stringify(secondProjectId)};
        select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(secondProjectId)}`),
        'the second project selection');
      await waitFor(async () => await evaluate(`document.querySelector('.developer-workspace')?.textContent.includes(${JSON.stringify(secondProjectName)})`),
        'the second project Developer workspace');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.developer-terminal-controls'))`),
        'the second project terminal controls after scoped state reset');
      assert.equal(await evaluate(`document.querySelector('.developer-terminal-controls pre')?.textContent ?? ''`), '',
        'the previous project’s terminal output is removed immediately on project switch.');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.developer-terminal-controls button'))
        .find(button => button.textContent.trim() === 'Run approved Git log')?.disabled`), true,
        'the prior project’s one-use terminal approval cannot be used in another project.');
      assert.equal(await evaluate(`Boolean(document.querySelector('.developer-task-button[data-task-id=${JSON.stringify(developerTask.id)}]'))`), false,
        'the previous project’s task is absent from the newly selected project.');
      const originalProjectTask = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProjectId)}/tasks/${encodeURIComponent(developerTask.id)}`, { headers: smokeAuth });
      assert.equal(originalProjectTask.status, 200, 'Switching projects hides old data without mutating its source task.');
      await evaluate(`(() => { const select = document.querySelector('#project-context-select');
        if (!select) return false; select.value = ${JSON.stringify(smokeProjectId)};
        select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#project-context-select')?.value === ${JSON.stringify(smokeProjectId)} &&
        document.querySelector('.developer-project strong')?.textContent === ${JSON.stringify(originalProjectHeading)} &&
        Boolean(document.querySelector('.developer-terminal-controls'))`), 'returning to project A after the A-to-B switch');
      const outputBeforeRelease = await evaluate(`document.querySelector('.developer-terminal-controls pre')?.textContent ?? ''`);
      assert.equal(outputBeforeRelease, '',
        `project A output remains cleared before releasing its old response (received ${JSON.stringify(outputBeforeRelease)}).`);
      await evaluate(`window.__echaReleaseTerminalResponse?.();
        delete window.__echaReleaseTerminalResponse;
        delete window.__echaTerminalResponseHeld;
        delete window.__echaHoldTerminalResponse;
        delete window.__echaTerminalOriginalFetch;`);
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(await evaluate(`document.querySelector('.developer-terminal-controls pre')?.textContent ?? ''`), '',
        'a late response from project A cannot repopulate state after returning from B to A.');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.developer-terminal-controls button'))
        .find(button => button.textContent.trim() === 'Run approved Git log')?.disabled`), true,
        'the old one-use approval remains cleared after returning to project A.');
      console.log('Developer project-switch privacy passed: real terminal output and approvals remain project-scoped, and a delayed A response cannot repopulate cleared state after an A-to-B-to-A switch.');

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor(async () => await evaluate('innerWidth === 1280'), 'disconnect confirmation viewport');
      await click('#workspace-projects');
      await waitSelector('#project-instructions-draft');
      const unsavedDisconnectDraft = `Keep this text until disconnect is confirmed ${unique}.`;
      await replace('#project-instructions-draft', unsavedDisconnectDraft);
      await waitFor(async () => await evaluate(`(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })()`),
        'disconnect draft registers beforeunload protection');
      await evaluate('window.__echaConfirmCalls = []; window.confirm = message => { window.__echaConfirmCalls.push(message); return false; };');
      await click('button[aria-label="Disconnect and clear token"]');
      await waitFor(async () => await evaluate('window.__echaConfirmCalls?.length === 1'), 'disconnect asks before discarding the draft');
      assert.equal(await evaluate('Boolean(document.querySelector(".app-shell"))'), true, 'Cancel keeps the authenticated workspace connected.');
      assert.equal(await evaluate('document.querySelector("#project-instructions-draft")?.value'), unsavedDisconnectDraft,
        'Cancel also keeps the unsaved text when disconnecting.');
      await evaluate('window.confirm = message => { window.__echaConfirmCalls.push(message); return true; };');
      await click('button[aria-label="Disconnect and clear token"]');
      await waitSelector('#api-token');
      assert.equal(await evaluate('document.querySelector("#project-instructions-draft") === null'), true,
        'Confirming disconnect clears the local project editor draft.');
      console.log('Personal workspace direct-CDP flow passed against the production UI/API: Dots-inspired Home and live Activity, persisted specialist task/progress cards, an SSE assignment event and exact task navigation, selected-project counts matched to authenticated task/conversation/memory/knowledge/agent APIs, revisioned project instructions with reload persistence and stale-write recovery, separate-project instruction isolation, accessible project-view routes, queued task pause/filter/resume with persisted state, scheduled work routed to its owning Personal Agent and disabled from that profile, reload with re-authentication, 390px Activity layout, one-time and weekly schedules, real event summaries, Tasks, Projects, Memory, Connected Apps, Inbox, and 320px/390px mobile navigation. The queued assignment was a local API fixture; no specialist execution or model inference was started. Evidence: dots-home-activity-first-cdp.png, dots-live-activity-cdp.png, dots-task-paused-cdp.png, dots-scheduled-tasks-cdp.png, dots-projects-summary-cdp.png, dots-project-instructions-cdp.png, and dots-personal-workspace-mobile-cdp.png.');
      return;
    }
    if (windowsUiaOnly) {
      assert.equal(process.platform, 'win32', 'The live Windows UI Automation smoke must run on Windows.');
      const smokeAuth = { authorization: `Bearer ${token}` };
      const statusResponse = await fetch(`${apiOrigin}/v1/system/windows-uia/status`, { headers: smokeAuth });
      assert.equal(statusResponse.status, 200, 'Authenticated native UI Automation status is available.');
      assert.deepEqual(await statusResponse.json(), { available: true, actionApprovalRequired: true, interactiveSessionRequired: true },
        'The production backend reports the built Windows worker as available.');
      const panel = 'section[aria-label="Native Windows computer tools"] .windows-uia-panel';
      await waitSelector(panel);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${panel} .status-badge`)})?.textContent === 'Ready'`),
        'Windows UI Automation ready state');
      const findButton = `${panel} button.primary-button`;
      assert.equal(await accessibleName(findButton), 'Find visible windows', 'Window enumeration has an accessible action name.');
      await click(findButton);
      const targetButtons = `${panel} .windows-uia-targets button`;
      await waitFor(async () => await evaluate(`(() => {
        const find = document.querySelector(${JSON.stringify(findButton)});
        const alert = document.querySelector(${JSON.stringify(`${panel} [role="alert"]`)});
        const count = document.querySelectorAll(${JSON.stringify(targetButtons)}).length;
        return find?.textContent === 'Find visible windows' && (count > 0 || Boolean(alert));
      })()`),
      'live window enumeration from the app UI', 12_000);
      const windowCount = Number(await evaluate(`document.querySelectorAll(${JSON.stringify(targetButtons)}).length`));
      assert.ok(windowCount > 0, 'The panel lists eligible visible windows without exposing native process IDs.');
      const preferredIndex = Number(await evaluate(`(() => { const buttons = Array.from(document.querySelectorAll(${JSON.stringify(targetButtons)}));
        const notepad = buttons.findIndex(button => /notepad/i.test(button.querySelector('span')?.textContent ?? ''));
        if (notepad >= 0) return notepad;
        const explorer = buttons.findIndex(button => /explorer/i.test(button.querySelector('span')?.textContent ?? '')); return explorer >= 0 ? explorer : 0; })()`));
      const treeSelector = `${panel} .windows-uia-tree ol[aria-label="Accessibility control tree"]`;
      const alerts = [];
      for (let offset = 0; offset < Math.min(windowCount, 3); offset++) {
        const candidate = (preferredIndex + offset) % windowCount;
        const target = `${panel} .windows-uia-targets button:nth-child(${candidate + 1})`;
        assert.ok((await accessibleName(target)).trim().length > 0, 'Every window selection has an accessible name.');
        await click(target);
        await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(treeSelector)}) || document.querySelector(${JSON.stringify(`${panel} [role="alert"]`)}))`),
          'native window inspection response', 10_000);
        const result = JSON.parse(await evaluate(`JSON.stringify({ count:document.querySelectorAll(${JSON.stringify(`${panel} .windows-uia-tree li`)}).length,
          hasDocument:Array.from(document.querySelectorAll(${JSON.stringify(`${panel} .windows-uia-tree li`)})).some(item => item.querySelector('span')?.textContent === 'Document'),
          busy:Boolean(document.querySelector(${JSON.stringify(`${panel} button.text-button.danger`)})), error:document.querySelector(${JSON.stringify(`${panel} [role="alert"]`)})?.textContent ?? '' })`));
        if (result.count > 0 && result.hasDocument) break;
        if (result.error) alerts.push(result.error);
      }
      const inspectedTree = JSON.parse(await evaluate(`JSON.stringify({ count:document.querySelectorAll(${JSON.stringify(`${panel} .windows-uia-tree li`)}).length,
        summary:document.querySelector(${JSON.stringify(`${panel} .windows-uia-tree [role="status"]`)})?.textContent ?? '',
        text:document.querySelector(${JSON.stringify(`${panel} .windows-uia-tree`)})?.textContent ?? '' })`));
      assert.ok(inspectedTree.count > 0, `The integrated panel renders a live accessibility tree; safe request errors: ${alerts.join('; ') || 'none'}.`);
      assert.match(inspectedTree.summary, /Visited \d+ controls/);
      assert.doesNotMatch(inspectedTree.text, /processId|creation_time|capability/i, 'Native identity and IPC grants stay out of the rendered tree.');
      const documentIndex = Number(await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(`${panel} .windows-uia-tree li`)})).findIndex(item => item.querySelector('span')?.textContent === 'Document')`));
      assert.ok(documentIndex >= 0, 'The selected Notepad window exposes its Document control.');
      await type(`${panel} .windows-uia-tree textarea`, 'ECHA_UIA_REVIEW_ONLY');
      const setValueReview = `${panel} .windows-uia-tree li:nth-child(${documentIndex + 1}) button`;
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(setValueReview)})?.disabled === false`), 'Document action review control');
      await click(setValueReview);
      const reviewCard = `${panel} [aria-label="Review Windows action"]`;
      await waitSelector(reviewCard);
      const reviewText = await evaluate(`document.querySelector(${JSON.stringify(reviewCard)})?.textContent ?? ''`);
      assert.match(reviewText, /Text editor/);
      assert.match(reviewText, /ECHA_UIA_REVIEW_ONLY/);
      const approveButton = `${reviewCard} button.primary-button`;
      assert.equal(await accessibleName(approveButton), 'Approve this action once');
      await click(approveButton);
      const approvalCard = `${panel} [aria-label="One-use Windows action approval"]`;
      await waitSelector(approvalCard);
      const revokeButton = `${approvalCard} button.text-button`;
      assert.equal(await accessibleName(revokeButton), 'Revoke approval');
      await click(revokeButton);
      await waitFor(async () => (await evaluate(`document.querySelector(${JSON.stringify(`${panel} [role="status"]`)})?.textContent ?? ''`)).includes('server confirmed that this one-use approval was revoked'),
        'server-side UIA action approval revocation');
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log(`Windows UI Automation CDP flow passed: authenticated local readiness, live inspection of ${inspectedTree.count} controls, exact action review and confirmed server-side revocation. No native app action, file write, or model call was made.`);
      return;
    }
    if (codexEngineOnly) {
      const smokeAuth = { authorization: `Bearer ${token}` };
      const backendStatusResponse = await fetch(`${apiOrigin}/v1/system/codex-engine/status`, { headers: smokeAuth });
      assert.equal(backendStatusResponse.status, 200, 'The authenticated Codex Engineering status endpoint is available.');
      const backendStatus = await backendStatusResponse.json();
      assert.deepEqual(backendStatus, { available: false, reason: 'CODEX_MCP_ISOLATION_UNVERIFIED' },
        'The isolated smoke backend must fail closed when no managed Codex profile is configured.');

      await waitSelector('#conversation-mode');
      await click('#conversation-mode');
      await evaluate(`document.querySelector('#conversation-mode')?.focus()`);
      await press('ArrowDown', 'ArrowDown', 40);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('#conversation-mode')?.value === 'engineering'`), 'Engineering mode selection');
      await waitSelector('#engineering-engine');
      await waitFor(async () => codexEngineApiRequests.some(request => request.path === '/v1/system/codex-engine/status' && request.method === 'GET'),
        'UI Codex Engineering status query');

      const initialEngineState = JSON.parse(await evaluate(`JSON.stringify((() => {
        const select = document.querySelector('#engineering-engine');
        const helpId = select?.getAttribute('aria-describedby');
        const help = helpId ? document.getElementById(helpId) : null;
        return { label: document.querySelector('label[for="engineering-engine"]')?.textContent?.trim(),
          helpId, helpText: help?.textContent?.trim(), selected: select?.value,
          codexDisabled: select?.querySelector('option[value="codex-app-server"]')?.disabled,
          privacy: document.querySelector('[aria-label="Privacy mode"] button.active')?.textContent?.trim() };
      })())`));
      assert.equal(initialEngineState.label, 'Engineering engine', 'The engine selector has an accessible label.');
      assert.equal(initialEngineState.helpId, 'engineering-engine-help', 'The engine selector points to its accessible help text.');
      assert.match(initialEngineState.helpText, /disabled in local-only mode/);
      assert.equal(initialEngineState.selected, 'native', 'Local-only privacy keeps the ECHA native engine selected.');
      assert.equal(initialEngineState.codexDisabled, true, 'Codex is disabled in local-only mode.');

      await click('section[aria-labelledby="privacy-heading"] .segmented button:nth-child(2)');
      await waitSelector('.cloud-processing-disclosure');
      await click('.cloud-processing-disclosure button:last-child');
      await waitFor(async () => await evaluate(`document.querySelector('[aria-label="Privacy mode"] button.active')?.textContent?.trim() === 'Cloud assisted'`), 'cloud-assisted privacy selection');
      await waitFor(async () => await evaluate(`document.querySelector('#engineering-engine-help')?.textContent.includes('CODEX_MCP_ISOLATION_UNVERIFIED')`),
        'unavailable isolated-profile explanation');
      const cloudEngineState = JSON.parse(await evaluate(`JSON.stringify((() => {
        const select = document.querySelector('#engineering-engine');
        return { selected: select?.value, codexDisabled: select?.querySelector('option[value="codex-app-server"]')?.disabled,
          helpText: document.querySelector('#engineering-engine-help')?.textContent?.trim() };
      })())`));
      assert.equal(cloudEngineState.selected, 'native', 'An unavailable Codex profile resets a stale engine choice to native.');
      assert.equal(cloudEngineState.codexDisabled, true, 'Codex remains disabled in cloud-assisted mode when the backend gate is false.');
      assert.match(cloudEngineState.helpText, /ECHA-managed isolated Codex profile is required/);
      assert.match(cloudEngineState.helpText, /saved instructions for this project, if present/,
        'The cloud disclosure names saved project instructions before any Codex task can start.');
      assert.match(cloudEngineState.helpText, /personal-agent tasks, the agent profile name, goal, personality, and instructions/,
        'The cloud disclosure names user-controlled personal-agent context sent with Codex tasks.');

      await click('section[aria-labelledby="privacy-heading"] .segmented button:first-child');
      await waitFor(async () => await evaluate(`document.querySelector('[aria-label="Privacy mode"] button.active')?.textContent?.trim() === 'Local only'`), 'local-only privacy restored');
      const localEngineState = JSON.parse(await evaluate(`JSON.stringify((() => {
        const select = document.querySelector('#engineering-engine');
        return { selected: select?.value, codexDisabled: select?.querySelector('option[value="codex-app-server"]')?.disabled,
          helpText: document.querySelector('#engineering-engine-help')?.textContent?.trim() };
      })())`));
      assert.equal(localEngineState.selected, 'native');
      assert.equal(localEngineState.codexDisabled, true, 'Returning to local-only keeps Codex excluded.');
      assert.match(localEngineState.helpText, /disabled in local-only mode/);
      assert.equal(codexEngineApiRequests.some(request => request.path === '/v1/chat' || request.path === '/v1/chat/stream' || request.path.endsWith('/tasks/run-next')), false,
        'The smoke starts no chat inference or task execution.');
      console.log('Codex Engineering availability CDP flow passed: the authenticated backend reports no isolated profile, accessible UI help explains the gate, native remains selected, and Codex stays disabled in cloud-assisted and local-only modes. No task or inference request was made.');
      return;
    }
    if (chatCapabilityOnly) {
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.provider-indicator.available'))`), 'model capability probe completion');
      const probe = await fetch(`${apiOrigin}/v1/models`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(probe.status, 200);
      const probeBody = await probe.json();
      assert.deepEqual(probeBody.providers[0]?.models, [
        { id: 'echa-non-chat-test-model', providerId: 'ollama', kind: 'local', capabilities: [] }
      ], 'The provider explicitly reports an empty chat capability list.');
      const modelState = JSON.parse(await evaluate(`JSON.stringify({
        disabled: document.querySelector('#model-select')?.disabled,
        value: document.querySelector('#model-select')?.value,
        options: Array.from(document.querySelectorAll('#model-select option'), option => option.textContent?.trim()),
        effortControl: Boolean(document.querySelector('#reasoning-effort')),
        composerPlaceholder: document.querySelector('#message-draft')?.getAttribute('placeholder'),
        composerDisabled: document.querySelector('#message-draft')?.disabled
      })`));
      assert.equal(modelState.disabled, true, 'A provider model with explicitly empty capabilities is not selectable.');
      assert.equal(modelState.value, '', 'No unsupported model is selected for chat.');
      assert.deepEqual(modelState.options, ['No available models']);
      assert.equal(modelState.effortControl, false);
      assert.equal(modelState.composerPlaceholder, 'No model available in this privacy mode');
      assert.equal(modelState.composerDisabled, true, 'Chat is unavailable when no model explicitly or implicitly supports it.');
      console.log('Chat capability CDP flow passed: an explicit empty capability list yields no selectable or selected chat model, and the composer stays unavailable.');
      return;
    }
    await click('.chats-heading button');
    await waitSelector('#conversation-title');
    await type('#conversation-title', 'CDP conversation');
    await click('form:has(#conversation-title) button[type="submit"]');
    await waitFor(async () => (await evaluate('document.querySelector(".topbar h1")?.textContent')) === 'CDP conversation', 'conversation creation');
    const smokeAuth = { authorization: `Bearer ${token}` };
    const smokeProjectsResponse = await fetch(`${apiOrigin}/v1/projects`, { headers: smokeAuth });
    assert.equal(smokeProjectsResponse.status, 200, 'Isolated project list is available for the branch-history fixture.');
    const smokeProjects = (await smokeProjectsResponse.json()).projects;
    const smokeProject = smokeProjects.find(project => project.name === 'CDP smoke project');
    assert.ok(smokeProject, 'The isolated CDP project exists.');
    const smokeConversationsResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations`, { headers: smokeAuth });
    assert.equal(smokeConversationsResponse.status, 200, 'Isolated conversation list is available for the branch-history fixture.');
    const smokeConversation = (await smokeConversationsResponse.json()).conversations.find(conversation => conversation.title === 'CDP conversation');
    assert.ok(smokeConversation, 'The source conversation exists.');
    if (voiceDuringTaskOnly) {
      assert.ok(localInferenceGate, 'This direct-CDP check routes Engineering through the real local Ollama service.');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('#conversation-mode'))`), 'conversation mode selector');
      await click('#conversation-mode');
      await evaluate(`document.querySelector('#conversation-mode')?.focus()`);
      await press('ArrowDown', 'ArrowDown', 40);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('#conversation-mode')?.value === 'engineering'`), 'Engineering mode selected');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('#model-select option')).some(option => {
        try { return JSON.parse(option.value)[1] === 'qwen2.5:1.5b'; } catch { return false; }
      })`), 'installed local Engineering model available', 30_000);
      await evaluate(`(() => {
        const select = document.querySelector('#model-select');
        const option = Array.from(select.options).find(item => {
          try { return JSON.parse(item.value)[1] === 'qwen2.5:1.5b'; } catch { return false; }
        });
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles:true }));
      })()`);
      await waitFor(async () => await evaluate(`(() => {
        try { return JSON.parse(document.querySelector('#model-select')?.value ?? '[]')[1] === 'qwen2.5:1.5b'; }
        catch { return false; }
      })()`), 'installed local Engineering model selected');
      assert.equal(await evaluate(`document.querySelector('[aria-label="Privacy mode"] button.active')?.textContent?.trim()`), 'Local only',
        'The local model and speech interaction run under the enforced local-only setting.');

      const objective = `Perform one bounded local verification in the temporary smoke project. Do not edit files, execute external commands, or use cloud services. Record only a short evidence note with task_recordCompletion. Fixture ${randomBytes(6).toString('hex')}.`;
      const requestBaseline = codexEngineApiRequests.length;
      await type('#message-draft', objective);
      await click('.send-button');
      const inferenceStart = await localInferenceGate.waitForStart();
      assert.equal(inferenceStart.model, 'qwen2.5:1.5b', 'ECHA routed the active Engineering task to the installed local model.');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth });
        if (!response.ok) return false;
        return (await response.json()).tasks.some(task => task.conversationId === smokeConversation.id && task.objective === objective && task.state === 'running');
      }, 'real-inference Engineering task running state');
      assert.equal(await evaluate(`Boolean(document.querySelector('.stop-button'))`), true, 'The active local Engineering task exposes Stop.');
      assert.equal(await evaluate(`document.querySelector('.push-to-talk-button')?.disabled`), false,
        'Local voice capture remains available while the Engineering task is busy.');

      const mutationBaseline = voiceApiMutations.length;
      const externalRequestBaseline = externalVoiceRequests.length;
      const externalMutationBaseline = externalVoiceMutations.length;
      const voiceStartedAt = Date.now();
      await evaluate(`(() => {
        window.__echaVoiceLivePreviewSeen = false;
        window.__echaVoiceLivePreviewEvents = [];
        const observePreview = () => {
          const button = document.querySelector('.push-to-talk-button');
          const status = document.querySelector('.push-to-talk-status');
          if (status?.textContent?.includes('Live transcript preview') && button?.getAttribute('aria-pressed') === 'true') {
            window.__echaVoiceLivePreviewSeen = true;
            window.__echaVoiceLivePreviewEvents.push({text:status.textContent.slice(0,180),pressed:button.getAttribute('aria-pressed'),disabled:button.disabled});
          }
        };
        window.__echaVoiceLivePreviewObserver = new MutationObserver(observePreview);
        window.__echaVoiceLivePreviewObserver.observe(document.body, {childList:true,characterData:true,subtree:true});
        observePreview();
      })()`);
      await evaluate(`(() => {
        window.__echaVoiceDiagnosticEvents = [];
        const snapshot = event => {
          const button = document.querySelector('.push-to-talk-button');
          const status = document.querySelector('.push-to-talk-status');
          const item = {event, visibility:document.visibilityState, focused:document.hasFocus(), disabled:button?.disabled,
            pressed:button?.getAttribute('aria-pressed'), status:status?.textContent, cancelVisible:Boolean(document.querySelector('.push-to-talk-cancel'))};
          const previous = window.__echaVoiceDiagnosticEvents.at(-1);
          if (!previous || JSON.stringify({...previous,event:null}) !== JSON.stringify({...item,event:null}))
            window.__echaVoiceDiagnosticEvents.push(item);
        };
        document.addEventListener('visibilitychange', () => snapshot('visibilitychange'), true);
        window.addEventListener('pagehide', () => snapshot('pagehide'), true);
        window.addEventListener('focus', () => snapshot('focus'), true);
        window.addEventListener('blur', () => snapshot('blur'), true);
        const observer = new MutationObserver(() => snapshot('ui-change'));
        observer.observe(document.body, {subtree:true,childList:true,characterData:true});
        window.__echaVoiceDiagnosticObserver = observer;
        snapshot('installed');
      })()`);
      await click('.push-to-talk-button');
      await waitFor(async () => await evaluate('document.querySelector(".push-to-talk-button")?.getAttribute("aria-pressed") === "true"'),
        'local microphone capture while model inference is active');
      await waitFor(async () => await evaluate(`(() => {
        const meter = document.querySelector('[role="meter"][aria-label="Microphone input level"]');
        return meter && Number(meter.getAttribute('aria-valuenow')) > 0 && Number(meter.getAttribute('aria-valuenow')) <= 100;
      })()`), 'accessible microphone level from the local audio worklet', 15_000);
      await waitFor(async () => await evaluate(`Boolean(window.__echaVoiceLivePreviewSeen) &&
        document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed') === 'true'`),
        'local speech preview while microphone capture remains active', 26_000).catch(async error => {
          const voiceState = await evaluate(`JSON.stringify({status:document.querySelector('.push-to-talk-status')?.textContent,
            ariaPressed:document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed'),
            buttonDisabled:document.querySelector('.push-to-talk-button')?.disabled,
            previewEvents:window.__echaVoiceLivePreviewEvents?.slice(-5),
            runtime:${JSON.stringify(runtimeIssueDetails.slice(-6))},httpFailures:${JSON.stringify(voiceHttpFailures.slice(-8))}})`);
          throw new Error(`${error.message}; live voice state ${voiceState}`);
        });
      const liveVoiceState = JSON.parse(await evaluate(`JSON.stringify({status:document.querySelector('.push-to-talk-status')?.textContent,
        ariaPressed:document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed'),
        buttonDisabled:document.querySelector('.push-to-talk-button')?.disabled,
        previewEvents:window.__echaVoiceLivePreviewEvents?.slice(-5)})`));
      assert.equal(liveVoiceState.ariaPressed, 'true', 'Live transcript preview is visible before Stop while push-to-talk remains pressed.');
      assert.equal(liveVoiceState.buttonDisabled, false, 'The Stop control remains enabled while live speech inference runs.');
      assert.match(liveVoiceState.status ?? '', /Live transcript preview/, 'The accessible recording status shows the live transcript preview.');
      // A preview can arrive before the complete spoken phrase has played.
      await new Promise(resolve => setTimeout(resolve, 5000));
      const busyTasksDuringVoice = await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth })).json();
      assert.ok(busyTasksDuringVoice.tasks.some(task => task.conversationId === smokeConversation.id && task.objective === objective && task.state === 'running'),
        'The Engineering task remains active while live local speech recognition runs.');
      await evaluate('window.__echaVoiceDiagnosticObserver?.disconnect()');
      await evaluate(`(() => {
        const button = document.querySelector('.push-to-talk-button[aria-pressed="true"]');
        if (!button) throw new Error('Active microphone stop control unavailable');
        button.click();
      })()`);
      const inference = await localInferenceGate.waitForCompletion();
      assert.equal(inference.model, 'qwen2.5:1.5b');
      assert.equal(inference.status, 200, 'The actual Ollama completion returned successfully.');
      assert.ok(inference.elapsedMs > 0, 'The gateway measured a real upstream inference request.');
      assert.equal(localInferenceGate.state.responseReleased, false, 'The real Ollama response is held so the task stays busy through transcription.');

      await waitFor(async () => await evaluate(`(() => {
        const transcript = (document.querySelector('#message-draft')?.value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
        const status = document.querySelector('.push-to-talk-status');
        return status?.textContent?.includes('audio was discarded') || status?.classList.contains('error') ||
          status?.textContent?.includes('No speech was detected');
      })()`), 'real browser Whisper transcription during a busy task', 120_000).catch(async error => {
        const voiceState = await evaluate(`JSON.stringify({status:document.querySelector('.push-to-talk-status')?.textContent,
          statusClass:document.querySelector('.push-to-talk-status')?.className,
          ariaPressed:document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed'),
          draft:(document.querySelector('#message-draft')?.value ?? '').slice(0,180),
          visibility:document.visibilityState, focused:document.hasFocus(), disabled:document.querySelector('.push-to-talk-button')?.disabled,
          cancelVisible:Boolean(document.querySelector('.push-to-talk-cancel')),
          events:window.__echaVoiceDiagnosticEvents?.slice(-20),
          runtime:${JSON.stringify(runtimeIssueDetails.slice(-6))}, httpFailures:${JSON.stringify(voiceHttpFailures.slice(-8))},
          failedAssets:${JSON.stringify(failedBrowserAssets.slice(-8))}})`);
        throw new Error(`${error.message}; voice state ${voiceState}`);
      });
      assert.equal(await evaluate(`Boolean(window.__echaVoiceLivePreviewSeen)`), true,
        `The local worker exposed a speech-segment transcript before Stop: ${await evaluate(`JSON.stringify({status:document.querySelector('.push-to-talk-status')?.textContent,events:window.__echaVoiceLivePreviewEvents})`)}`);
      await evaluate('window.__echaVoiceLivePreviewObserver?.disconnect()');
      const voiceResult = JSON.parse(await evaluate(`JSON.stringify({status:document.querySelector('.push-to-talk-status')?.textContent,
        transcript:(document.querySelector('#message-draft')?.value ?? '').slice(0,180),
        ariaPressed:document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed'),
        textareaDisabled:document.querySelector('#message-draft')?.disabled,
        stopVisible:Boolean(document.querySelector('.stop-button')),
        externalRequests:${JSON.stringify(externalVoiceRequests.slice(externalRequestBaseline))},
        externalMutations:${JSON.stringify(externalVoiceMutations.slice(externalMutationBaseline))},
        apiMutations:${JSON.stringify(voiceApiMutations.slice(mutationBaseline))},
        speechFailures:${JSON.stringify(voiceHttpFailures.slice(-5))}})`));
      const normalizedTranscript = voiceResult.transcript.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
      assert.ok(/\b(?:ask|asked)\b.*\bcountry\b.*\b(?:do|for)\b/u.test(normalizedTranscript) && voiceResult.status.includes('audio was discarded'),
        `Local Whisper did not produce the expected unsent draft transcript: ${JSON.stringify(voiceResult)}`);
      assert.equal(voiceResult.ariaPressed, 'false', 'The final transcription is committed only after microphone capture stops.');
      assert.equal(await evaluate(`Boolean(document.querySelector('#message-draft')?.value.trim())`), true, 'The transcript is retained as an unsent draft.');
      assert.equal(await evaluate(`Boolean(document.querySelector('.send-button, .stop-button'))`), true, 'The composer retains an explicit send or stop control.');
      assert.equal(await evaluate(`Boolean(document.querySelector('.voice-task-panel'))`), true, 'Voice task review is available before any submission.');
      assert.equal(voiceResult.stopVisible, true, 'The task remains visibly cancellable while speech transcription completes.');
      assert.deepEqual(voiceResult.externalRequests, [], 'The browser made no external network request during local speech capture.');
      assert.deepEqual(voiceResult.externalMutations, [], 'The browser made no external mutation during local speech capture.');
      assert.deepEqual(voiceResult.apiMutations, [], 'Speech capture and transcription made no ECHA mutation or audio upload.');
      assert.deepEqual(voiceResult.speechFailures, [], 'The local speech worker loaded its pinned model successfully.');
      assert.ok(Date.now() > voiceStartedAt, 'The voice capture and transcription finished while the task remained pending.');
      assert.equal(await evaluate(`Boolean(document.querySelector('[role="meter"][aria-label="Microphone input level"]'))`), false,
        'The microphone meter disappears after capture stops.');
      await evaluate(`(() => {
        const devices = navigator.mediaDevices;
        window.__echaOriginalGetUserMediaDescriptor = Object.getOwnPropertyDescriptor(devices, 'getUserMedia');
        Object.defineProperty(devices, 'getUserMedia', { configurable:true, value:async () => {
          throw new DOMException('Permission denied for this verification', 'NotAllowedError');
        }});
      })()`);
      try {
        await click('.push-to-talk-button');
        await waitFor(async () => await evaluate(`document.querySelector('.push-to-talk-status')?.textContent?.includes('Microphone permission was denied')`),
          'accessible microphone permission error during an active task');
        assert.equal(await evaluate(`document.querySelector('.push-to-talk-button')?.getAttribute('aria-pressed')`), 'false');
        assert.equal(await evaluate(`Boolean(document.querySelector('[role="meter"][aria-label="Microphone input level"]'))`), false);
        assert.equal(await evaluate(`Boolean(document.querySelector('.stop-button'))`), true, 'Task cancellation remains available after microphone denial.');
        const afterDenial = await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth })).json();
        assert.ok(afterDenial.tasks.some(task => task.conversationId === smokeConversation.id && task.objective === objective && task.state === 'running'),
          'A denied microphone does not cancel the running engineering task.');
      } finally {
        await evaluate(`(() => {
          const descriptor = window.__echaOriginalGetUserMediaDescriptor;
          if (descriptor) Object.defineProperty(navigator.mediaDevices, 'getUserMedia', descriptor);
          else delete navigator.mediaDevices.getUserMedia;
          delete window.__echaOriginalGetUserMediaDescriptor;
        })()`);
      }
      assert.ok(codexEngineApiRequests.slice(requestBaseline).some(request => request.path.endsWith('/tasks/run-next')),
        'The visible Engineering task was dispatched through the durable local task endpoint.');

      await click('.stop-button');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth });
        if (!response.ok) return false;
        return (await response.json()).tasks.some(task => task.conversationId === smokeConversation.id && task.objective === objective && task.state === 'cancelled');
      }, 'Engineering task cancellation after local voice review');
      localInferenceGate.release();
      await verifyReviewedVoiceTask({ evaluate, click, type, press, waitFor, apiOrigin, smokeAuth,
        projectId: smokeProject.id, conversationId: smokeConversation.id, gate: localInferenceGate });
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log(`Voice during task direct-CDP flow passed: local-only ECHA Engineering used ${inference.model} for actual Ollama inference (${inference.elapsedMs} ms, HTTP ${inference.status}); local browser Whisper showed a transcript preview while capture stayed active and the real task stayed cancellable, then committed a reviewed draft after Stop; there was no audio upload or external request.`);
      return;
    }
    if (localTtsOnly) {
      const smokeMessageUrl = `${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages`;
      const fixtureText = `ECHA_TTS_ACCEPTANCE_${randomBytes(8).toString('hex')}. This assistant response is a text fixture for verifying on-device speech output. The pinned Kokoro model should synthesize this short sentence locally.`;
      localTtsFixtureText = fixtureText;
      const seedResponse = await fetch(smokeMessageUrl, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ role: 'assistant', content: fixtureText })
      });
      assert.equal(seedResponse.status, 201, 'The smoke saves a deterministic assistant text fixture without invoking an LLM.');
      await waitFor(async () => await evaluate(`(() => {
        const message = Array.from(document.querySelectorAll('article.message.assistant')).find(item => item.textContent?.includes(${JSON.stringify(fixtureText)}));
        return Boolean(message?.querySelector('button[data-local-speech-output]'));
      })()`), 'persisted assistant fixture and read-aloud control');
      const readButton = 'button[data-local-speech-output]';
      assert.equal(await accessibleName(readButton), 'Read this answer aloud', 'The opt-in TTS action has an accessible name.');
      const apiMutationBaseline = voiceApiMutations.length;
      const externalRequestBaseline = externalVoiceRequests.length;
      const externalMutationBaseline = externalVoiceMutations.length;
      const assetBaseline = localTtsAssetRequests.length;
      const failedAssetBaseline = failedBrowserAssets.length;
      const httpFailureBaseline = voiceHttpFailures.length;
      const runtimeBaseline = runtimeIssues.length;
      localSpeechTextLeak = false;
      await cdp.send('Page.bringToFront');
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await click(readButton);
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('article.message.assistant')).some(item =>
        item.textContent?.includes(${JSON.stringify(fixtureText)}) && item.querySelector('.local-speech-player audio'))`),
      'real local Kokoro inference and generated browser audio', 240_000).catch(async error => {
        const details = await evaluate(`JSON.stringify({status:Array.from(document.querySelectorAll('article.message.assistant')).map(item => item.querySelector('.local-speech-status, .local-speech-error')?.textContent),
          requests:${JSON.stringify(localTtsAssetRequests.map(request => request.path))}, failures:${JSON.stringify(voiceHttpFailures.slice(-8))}, assets:${JSON.stringify(failedBrowserAssets.slice(-8))},
          runtime:${JSON.stringify(runtimeIssueDetails.slice(-8))}})`).catch(() => '{}');
        throw new Error(`${error.message}: ${details}`);
      });
      const playerDetails = JSON.parse(await evaluateAsync(`(async () => {
        const message = Array.from(document.querySelectorAll('article.message.assistant')).find(item => item.textContent?.includes(${JSON.stringify(fixtureText)}));
        const audio = message?.querySelector('.local-speech-player audio');
        if (!audio || !audio.src.startsWith('blob:')) return JSON.stringify({ missing: true });
        const configuredPreload = audio.preload;
        const metadata = await new Promise(resolve => {
          const timer = setTimeout(() => resolve({ timedOut: true }), 15_000);
          const finish = () => { clearTimeout(timer); resolve({ duration: audio.duration, readyState: audio.readyState }); };
          audio.addEventListener('loadedmetadata', finish, { once: true });
          audio.addEventListener('error', finish, { once: true });
          audio.preload = 'metadata'; audio.load();
          if (audio.readyState >= 1) finish();
        });
        return JSON.stringify({ status: message.querySelector('.local-speech-status')?.textContent, blob: audio.src.startsWith('blob:'),
          paused: audio.paused, autoplay: audio.autoplay || audio.hasAttribute('autoplay'), preload: configuredPreload, controls: audio.controls,
          metadata, duration: audio.duration });
      })()`));
      assert.deepEqual({ missing: playerDetails.missing ?? false, blob: playerDetails.blob, paused: playerDetails.paused,
        autoplay: playerDetails.autoplay, preload: playerDetails.preload, controls: playerDetails.controls,
        metadataLoaded: !playerDetails.metadata?.timedOut && Number.isFinite(playerDetails.metadata?.duration) && playerDetails.metadata.duration > 0,
        metadataReadyState: playerDetails.metadata?.readyState >= 1 },
      { missing: false, blob: true, paused: true, autoplay: false, preload: 'none', controls: true,
        metadataLoaded: true, metadataReadyState: true },
      'The browser decodes the in-memory audio while keeping playback paused and autoplay disabled.');
      assert.match(playerDetails.status, /Speech is ready/i);
      assert.equal(localTtsAssetRequests.length > assetBaseline, true,
        `The real worker fetched model assets from ECHA (baseline=${assetBaseline}, captured=${JSON.stringify(localTtsAssetRequests)}, resources=${JSON.stringify(Array.from(browserResourceUrls.values()).filter(value => /tts-models|kokoro/i.test(value)).map(value => new URL(value).pathname))}).`);
      const ttsRequests = localTtsAssetRequests.slice(assetBaseline);
      const revisionedTtsRoute = '/v1/system/voice/tts-models/onnx-community/Kokoro-82M-v1.0-ONNX/1939ad2a8e416c0acfeecc08a694d14ef25f2231/';
      assert.ok(ttsRequests.every(request => request.path.startsWith(revisionedTtsRoute)), 'TTS asset cache URLs are pinned to an immutable model revision.');
      const requiredSuffixes = ['config.json', 'tokenizer.json', 'onnx/model_quantized.onnx', 'voices/af_heart.bin'];
      for (const suffix of requiredSuffixes) {
        assert.ok(ttsRequests.some(request => request.method === 'GET' && request.path.endsWith(`/${suffix}`)),
          `The worker fetched the allowlisted local TTS asset ${suffix}.`);
      }
      assert.ok(ttsRequests.every(request => browserResponseStatuses.get(request.requestId) === 200),
        'Every observed local TTS model request returned HTTP 200 through the authenticated API.');
      assert.ok(ttsRequests.every(request => request.worker), 'TTS model assets were requested by the dedicated speech worker.');
      assert.deepEqual(speechWorkerSetupFailures, [], 'CDP enabled network observation before resuming the speech worker.');
      assert.deepEqual(externalVoiceRequests.slice(externalRequestBaseline), [], 'Local synthesis made no external browser request.');
      assert.deepEqual(externalVoiceMutations.slice(externalMutationBaseline), [], 'Local synthesis made no external mutation.');
      assert.deepEqual(voiceApiMutations.slice(apiMutationBaseline), [], 'Synthesis uploaded no text or audio to ECHA API.');
      assert.equal(localSpeechTextLeak, false, 'The unique assistant fixture text appeared in no browser request URL or body.');
      assert.deepEqual(failedBrowserAssets.slice(failedAssetBaseline), [], 'The local worker loaded all required runtime assets.');
      assert.deepEqual(voiceHttpFailures.slice(httpFailureBaseline), [], 'No local speech resource returned an HTTP error.');
      assert.deepEqual(runtimeIssues.slice(runtimeBaseline), [], 'The browser reported no runtime or console errors during synthesis.');

      await click('.local-speech-player button');
      await waitFor(async () => await evaluate(`(() => {
        const message = Array.from(document.querySelectorAll('article.message.assistant')).find(item => item.textContent?.includes(${JSON.stringify(fixtureText)}));
        return !message?.querySelector('.local-speech-player') && message?.querySelector('.local-speech-status')?.textContent.includes('Generated audio discarded');
      })()`), 'discard generated local audio');

      const cancellationText = `ECHA local speech cancellation fixture ${randomBytes(8).toString('hex')}. ` +
        'This longer local answer gives the Kokoro worker enough time to run several synthesis chunks before the stop control is pressed. '.repeat(36);
      localTtsFixtureText = cancellationText;
      const cancellationSeed = await fetch(smokeMessageUrl, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ role: 'assistant', content: cancellationText })
      });
      assert.equal(cancellationSeed.status, 201, 'The cancellation content is a deterministic text fixture, not LLM output.');
      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await ensureChatWorkspace();
      const smokeConversationSelector = `.conversation-item[data-conversation-id="${smokeConversation.id}"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(smokeConversationSelector)}))`), 'reopened TTS test conversation');
      await click(smokeConversationSelector);
      const cancellationMarker = cancellationText.split('. ')[0];
      const cancellationMessage = `Array.from(document.querySelectorAll('article.message.assistant')).find(item => item.textContent.includes(${JSON.stringify(cancellationMarker)}))`;
      await waitFor(async () => await evaluate(`Boolean((${cancellationMessage})?.querySelector('button[data-local-speech-output]'))`),
      'long assistant fixture for synthesis-stage cancellation');
      const cancelApiMutationBaseline = voiceApiMutations.length;
      const cancelExternalBaseline = externalVoiceRequests.length;
      localSpeechTextLeak = false;
      await evaluate(`(${cancellationMessage})?.querySelector('button[data-local-speech-output]')?.click()`);
      await waitFor(async () => await evaluate(`(${cancellationMessage})?.querySelector('.local-speech-status')?.textContent.includes('Generating speech on this device')`),
        'speech worker to reach model synthesis before cancellation', 240_000);
      const stopButton = 'button[aria-label="Stop local speech generation"]';
      assert.equal(await evaluate(`Boolean((${cancellationMessage})?.querySelector(${JSON.stringify(stopButton)}))`), true,
        'The synthesis-stage cancel control belongs to the long assistant response.');
      assert.equal(await accessibleName(stopButton), 'Stop local speech generation');
      await click(stopButton);
      await waitFor(async () => await evaluate(`(() => {
        const message = (${cancellationMessage});
        return message?.querySelector('.local-speech-status')?.textContent.includes('Speech generation stopped') && !message.querySelector('.local-speech-player');
      })()`), 'worker cancellation and audio discard');
      assert.equal(voiceApiMutations.length, cancelApiMutationBaseline, 'Cancelling synthesis caused no ECHA API mutation.');
      assert.equal(externalVoiceRequests.length, cancelExternalBaseline, 'Cancelling synthesis caused no external request.');
      assert.equal(localSpeechTextLeak, false, 'The cancellation fixture was never sent in a request during synthesis.');
      assert.deepEqual(runtimeIssues.slice(runtimeBaseline), [], 'Generation, stop and discard raised no browser runtime errors.');
      console.log('Local TTS production direct-CDP passed: persisted seeded assistant text (no LLM inference), real pinned Kokoro browser-worker waveform, revisioned authenticated same-origin assets, valid 24 kHz mono WAV, no autoplay, no text/audio upload or external request, explicit discard, and cancellation after the worker entered synthesis.');
      return;
    }
    if (supervisorConflictOnly) {
      const taskResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': 'cdp-supervisor-conflict-parent' },
        body: JSON.stringify({ objective: 'Compare and review two bounded local specialist reports.' })
      });
      assert.equal(taskResponse.status, 201);
      const parentTask = await taskResponse.json();
      const assignmentSpecs = [
        { specialist: 'research', objective: 'Report the candidate release version 3.2.1.', key: 'cdp-supervisor-conflict-child-a' },
        { specialist: 'review', objective: 'Report the candidate release version 3.3.0.', key: 'cdp-supervisor-conflict-child-b' }
      ];
      const assignments = [];
      for (const spec of assignmentSpecs) {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/assignments`, {
          method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': spec.key },
          body: JSON.stringify({ specialist: spec.specialist, objective: spec.objective,
            acceptance: 'Return a bounded report with one explicit candidate-version claim for human review.' })
        });
        assert.equal(response.status, 201);
        assignments.push((await response.json()).assignment);
      }
      const assignmentPanel = `.tasks-section .task-card[data-task-id="${parentTask.id}"] .agent-assignments`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(assignmentPanel)}))`), 'conflict-review parent task in UI');
      const disclosure = `${assignmentPanel} > details > summary`;
      await click(disclosure);
      const startButton = `${assignmentPanel} .knowledge-actions button.primary-button`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(startButton)}) && !document.querySelector(${JSON.stringify(startButton)}).disabled)`),
        'enabled local supervisor action backed by the discovered tool-capable model');
      assert.equal(await accessibleName(startButton), 'Run queued specialists locally');
      await click(startButton);
      const runPath = `/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/supervisor-runs`;
      const supervisorRun = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const run = (await response.json()).runs?.[0];
        return run?.state === 'needs-review' && run.children?.length === 2 && run.children.every(child => child.taskState === 'verifying') ? run : null;
      }, 'both deterministic specialist reports to reach independent review', 30_000);
      assert.deepEqual(new Set(supervisorRun.children.map(child => child.childTaskId)),
        new Set(assignments.map(assignment => assignment.childTaskId)));
      const conflictsPath = `${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/assignments`;
      const conflict = await waitFor(async () => {
        const response = await fetch(conflictsPath, { headers: smokeAuth });
        if (!response.ok) return null;
        return (await response.json()).conflicts?.find(item => item.key === 'release.version') ?? null;
      }, 'durable conflicting specialist claims');
      assert.equal(conflict.status, 'unresolved');
      assert.deepEqual(conflict.observations.map(item => item.value).sort(), ['3.2.1', '3.3.0']);
      assert.ok(conflict.observations.every(item => item.claimState === 'reported' && item.resultId));
      const review = `${assignmentPanel} .agent-conflict-review`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(review)}))`), 'accessible conflict review controls');
      const noteInput = `${review} textarea`;
      assert.equal(await accessibleName(noteInput), 'Review note (20–1000 characters)');
      const reviewHint = `${review} p.help-text`;
      const reviewContrast = await renderedContrast(reviewHint);
      assert.ok(reviewContrast.ratio >= 4.5,
        `Conflict-review help must meet WCAG AA 4.5:1 contrast; measured ${reviewContrast.ratio.toFixed(2)}:1.`);
      const selectedReport = conflict.observations.find(item => item.value === '3.2.1');
      assert.ok(selectedReport);
      await click(`${review} input[type="radio"][value="${selectedReport.resultId}"]`);
      await type(noteInput, 'Select the first report only for this working draft; verify it against an independent source.');
      const dispositionButton = `${review} button.primary-button`;
      assert.equal(await accessibleName(dispositionButton), 'Select working report');
      await click(dispositionButton);
      await waitFor(async () => {
        const response = await fetch(conflictsPath, { headers: smokeAuth });
        if (!response.ok) return null;
        const latest = (await response.json()).conflicts?.find(item => item.key === 'release.version');
        return latest?.status === 'human-selected' && latest.disposition?.selectedResultId === selectedReport.resultId ? latest : null;
      }, 'persisted human disposition bound to the current report fingerprint');
      assert.ok((await (await fetch(conflictsPath, { headers: smokeAuth })).json()).conflicts[0].observations
        .every(item => item.claimState === 'reported'), 'Human selection must not promote a specialist claim to verified truth.');
      const conflictSection = `${assignmentPanel} .agent-assignment-conflicts`;
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(conflictSection)})?.textContent.includes('Human-selected working report')`),
        'human selection and unverified status rendered in the UI');

      for (const assignment of assignments) {
        const verificationInput = `${assignmentPanel} textarea[id$="-verify-${assignment.childTaskId}"]`;
        await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(verificationInput)}))`),
          `human review control for specialist ${assignment.specialist}`);
        await type(verificationInput, 'I reviewed the child task outcome and confirm the report was recorded; I did not verify its factual claim.');
        const acceptButton = `${assignmentPanel} .agent-assignment-verification:has(textarea[id$="-verify-${assignment.childTaskId}"]) button.primary-button`;
        await click(acceptButton);
        await waitFor(async () => {
          const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${assignment.childTaskId}`, { headers: smokeAuth });
          return response.ok && (await response.json()).state === 'completed';
        }, `independent task review for ${assignment.specialist}`);
      }
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth });
        return response.ok && (await response.json()).runs?.[0]?.state === 'completed';
      }, 'supervisor run to complete after child review and human conflict disposition', 20_000);
      const parentState = (await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth })).json()).tasks
        .find(task => task.id === parentTask.id)?.state;
      assert.equal(parentState, 'queued', 'Child completion and conflict selection must not complete the parent task.');
      assert.deepEqual(citationProviderContext.toolNames, ['task_recordCompletion'], 'Each isolated child receives only its completion tool.');
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log(`Supervisor conflict direct-CDP flow passed: two isolated child reports, fingerprint-bound human disposition, independent child review, unverified-claim labeling, ${reviewContrast.ratio.toFixed(2)}:1 help contrast and unchanged parent state. The provider was a deterministic test adapter, not production inference.`);
      return;
    }
    if (supervisorOnly) {
      const taskResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': 'cdp-supervisor-parent' },
        body: JSON.stringify({ objective: 'Coordinate a bounded local specialist task for the CDP acceptance check.' })
      });
      assert.equal(taskResponse.status, 201);
      const parentTask = await taskResponse.json();
      const assignmentResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/assignments`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': 'cdp-supervisor-child' },
        body: JSON.stringify({ specialist: 'research', objective: 'Return a short local test report', acceptance: 'Provide bounded completion evidence for independent review.' })
      });
      assert.equal(assignmentResponse.status, 201);
      const { assignment } = await assignmentResponse.json();
      const assignmentPanel = `.tasks-section .task-card[data-task-id="${parentTask.id}"] .agent-assignments`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(assignmentPanel)}))`), 'supervisor parent task in UI');
      const disclosure = `${assignmentPanel} > details > summary`;
      await click(disclosure);
      const assignmentRoleSelect = `${assignmentPanel} form[aria-label="Create specialist assignment"] select`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(assignmentRoleSelect)}))`),
        'accessible specialist role selector in the assignment form');
      assert.equal(await accessibleName(assignmentRoleSelect), 'Specialist role');
      const assignmentRoleValues = await evaluate(`Array.from(document.querySelector(${JSON.stringify(assignmentRoleSelect)}).options, option => option.value)`);
      assert.deepEqual(assignmentRoleValues, ['research', 'coding', 'document', 'security', 'automation', 'testing', 'review',
        'personal', 'conversation', 'architect', 'engineering', 'debug', 'qa', 'devops', 'ui-ux', 'data', 'browser', 'windows',
        'memory', 'voice', 'verification'], 'The production UI exposes every validated assignment persona.');
      assert.ok(await evaluate(`document.querySelector(${JSON.stringify(assignmentPanel)})?.textContent.includes('Choosing Browser, Windows, Memory, or Voice does not enable an unavailable integration')`),
        'The role selector explains unavailable capabilities and does not imply they are enabled.');
      const startButton = `${assignmentPanel} .knowledge-actions button.primary-button`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(startButton)}) && !document.querySelector(${JSON.stringify(startButton)}).disabled)`),
        'enabled local supervisor action backed by the discovered tool-capable model');
      assert.equal(await accessibleName(startButton), 'Run queued specialists locally');
      await click(startButton);
      const runPath = `/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/supervisor-runs`;
      const supervisorRun = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const run = (await response.json()).runs?.[0];
        return run?.state === 'needs-review' && run.children?.[0]?.taskState === 'verifying' ? run : null;
      }, 'local supervisor child to finish and pause for review', 30_000);
      assert.equal(supervisorRun.children[0].childTaskId, assignment.childTaskId);
      assert.ok(Date.parse(supervisorRun.deadlineAt) > Date.now(), 'The durable run exposes its deadline.');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(assignmentPanel)})?.textContent.includes('awaiting review')`),
        'review state in the rendered supervisor panel');
      const verificationInput = `${assignmentPanel} .agent-assignment-verification textarea`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(verificationInput)}))`),
        'child task verification controls to refresh from its durable task state');
      await type(verificationInput, 'I independently checked the bounded report and accept the task outcome for this UI test.');
      const acceptButton = `${assignmentPanel} .agent-assignment-verification button.primary-button`;
      assert.equal(await accessibleName(acceptButton), 'Accept task outcome');
      await click(acceptButton);
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth });
        return response.ok && (await response.json()).runs?.[0]?.state === 'completed';
      }, 'supervisor state to refresh after the user accepts child verification', 20_000);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(assignmentPanel)})?.textContent.includes('Every child task passed independent task review.')`),
        'completed supervisor state in the UI');
      const parentState = (await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth })).json()).tasks
        .find(task => task.id === parentTask.id)?.state;
      assert.equal(parentState, 'queued', 'Specialist completion and review must not complete the parent.');
      assert.equal(citationProviderContext.model, 'echa-supervisor-test-model');
      assert.deepEqual(citationProviderContext.toolNames, ['task_recordCompletion'], 'The isolated child receives only its completion tool.');
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log('Supervisor-only direct CDP flow passed against the production UI/API: capability-gated local start, isolated completion-tool dispatch, durable deadline/status, human review and state refresh. The local provider is a deterministic test adapter, not production inference.');
      return;
    }
    if (supervisorRetryOnly) {
      const taskResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': 'cdp-supervisor-retry-parent' },
        body: JSON.stringify({ objective: 'Recover one failed local specialist without replaying its sibling.' })
      });
      assert.equal(taskResponse.status, 201);
      const parentTask = await taskResponse.json();
      const assignmentSpecs = [
        { specialist: 'research', objective: 'ECHA_RETRY_TARGET Return a bounded report for the retry acceptance check.', key: 'cdp-supervisor-retry-target' },
        { specialist: 'review', objective: 'ECHA_RETRY_SIBLING Return a separate bounded report and do not repeat it.', key: 'cdp-supervisor-retry-sibling' }
      ];
      const assignments = [];
      for (const spec of assignmentSpecs) {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/assignments`, {
          method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': spec.key },
          body: JSON.stringify({ specialist: spec.specialist, objective: spec.objective,
            acceptance: 'Return a bounded deterministic test report for independent human review.' })
        });
        assert.equal(response.status, 201);
        assignments.push((await response.json()).assignment);
      }
      const target = assignments[0];
      const sibling = assignments[1];
      const assignmentPanel = `.tasks-section .task-card[data-task-id="${parentTask.id}"] .agent-assignments`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(assignmentPanel)}))`), 'retry parent task in UI');
      await click(`${assignmentPanel} > details > summary`);
      const startButton = `${assignmentPanel} .knowledge-actions button.primary-button`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(startButton)}) && !document.querySelector(${JSON.stringify(startButton)}).disabled)`),
        'enabled local supervisor action before the first attempt');
      await click(startButton);
      const runPath = `/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/supervisor-runs`;
      const priorRun = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const run = (await response.json()).runs?.[0];
        return run?.state === 'needs-review' && run.children?.length === 2 &&
          run.children.find(child => child.assignmentId === target.id)?.taskState === 'failed' &&
          run.children.find(child => child.assignmentId === sibling.id)?.taskState === 'verifying' ? run : null;
      }, 'the first run to settle with one failed and one reviewable child', 30_000);
      assert.equal(citationProviderContext.retryCalls.target, 1, 'the deterministic adapter fails exactly the first target attempt.');
      assert.equal(citationProviderContext.retryCalls.sibling, 1, 'the sibling succeeds once in the first run.');
      await evaluate('window.dispatchEvent(new Event("focus"))');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(assignmentPanel)})?.textContent.includes('Local specialist run · needs-review') &&
        document.querySelector(${JSON.stringify(`${assignmentPanel} .agent-assignment-heading .task-state.failed`)}))`),
      'the focused UI to refresh the settled failed-child status');
      const retryButton = `${assignmentPanel} button[aria-label="Retry Research specialist child in a fresh supervisor run"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(retryButton)}) && !document.querySelector(${JSON.stringify(retryButton)}).disabled)`),
        'the safe one-child retry action on the failed assignment');
      await evaluate(`(() => {
        window.__echaSupervisorRetryKeys = [];
        window.__echaSupervisorRetryGateEnabled = true;
        window.__echaSupervisorRetryRelease = null;
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init = {}) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (url.includes('/supervisor-runs/') && url.endsWith('/retry')) {
            window.__echaSupervisorRetryKeys.push(new Headers(init.headers).get('idempotency-key'));
            if (window.__echaSupervisorRetryGateEnabled) {
              window.__echaSupervisorRetryGateEnabled = false;
              await new Promise(resolve => { window.__echaSupervisorRetryRelease = resolve; });
              window.__echaSupervisorRetryRelease = null;
            }
          }
          return originalFetch(input, init);
        };
      })()`);
      await click(retryButton);
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('[role="status"][aria-live="polite"]'))
        .some(element => element.textContent?.includes('Starting a fresh supervisor run for this child'))`),
        'the accessible retry-in-progress status');
      await evaluate('window.__echaSupervisorRetryRelease?.()');
      const retryPath = `/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/supervisor-runs/${priorRun.id}/children/${target.id}/retry`;
      const freshRun = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const runs = (await response.json()).runs ?? [];
        return runs.find(run => run.id !== priorRun.id && run.state === 'needs-review' && run.children?.length === 1 &&
          run.children[0].assignmentId === target.id && run.children[0].taskState === 'verifying') ?? null;
      }, 'a fresh run containing only the retried child', 30_000);
      const retryKey = await evaluate('window.__echaSupervisorRetryKeys[0] ?? null');
      assert.match(retryKey ?? '', /^[A-Za-z0-9._:-]{1,128}$/);
      const replay = await fetch(`${apiOrigin}${retryPath}`, { method: 'POST', headers: { ...smokeAuth, 'idempotency-key': retryKey } });
      assert.equal(replay.status, 202);
      const replayBody = await replay.json();
      assert.equal(replayBody.created, false, 'the browser-generated idempotency key recovers the same one-child run.');
      assert.equal(replayBody.run.id, freshRun.id);
      const runHistory = (await (await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth })).json()).runs;
      const preservedPrior = runHistory.find(run => run.id === priorRun.id);
      assert.equal(preservedPrior.state, 'needs-review');
      assert.deepEqual(preservedPrior.children.map(child => [child.assignmentId, child.taskState]), [
        [target.id, 'failed'], [sibling.id, 'verifying']
      ], 'the prior run keeps the child states captured when execution first settled.');
      assert.equal(citationProviderContext.retryCalls.target, 2, 'the failed target ran once initially and once in the fresh retry.');
      assert.equal(citationProviderContext.retryCalls.sibling, 1, 'the completed sibling was not replayed.');
      const parentState = (await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth })).json()).tasks
        .find(task => task.id === parentTask.id)?.state;
      assert.equal(parentState, 'queued', 'retrying a specialist never completes its parent task.');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(assignmentPanel)})?.textContent.includes('A fresh supervisor run started for this child only.')`),
        'the UI confirmation that only the child was retried');
      for (const assignment of [target, sibling]) {
        const verificationInput = `${assignmentPanel} textarea[id$="-verify-${assignment.childTaskId}"]`;
        await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(verificationInput)}))`),
          `independent review control for ${assignment.specialist} after the retry`);
        await type(verificationInput, 'I reviewed this bounded specialist outcome; the report remains unverified as factual evidence.');
        const acceptButton = `${assignmentPanel} .agent-assignment-verification:has(textarea[id$="-verify-${assignment.childTaskId}"]) button.primary-button`;
        await click(acceptButton);
        await waitFor(async () => {
          const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${assignment.childTaskId}`, { headers: smokeAuth });
          return response.ok && (await response.json()).state === 'completed';
        }, `independent review for ${assignment.specialist} to settle`);
      }
      const reviewedRetry = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const runs = (await response.json()).runs ?? [];
        const latest = runs.find(run => run.id === freshRun.id);
        const source = runs.find(run => run.id === priorRun.id);
        return latest?.state === 'completed' && source?.state === 'needs-review' ? { latest, source } : null;
      }, 'the newer retry run to complete while the original failed run remains available for recovery');
      const latestAssignments = await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/assignments`, { headers: smokeAuth })).json();
      assert.equal(latestAssignments.assignments.find(item => item.id === target.id).results.at(-1).attempt, 2);
      const recoveryPanel = `${assignmentPanel} .agent-supervisor-parent-recovery`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(recoveryPanel)})?.textContent.includes('Source supervisor run:'))`),
        'the recovery control for the older failed source run');
      await evaluate(`(() => Array.from(document.querySelectorAll(${JSON.stringify(`${assignmentPanel} .agent-assignment-result details summary`)}))
        .find(summary => summary.textContent?.includes('Specialist completion evidence'))?.click())()`);
      const recoveryCheckbox = `${recoveryPanel} input[type="checkbox"]`;
      const recoveryButton = `${recoveryPanel} button.primary-button`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(recoveryCheckbox)}) && document.querySelector(${JSON.stringify(recoveryButton)})?.disabled)`),
        'review confirmation on the older failed source run');
      await evaluate(`(() => {
        window.__echaRecoveryRunRequests = [];
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init = {}) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (url.includes('/tasks/run-next')) window.__echaRecoveryRunRequests.push(JSON.parse(init.body ?? '{}'));
          return originalFetch(input, init);
        };
      })()`);
      await click(recoveryCheckbox);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(recoveryButton)}) && !document.querySelector(${JSON.stringify(recoveryButton)}).disabled)`),
        'review confirmation to enable the older-run parent handoff');
      await press('Tab', 'Tab', 9);
      await press('Tab', 'Tab', 9, 8);
      const recoveryFocus = JSON.parse(await evaluate(`JSON.stringify((() => {
        const input = document.querySelector(${JSON.stringify(recoveryCheckbox)});
        const style = input ? getComputedStyle(input) : null;
        return { focused: document.activeElement === input, outlineColor: style?.outlineColor, outlineWidth: style?.outlineWidth };
      })())`));
      assert.equal(recoveryFocus.focused, true, 'keyboard navigation can return to the review confirmation checkbox.');
      assert.equal(recoveryFocus.outlineColor, 'rgb(122, 91, 27)');
      assert.equal(recoveryFocus.outlineWidth, '3px');
      await screenshot(join(evidenceDir, production ? 'production-supervisor-retry-cdp.png' : 'supervisor-retry-cdp.png'));
      await click(recoveryButton);
      const recoveredParent = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const task = await response.json();
        return task.state === 'verifying' && citationProviderContext.recoveryPacketSeen ? task : null;
      }, 'the parent to recover from the latest report in an older failed run', 30_000);
      assert.equal(recoveredParent.state, 'verifying');
      assert.equal(citationProviderContext.hasLatestRetryEvidence, true, 'the parent receives the latest report from the successful retry.');
      const recoveryRequest = JSON.parse(await evaluate('JSON.stringify(window.__echaRecoveryRunRequests[0] ?? null)'));
      assert.equal(recoveryRequest.privacy, 'local-only');
      assert.equal(recoveryRequest.taskId, parentTask.id);
      assert.match(recoveryRequest.recoveryPacketId, /^[0-9a-f-]{36}$/i);
      assert.equal(reviewedRetry.latest.children[0].assignmentId, target.id);
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log('Supervisor retry and parent-recovery direct-CDP flow passed: failed attempt, isolated retry, independent child reviews, older failed source run remains selectable, latest retry report is handed to the exact parent locally, and parent pauses for independent review. The provider was a deterministic local test adapter, not production inference.');
      return;
    }
    if (supervisorSynthesisOnly) {
      const taskResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': 'cdp-supervisor-synthesis-parent' },
        body: JSON.stringify({ objective: 'Synthesize reviewed specialist release reports and preserve uncertainty.' })
      });
      assert.equal(taskResponse.status, 201);
      const parentTask = await taskResponse.json();
      const assignmentSpecs = [
        { specialist: 'research', objective: 'ECHA_SYNTHESIS_TARGET Report release candidate 3.2.1.', key: 'cdp-supervisor-synthesis-target' },
        { specialist: 'review', objective: 'ECHA_SYNTHESIS_SIBLING Independently report release candidate 3.3.0.', key: 'cdp-supervisor-synthesis-sibling' }
      ];
      const assignments = [];
      for (const spec of assignmentSpecs) {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/assignments`, {
          method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': spec.key },
          body: JSON.stringify({ specialist: spec.specialist, objective: spec.objective,
            acceptance: 'Return a bounded typed report with uncertainty and source evidence.' })
        });
        assert.equal(response.status, 201);
        assignments.push((await response.json()).assignment);
      }
      const assignmentPanel = `.tasks-section .task-card[data-task-id="${parentTask.id}"] .agent-assignments`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(assignmentPanel)}))`), 'synthesis parent task in UI');
      await click(`${assignmentPanel} > details > summary`);
      const startButton = `${assignmentPanel} .knowledge-actions button.primary-button`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(startButton)}) && !document.querySelector(${JSON.stringify(startButton)}).disabled)`),
        'enabled local supervisor action for synthesis reports');
      await click(startButton);
      const runPath = `/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/supervisor-runs`;
      const sourceRun = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const run = (await response.json()).runs?.[0];
        return run?.state === 'needs-review' && run.children?.length === 2 &&
          run.children.every(child => child.taskState === 'verifying') ? run : null;
      }, 'both parallel specialist reports to settle for independent review', 30_000);
      for (const assignment of assignments) {
        const verificationInput = `${assignmentPanel} textarea[id$="-verify-${assignment.childTaskId}"]`;
        await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(verificationInput)}))`),
          `independent review control for ${assignment.specialist} synthesis report`);
        await type(verificationInput, 'I reviewed the specialist task outcome; its structured claim remains reported and unverified.');
        const acceptButton = `${assignmentPanel} .agent-assignment-verification:has(textarea[id$="-verify-${assignment.childTaskId}"]) button.primary-button`;
        await click(acceptButton);
        await waitFor(async () => {
          const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${assignment.childTaskId}`, { headers: smokeAuth });
          return response.ok && (await response.json()).state === 'completed';
        }, `independent task review for ${assignment.specialist} to settle`);
      }
      const preview = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/supervisor-runs/${sourceRun.id}/synthesis`, { headers: smokeAuth });
        if (!response.ok) return null;
        const view = await response.json();
        return view.preview?.eligible && view.preview.conflictCount === 1 ? view : null;
      }, 'a fingerprint-bound preview containing the settled source conflict');
      await evaluate('window.dispatchEvent(new Event("focus"))');
      const synthesisPanel = `${assignmentPanel} .agent-supervisor-synthesis`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(synthesisPanel)})?.textContent.includes('Synthesize specialist reports locally'))`),
        'the local synthesis panel in the task interface');
      const generateCheckbox = `${synthesisPanel} input[type="checkbox"]`;
      const generateButton = `${synthesisPanel} button.primary-button`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(generateCheckbox)}) && document.querySelector(${JSON.stringify(generateButton)})?.disabled)`),
        'the synthesis confirmation checkbox to gate model execution');
      await click(generateCheckbox);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(generateButton)}) && !document.querySelector(${JSON.stringify(generateButton)}).disabled)`),
        'the reviewed local synthesis action to become available');
      await click(generateButton);
      const synthesisRecord = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/supervisor-runs/${sourceRun.id}/synthesis`, { headers: smokeAuth });
        if (!response.ok) return null;
        const view = await response.json();
        return view.record?.state === 'ready' ? view.record : null;
      }, 'a durable local structured synthesis draft', 30_000);
      assert.equal(synthesisRecord.fingerprint, preview.preview.fingerprint);
      assert.deepEqual(synthesisRecord.draft.unresolvedConflictKeys, ['release.version']);
      assert.equal(citationProviderContext.synthesisNoTools, true, 'the structured synthesis model call had no tools');
      assert.equal(citationProviderContext.synthesisSpecialistToolSeen, true, 'specialist execution remains a separate bounded tool path');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(`${synthesisPanel} .agent-synthesis-draft`)})?.textContent.includes('release.version'))`),
        'the reviewable draft and its preserved conflict key in the UI');
      const runParentCheckbox = `${synthesisPanel} .agent-synthesis-draft input[type="checkbox"]`;
      const runParentButton = `${synthesisPanel} .agent-synthesis-draft button.primary-button`;
      await click(runParentCheckbox);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(runParentButton)}) && !document.querySelector(${JSON.stringify(runParentButton)}).disabled)`),
        'the explicit draft review to enable the parent handoff');
      await evaluate(`document.querySelector(${JSON.stringify(runParentButton)})?.focus()`);
      await press('Tab', 'Tab', 9, 8);
      const focused = JSON.parse(await evaluate(`JSON.stringify((() => {
        const input = document.querySelector(${JSON.stringify(runParentCheckbox)});
        const style = input ? getComputedStyle(input) : null;
        return { focused: document.activeElement === input, outlineColor: style?.outlineColor, outlineWidth: style?.outlineWidth };
      })())`));
      assert.equal(focused.focused, true, 'keyboard navigation returns to the parent-handoff review checkbox.');
      assert.equal(focused.outlineColor, 'rgb(122, 91, 27)');
      assert.equal(focused.outlineWidth, '3px');
      await evaluate(`(() => {
        window.__echaSynthesisRunRequests = [];
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init = {}) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (url.includes('/tasks/run-next')) window.__echaSynthesisRunRequests.push(JSON.parse(init.body ?? '{}'));
          return originalFetch(input, init);
        };
      })()`);
      await screenshot(join(evidenceDir, production ? 'production-supervisor-synthesis-cdp.png' : 'supervisor-synthesis-cdp.png'));
      await click(runParentButton);
      const parent = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const task = await response.json();
        return task.state === 'verifying' && citationProviderContext.synthesisParentContextSeen ? task : null;
      }, 'the exact parent to receive the reviewed local draft and pause for independent review', 30_000);
      assert.equal(parent.state, 'verifying');
      assert.equal(citationProviderContext.synthesisConflictPreserved, true);
      const runRequest = JSON.parse(await evaluate('JSON.stringify(window.__echaSynthesisRunRequests[0] ?? null)'));
      assert.equal(runRequest.privacy, 'local-only');
      assert.equal(runRequest.taskId, parentTask.id);
      assert.equal(runRequest.workspaceRoot, undefined);
      assert.equal(runRequest.synthesisPacketId, synthesisRecord.packetId);
      const afterHandoff = await (await fetch(`${apiOrigin}/v1/projects/${parentTask.projectId}/tasks/${parentTask.id}/supervisor-runs/${sourceRun.id}/synthesis`, { headers: smokeAuth })).json();
      assert.equal(afterHandoff.record.state, 'consumed');
      assert.deepEqual(afterHandoff.record.draft.unresolvedConflictKeys, ['release.version']);
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log('Successful-run synthesis direct-CDP flow passed: parallel specialist execution, independent child review, local no-tools structured synthesis, source report IDs, preserved conflict, accessible explicit review, exact-parent local handoff, and independent parent review. The provider was a deterministic local test adapter, not production inference.');
      return;
    }
    if (supervisorRecoveryOnly) {
      const taskResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': 'cdp-supervisor-recovery-parent' },
        body: JSON.stringify({ objective: 'Review one failed specialist and independently verify any useful evidence.' })
      });
      assert.equal(taskResponse.status, 201);
      const parentTask = await taskResponse.json();
      const assignmentResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/assignments`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': 'cdp-supervisor-recovery-child' },
        body: JSON.stringify({ specialist: 'research', objective: 'ECHA_RECOVERY_CHILD Return one bounded version report.',
          acceptance: 'Report a candidate version and keep the source support explicit.' })
      });
      assert.equal(assignmentResponse.status, 201);
      const { assignment } = await assignmentResponse.json();
      const assignmentPanel = `.tasks-section .task-card[data-task-id="${parentTask.id}"] .agent-assignments`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(assignmentPanel)}))`), 'recovery parent task in UI');
      await click(`${assignmentPanel} > details > summary`);
      const startButton = `${assignmentPanel} .knowledge-actions button.primary-button`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(startButton)}) && !document.querySelector(${JSON.stringify(startButton)}).disabled)`),
        'enabled local supervisor action before the recovery check');
      await click(startButton);
      const runPath = `/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/supervisor-runs`;
      const sourceRun = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const run = (await response.json()).runs?.[0];
        return run?.state === 'needs-review' && run.children?.[0]?.taskState === 'verifying' ? run : null;
      }, 'specialist report to pause for independent review', 30_000);
      const verificationInput = `${assignmentPanel} .agent-assignment-verification textarea`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(verificationInput)}))`),
        'independent review controls for the child report');
      await type(verificationInput, 'I checked this report and cannot verify its release claim against an independent source.');
      const rejectButton = `${assignmentPanel} .agent-assignment-verification button.text-button.danger`;
      assert.equal(await accessibleName(rejectButton), 'Reject and retry later');
      await click(rejectButton);
      const blockedChild = await waitFor(async () => {
        const [taskResult, runResult] = await Promise.all([
          fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${assignment.childTaskId}`, { headers: smokeAuth }),
          fetch(`${apiOrigin}${runPath}`, { headers: smokeAuth })
        ]);
        if (!taskResult.ok || !runResult.ok) return null;
        const task = await taskResult.json();
        const latest = (await runResult.json()).runs?.find(run => run.id === sourceRun.id);
        return task.state === 'blocked' && latest?.state === 'needs-review' && latest.children?.[0]?.taskState === 'blocked' ? task : null;
      }, 'the reviewed-but-rejected specialist child to become recoverable', 20_000);
      assert.equal(blockedChild.state, 'blocked');
      const assignmentPanelData = await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/assignments`, { headers: smokeAuth })).json();
      assert.equal(assignmentPanelData.assignments[0].results[0].claimState, 'reported');
      await evaluate('window.dispatchEvent(new Event("focus"))');
      const recoveryPanel = `${assignmentPanel} .agent-supervisor-parent-recovery`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(recoveryPanel)})?.textContent.includes('Resume the parent after specialist failure'))`),
        'parent recovery panel after child report and conflict review');
      const reportSummary = `${assignmentPanel} .agent-assignment-result details summary`;
      await click(reportSummary);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(assignmentPanel)})?.textContent.includes('3.2.1')`),
        'specialist evidence visible before the local parent handoff');
      const checkbox = `${recoveryPanel} input[type="checkbox"]`;
      const recoveryButton = `${recoveryPanel} button.primary-button`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(checkbox)}) && document.querySelector(${JSON.stringify(recoveryButton)})?.disabled)`),
        'explicit review confirmation before the handoff');
      assert.match(await evaluate(`document.querySelector(${JSON.stringify(checkbox)})?.labels?.[0]?.textContent?.trim() ?? ''`),
        /I reviewed the child evidence/);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(checkbox)})?.checked`), false);
      await evaluate(`(() => {
        window.__echaRecoveryRunRequests = [];
        const originalFetch = window.fetch.bind(window);
        window.fetch = async (input, init = {}) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (url.includes('/tasks/run-next')) window.__echaRecoveryRunRequests.push(JSON.parse(init.body ?? '{}'));
          return originalFetch(input, init);
        };
      })()`);
      await click(checkbox);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(recoveryButton)}) && !document.querySelector(${JSON.stringify(recoveryButton)}).disabled)`),
        'review confirmation to unlock the parent action');
      assert.equal(await accessibleName(recoveryButton), 'Run parent locally with reviewed reports');
      await click(recoveryButton);
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('[role="status"][aria-live="polite"]'))
        .some(element => element.textContent?.includes('Saving the reviewed recovery packet and starting the parent locally'))`),
        'the accessible parent recovery progress state');
      const resumedParent = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const task = await response.json();
        return task.state === 'verifying' && citationProviderContext.recoveryPacketSeen ? task : null;
      }, 'the exact parent task to consume its packet locally and enter independent review', 30_000);
      assert.equal(resumedParent.state, 'verifying', 'parent recovery must stop for its own independent verification.');
      const recoveryRunRequest = JSON.parse(await evaluate('JSON.stringify(window.__echaRecoveryRunRequests[0] ?? null)'));
      assert.equal(recoveryRunRequest.privacy, 'local-only');
      assert.equal(recoveryRunRequest.taskId, parentTask.id);
      assert.match(recoveryRunRequest.recoveryPacketId, /^[0-9a-f-]{36}$/i);
      assert.equal(citationProviderContext.model, 'echa-supervisor-test-model');
      assert.equal(citationProviderContext.recoveryPacketSeen, true, 'only the local test adapter received the bounded recovery packet.');
      assert.deepEqual(citationProviderContext.toolNames, ['task_recordCompletion']);
      const finalAssignments = await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks/${parentTask.id}/assignments`, { headers: smokeAuth })).json();
      assert.equal(finalAssignments.assignments[0].childTask.state, 'blocked');
      assert.equal(finalAssignments.assignments[0].results[0].claimState, 'reported', 'the selected report remains unverified after the parent run.');
      assert.match(await evaluate(`document.querySelector(${JSON.stringify(assignmentPanel)})?.textContent ?? ''`), /parent still needs independent review/);
      await screenshot(join(evidenceDir, production ? 'production-supervisor-recovery-cdp.png' : 'supervisor-recovery-cdp.png'));
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log('Supervisor parent recovery direct-CDP flow passed: failed child evidence reviewed in the UI, explicit local-only confirmation, fingerprint-bound packet sent only to the exact parent, child claim remains reported, and parent pauses for independent review. The provider was a deterministic local test adapter, not production inference.');
      return;
    }
    if (conversationModesOnly) {
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('#conversation-mode'))`), 'conversation mode selector');
      assert.equal(await evaluate(`document.querySelector('label[for="conversation-mode"]')?.textContent?.trim()`), 'Mode',
        'The selector has a visible, associated label.');
      assert.equal(await evaluate(`document.querySelector('#conversation-mode')?.value`), 'chat');
      assert.equal(await evaluate(`document.querySelector('#conversation-mode-help')?.textContent.includes('General conversation')`), true);
      const unsupportedOptions = await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('#conversation-mode option'), option => ({value:option.value,disabled:option.disabled,text:option.textContent?.trim()})))`);
      assert.deepEqual(JSON.parse(unsupportedOptions).filter(option => ['computer','personal-agent'].includes(option.value)), [
        { value: 'computer', disabled: true, text: 'Computer · unavailable' },
        { value: 'personal-agent', disabled: true, text: 'Personal Agent · unavailable' }
      ], 'Computer and Personal Agent are announced as unavailable rather than simulated.');

      await evaluate(`(() => {
        window.__echaModeRequests = [];
        const nativeFetch = window.fetch.bind(window);
        window.fetch = async (input, init = {}) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          const path = new URL(url, location.href).pathname;
          if (path.startsWith('/v1/')) {
            let body = null;
            try { body = init.body ? JSON.parse(String(init.body)) : null; } catch {}
            window.__echaModeRequests.push({path,method:init.method ?? 'GET',body});
            if (window.__delayEngineeringCreate && path.endsWith('/engineering-task') && init.method === 'POST') {
              window.__delayEngineeringCreate = false;
              await new Promise(resolve => setTimeout(resolve, 3000));
            }
          }
          return nativeFetch(input, init);
        };
      })()`);
      async function chooseModeFromKeyboard(value, arrowDownCount) {
        await click('#conversation-mode');
        await evaluate(`document.querySelector('#conversation-mode')?.focus()`);
        const direction = arrowDownCount < 0 ? 'ArrowUp' : 'ArrowDown';
        const keyCode = arrowDownCount < 0 ? 38 : 40;
        for (let index = 0; index < Math.abs(arrowDownCount); index++) await press(direction, direction, keyCode);
        await press('Enter', 'Enter', 13);
        try {
          await waitFor(async () => await evaluate(`document.querySelector('#conversation-mode')?.value === ${JSON.stringify(value)}`), `${value} mode selected by keyboard`, 5000);
        } catch (error) {
          const state = await evaluate(`JSON.stringify({value:document.querySelector('#conversation-mode')?.value,disabled:document.querySelector('#conversation-mode')?.disabled,focused:document.activeElement?.id,requests:window.__echaModeRequests?.filter(request=>request.path.endsWith('/mode')).slice(-3)})`);
          throw new Error(`${error instanceof Error ? error.message : String(error)}; selector state ${state}`);
        }
      }
      await chooseModeFromKeyboard('research', 2);
      await waitFor(async () => (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations`, { headers: smokeAuth }).then(response => response.json()))
        .conversations.some(conversation => conversation.id === smokeConversation.id && conversation.mode === 'research'), 'Research mode persistence');
      assert.match(await evaluate(`document.querySelector('#conversation-mode-help')?.textContent`),
        /saved project sources.*verified source ranges.*Projects.*configured service.*cloud-assisted project privacy/u,
        'Research mode explains saved-source citations and remote search prerequisites.');

      writeFileSync(knowledgeFile, `The smoke fixture contains ${afterMarker} for the ECHA project library.\n`);
      await replace('#workspace-root', smokeWorkspace);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.knowledge-panel .knowledge-actions .primary-button') && !document.querySelector('.knowledge-panel .knowledge-actions .primary-button').disabled)`), 'research fixture index action');
      await click('.knowledge-panel .knowledge-actions .primary-button');
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes('1 files indexed')`), 'research fixture indexing');
      const researchQuestion = `What does the ECHA project library fixture contain ${afterMarker}?`;
      await type('#message-draft', researchQuestion);
      await click('.send-button');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('article.message.assistant .message-text')).some(node => node.textContent?.includes(${JSON.stringify(afterMarker)}))`),
        'Research mode cited answer');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('article.message.assistant [data-message-citation]'))`), 'Research source citation');
      assert.equal(await evaluate(`document.querySelector('.message.assistant .message-text')?.textContent.includes('[[ECHA-CITATION:')`), false,
        'Citation markers are removed from the visible answer.');
      assert.equal(citationProviderContext.hasFixture && citationProviderContext.hasSourceLabel, true,
        'Only the indexed source and request-local source label reach the deterministic model adapter.');
      const citationButton = 'article.message.assistant [data-message-citation="1"]';
      await click(citationButton);
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-source-preview pre')?.textContent.includes(${JSON.stringify(afterMarker)})`), 'Research citation preview');
      await click('.knowledge-source-preview button');
      await waitFor(async () => await evaluate(`!document.querySelector('.knowledge-source-preview')`), 'Research citation close');

      await chooseModeFromKeyboard('engineering', -1);
      assert.equal(await evaluate(`document.querySelector('#conversation-mode-help')?.textContent.includes('independent verification')`), true,
        'Engineering mode explains approval and independent verification boundaries.');
      assert.equal(await evaluate(`document.querySelector('#message-attachments')?.disabled`), true,
        'Engineering mode prevents unsupported attachment tasks before they can be submitted.');
      await evaluate(`window.__echaModeRequests = []`);
      await type('#message-draft', 'Inspect the ECHA project and report a bounded result.');
      await click('.send-button');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.engineering-task-link'))`), 'linked Engineering task in conversation');
      await waitFor(async () => await evaluate(`window.__echaModeRequests.some(request => request.path.includes('/engineering-task')) && window.__echaModeRequests.some(request => request.path.endsWith('/tasks/run-next'))`),
        'exact Engineering task API flow');
      const abortedProvidersBeforeStop = citationProviderContext.abortedRequests;
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth });
        if (!response.ok) return false;
        const tasks = (await response.json()).tasks;
        return tasks.some(task => task.conversationId === smokeConversation.id && task.objective === 'Inspect the ECHA project and report a bounded result.' && task.state === 'running');
      }, 'Engineering task running state before Stop');
      await waitFor(async () => citationProviderContext.model === 'echa-citation-test-model', 'slow deterministic Engineering provider request');
      assert.equal(await evaluate(`Boolean(document.querySelector('.stop-button'))`), true, 'The running Engineering task exposes the composer Stop control.');
      await click('.stop-button');
      await waitFor(async () => citationProviderContext.abortedRequests > abortedProvidersBeforeStop, 'Engineering provider request cancellation');
      await waitFor(async () => await evaluate(`document.querySelector('.engineering-task-link')?.textContent.includes('cancelled')`), 'cancelled Engineering task state in the conversation');
      const engineeringRequests = JSON.parse(await evaluate(`JSON.stringify(window.__echaModeRequests)`));
      const runRequest = engineeringRequests.find(request => request.path.endsWith('/tasks/run-next'));
      const linkedTaskResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth });
      assert.equal(linkedTaskResponse.status, 200);
      const linkedTasks = (await linkedTaskResponse.json()).tasks.filter(task => task.conversationId === smokeConversation.id && task.sourceMessageId);
      assert.ok(linkedTasks.length > 0, 'The saved user message is linked to a durable project task.');
      assert.equal(runRequest.body.taskId, linkedTasks[0].id, 'The UI targets the task linked to this exact user message.');
      assert.equal(linkedTasks[0].state, 'cancelled', 'Stop cancels the durable task through the server-side inference signal.');
      assert.equal(engineeringRequests.some(request => request.path === '/v1/chat/stream'), false,
        'Engineering requests do not use the conversational chat endpoint.');
      assert.equal(await evaluate(`document.querySelector('.engineering-task-link')?.textContent.includes(${JSON.stringify(linkedTasks[0].state)})`), true,
        'The conversation shows the durable task state returned by the backend.');
      assert.notEqual(linkedTasks[0].state, 'completed', 'A cancelled task cannot be presented as independently verified.');

      const editedObjective = 'Inspect the ECHA project and report the result from an edited Engineering branch.';
      await evaluate(`window.__echaModeRequests = []`);
      await click('article.message.user button[aria-label^="Edit message:"]');
      await waitSelector('textarea[aria-label="Edit message content"]');
      await replace('textarea[aria-label="Edit message content"]', editedObjective);
      await click('.message-edit-form button[type="submit"]');
      await waitFor(async () => await evaluate(`window.__echaModeRequests.some(request => request.path.includes('/messages/') && request.path.endsWith('/engineering-task'))`),
        'Engineering edit branch task linkage');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth });
        if (!response.ok) return false;
        const tasks = (await response.json()).tasks;
        return tasks.some(task => task.objective === editedObjective && task.conversationId !== smokeConversation.id && task.state === 'running');
      }, 'edited Engineering branch running state');
      const editedProviderAbortsBeforeStop = citationProviderContext.abortedRequests;
      await waitFor(async () => citationProviderContext.model === 'echa-citation-test-model', 'edited Engineering branch provider request');
      assert.equal(await evaluate(`Boolean(document.querySelector('.stop-button'))`), true, 'Editing in Engineering mode exposes the same Stop control.');
      await click('.stop-button');
      await waitFor(async () => citationProviderContext.abortedRequests > editedProviderAbortsBeforeStop, 'edited Engineering provider cancellation');
      await waitFor(async () => await evaluate(`document.querySelector('.engineering-task-link')?.textContent.includes('cancelled')`), 'edited Engineering task cancelled state');
      const editedRequests = JSON.parse(await evaluate(`JSON.stringify(window.__echaModeRequests)`));
      const editedRunRequest = editedRequests.find(request => request.path.endsWith('/tasks/run-next'));
      assert.ok(editedRequests.some(request => request.path.includes('/messages/') && request.path.endsWith('/engineering-task')),
        'Editing a user turn creates a durable task in the inherited Engineering branch.');
      assert.ok(editedRunRequest, 'The edited branch runs through the Engineering task endpoint.');
      assert.equal(editedRequests.some(request => request.path === '/v1/chat/stream' || request.path === '/v1/chat'), false,
        'Engineering edit regeneration does not fall through to conversational chat endpoints.');
      const editedTasksResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth });
      assert.equal(editedTasksResponse.status, 200);
      const editedTask = (await editedTasksResponse.json()).tasks.find(task => task.objective === editedObjective);
      assert.ok(editedTask, 'The edited request is present as a durable task.');
      assert.equal(editedRunRequest.body.taskId, editedTask.id, 'The edited branch runs only its linked task.');
      assert.equal(editedTask.state, 'cancelled', 'Stop cancels the edited Engineering task server-side.');

      const stoppedDuringCreateObjective = 'Stop while the Engineering task link is still being created.';
      await evaluate(`(() => { window.__delayEngineeringCreate = true; window.__echaModeRequests = []; })()`);
      await type('#message-draft', stoppedDuringCreateObjective);
      await click('.send-button');
      await waitFor(async () => await evaluate(`window.__delayEngineeringCreate === false && window.__echaModeRequests.some(request => request.path.endsWith('/engineering-task'))`),
        'delayed Engineering task creation request');
      assert.equal(await evaluate(`Boolean(document.querySelector('.stop-button'))`), true, 'Stop remains available while the linked task is being created.');
      await click('.stop-button');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth });
        if (!response.ok) return false;
        return (await response.json()).tasks.some(task => task.objective === stoppedDuringCreateObjective && task.state === 'cancelled');
      }, 'durable cancellation reconciliation after stopping task creation');
      const creationRequests = JSON.parse(await evaluate(`JSON.stringify(window.__echaModeRequests)`));
      assert.equal(creationRequests.some(request => request.path.endsWith('/tasks/run-next')), false,
        'A Stop during task creation does not start inference.');
      const reconciledTasksResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/tasks`, { headers: smokeAuth });
      assert.equal(reconciledTasksResponse.status, 200);
      const reconciledTask = (await reconciledTasksResponse.json()).tasks.find(task => task.objective === stoppedDuringCreateObjective);
      assert.ok(reconciledTask, 'The interrupted create request is reconciled to an idempotent durable task link.');
      assert.equal(reconciledTask.state, 'cancelled', 'Stop leaves no queued Engineering task behind.');

      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await ensureChatWorkspace();
      await click(`.conversation-item[data-conversation-id="${smokeConversation.id}"]`);
      await waitFor(async () => await evaluate(`document.querySelector('#conversation-mode')?.value === 'engineering'`), 'Engineering mode reload persistence');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 1, mobile: true });
      const mobileModeLayout = JSON.parse(await evaluate(`JSON.stringify({width:document.querySelector('#conversation-mode')?.getBoundingClientRect().width,right:document.querySelector('#conversation-mode')?.getBoundingClientRect().right,viewport:innerWidth})`));
      assert.ok(mobileModeLayout.width > 0 && mobileModeLayout.right <= mobileModeLayout.viewport,
        'The mode selector remains visible inside the mobile viewport.');
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log('Conversation modes CDP flow passed: keyboard selection with persisted Research and Engineering modes, indexed-source Research citations, exact linked Engineering task execution, Engineering edit-branch task execution, Stop during inference and task creation, explicit unavailable modes, reload, and mobile composer visibility. Deterministic adapter; no production inference.');
      return;
    }
    if (reasoningControlsOnly) {
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('#model-select option[value*="echa-reasoning-test-model"]')) && Boolean(document.querySelector('#reasoning-effort'))`),
        'advertised model reasoning controls');
      const initialReasoning = JSON.parse(await evaluate(`JSON.stringify({
        privacy: document.querySelector('.segmented button.active')?.textContent?.trim(),
        label: document.querySelector('label[for="reasoning-effort"]')?.textContent?.trim(),
        choices: Array.from(document.querySelectorAll('#reasoning-effort option'), option => [option.value, option.textContent?.trim()]),
        localModels: Array.from(document.querySelectorAll('#model-select option'), option => option.textContent?.trim())
      })`));
      assert.equal(initialReasoning.privacy, 'Local only', 'The control follows the existing local-only privacy selection.');
      assert.equal(initialReasoning.label, 'Reasoning effort', 'The select has a visible accessible label.');
      assert.deepEqual(initialReasoning.choices, [
        ['automatic', 'Automatic · provider default'], ['low', 'Low'], ['high', 'High']
      ], 'Only the explicit provider-advertised choices are rendered, plus the automatic default.');
      assert.ok(initialReasoning.localModels.some(label => label.includes('echa-automatic-test-model')),
        'The fixture includes a model whose catalog omits reasoning effort metadata.');
      assert.ok(initialReasoning.localModels.some(label => label.includes('echa-legacy-test-model')),
        'A legacy model with unknown capabilities remains selectable.');
      assert.ok(!initialReasoning.localModels.some(label => label.includes('echa-non-chat-test-model')),
        'An explicitly advertised model without chat capability is omitted from the selectable list.');

      await evaluate(`document.querySelector('#model-select')?.focus()`);
      await press('ArrowDown', 'ArrowDown', 40);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.value.includes('echa-automatic-test-model') && !document.querySelector('#reasoning-effort')`),
        'automatic-only model selection');
      assert.equal(await evaluate(`document.querySelector('.reasoning-effort-status')?.textContent.includes('Reasoning effort is automatic')`), true,
        'A model without enumerated metadata clearly reports automatic effort and offers no manual select.');
      await type('#message-draft', 'Automatic reasoning effort UI verification');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('article.message.assistant .message-text')).some(node => node.textContent?.includes('Deterministic citation test provider response'))`),
        'automatic reasoning test response');
      await waitFor(() => citationProviderContext.model === 'echa-automatic-test-model', 'automatic-only model at local test adapter');
      assert.equal(citationProviderContext.reasoningEffort, null,
        'Automatic mode omits reasoningEffort so the provider keeps its default.');
      await evaluate(`document.querySelector('#model-select')?.focus()`);
      await press('Home', 'Home', 36);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.value.includes('echa-reasoning-test-model') && Boolean(document.querySelector('#reasoning-effort'))`),
        'return to explicitly capable model');
      await evaluate(`document.querySelector('#reasoning-effort')?.focus()`);
      await press('End', 'End', 35);
      await waitFor(async () => await evaluate(`document.querySelector('#reasoning-effort')?.value === 'high'`), 'keyboard-selected high reasoning effort');
      assert.equal(await evaluate(`document.activeElement?.id === 'reasoning-effort'`), true,
        'The reasoning effort control is keyboard focusable.');

      await type('#message-draft', 'Reasoning effort UI verification');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('article.message.assistant .message-text')).some(node => node.textContent?.includes('Deterministic citation test provider response'))`),
        'deterministic reasoning test response');
      await waitFor(() => citationProviderContext.reasoningEffort === 'high', 'chosen reasoning effort at local test adapter');
      assert.equal(citationProviderContext.model, 'echa-reasoning-test-model');
      assert.equal(citationProviderContext.reasoningEffort, 'high',
        'The selected advertised value reaches the local deterministic adapter. This verifies UI/API wiring only, not live inference.');
      assert.equal(citationProviderContext.hasFixture, false);
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log('Model reasoning controls CDP flow passed: explicit advertised choices, automatic-only fallback, keyboard selection and exact request forwarding to the local deterministic test adapter. This is UI/API verification, not live inference.');
      return;
    }
    if (feedbackOnly) {
      const messagesUrl = `${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages`;
      const seeded = await fetch(messagesUrl, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ role: 'assistant', content: 'A saved response for feedback controls.' })
      });
      assert.equal(seeded.status, 201, 'The feedback flow uses a durable assistant-message fixture, without model inference.');
      const seededMessage = await seeded.json();
      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await ensureChatWorkspace();
      await waitFor(async () => await evaluate(`(() => {
        const item = document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]');
        if (!item) return false;
        item.click();
        return true;
      })()`), 'open persisted feedback conversation');
      const positiveButton = 'article.message.assistant button[data-message-feedback="positive"]';
      const negativeButton = 'article.message.assistant button[data-message-feedback="negative"]';
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(positiveButton)}) && document.querySelector(${JSON.stringify(negativeButton)}))`),
        'accessible persisted-message feedback controls');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(positiveButton)})?.getAttribute('aria-pressed')`), 'false');
      await evaluate(`document.querySelector(${JSON.stringify(positiveButton)})?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(positiveButton)})`), true,
        'Helpful feedback is keyboard focusable.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(positiveButton)})?.getAttribute('aria-pressed') === 'true' && document.querySelector('.message-feedback-status')?.textContent.includes('Feedback saved')`),
        'positive feedback save status');
      let messagePage = await fetch(`${messagesUrl}?limit=50`, { headers: smokeAuth });
      assert.equal(messagePage.status, 200);
      let feedbackMessage = (await messagePage.json()).messages.find(message => message.id === seededMessage.id);
      assert.equal(feedbackMessage.feedback?.rating, 'positive', 'The saved vote appears in reloaded message state.');
      assert.ok(Number.isFinite(Date.parse(feedbackMessage.feedback.updatedAt)));

      await evaluate(`document.querySelector(${JSON.stringify(negativeButton)})?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(negativeButton)})`), true,
        'Not helpful feedback is keyboard focusable.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(positiveButton)})?.getAttribute('aria-pressed') === 'false' && document.querySelector(${JSON.stringify(negativeButton)})?.getAttribute('aria-pressed') === 'true'`),
        'feedback rating change');
      messagePage = await fetch(`${messagesUrl}?limit=50`, { headers: smokeAuth });
      feedbackMessage = (await messagePage.json()).messages.find(message => message.id === seededMessage.id);
      assert.equal(feedbackMessage.feedback?.rating, 'negative', 'Changing the vote persists only the new rating.');

      await evaluate(`document.querySelector(${JSON.stringify(negativeButton)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(positiveButton)})?.getAttribute('aria-pressed') === 'false' && document.querySelector(${JSON.stringify(negativeButton)})?.getAttribute('aria-pressed') === 'false' && document.querySelector('.message-feedback-status')?.textContent.includes('Feedback removed')`),
        'feedback clear status');
      messagePage = await fetch(`${messagesUrl}?limit=50`, { headers: smokeAuth });
      feedbackMessage = (await messagePage.json()).messages.find(message => message.id === seededMessage.id);
      assert.equal(feedbackMessage.feedback, undefined, 'Clearing a vote removes it from the persisted message summary.');

      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await ensureChatWorkspace();
      await waitFor(async () => await evaluate(`(() => {
        const item = document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]');
        if (!item) return false;
        item.click();
        return true;
      })()`), 'reload feedback message');
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(positiveButton)})?.getAttribute('aria-pressed') === 'false' && document.querySelector(${JSON.stringify(negativeButton)})?.getAttribute('aria-pressed') === 'false'`),
        'cleared feedback after reload');
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log('Feedback-only CDP flow passed: persisted assistant vote, change, clear, message reload, aria-pressed states, keyboard activation, and focusability. This verifies UI/API behavior without model inference.');
      return;
    }
    if (browserScreenshotOnly) {
      const chatModelValue = JSON.stringify(['ollama', 'qwen2.5:3b']);
      await waitFor(async () => await evaluate(`Boolean(Array.from(document.querySelectorAll('#model-select option')).some(option => option.value === ${JSON.stringify(chatModelValue)}))`),
        'actual local tool-capable qwen2.5:3b model');
      await evaluate(`(() => { const select=document.querySelector('#model-select'); select.value=${JSON.stringify(chatModelValue)}; select.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#model-select')?.value === ${JSON.stringify(chatModelValue)}`), 'selected local browser-task model');

      let pageRequests = 0;
      const page = '<!doctype html><html><head><meta charset="utf-8"><title>Local color fixture</title></head><body style="margin:24px;font:20px sans-serif;background:#f7f7fa"><main><h1>Visual card test</h1><p>The colored panel below has no text label.</p><canvas width="720" height="320" style="width:720px;height:320px"></canvas><script>const c=document.querySelector("canvas").getContext("2d");c.fillStyle="#6f35c4";c.fillRect(30,30,660,260)</script></main></body></html>';
      const fixtureServer = createHttpServer((request, response) => {
        if (request.url === '/') pageRequests++;
        response.writeHead(request.url === '/' ? 200 : 204, request.url === '/' ? { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } : {});
        response.end(request.url === '/' ? page : undefined);
      });
      const fixturePort = await listenHttp(fixtureServer);
      localServers.push(fixtureServer);
      const pageUrl = `http://127.0.0.1:${fixturePort}/`;
      const taskHeaders = { ...smokeAuth, 'content-type': 'application/json' };
      await click('#workspace-tasks');
      await waitSelector('#tasks-workspace-title');
      const objective = 'Use browser_analyzeScreenshotLocally to inspect the large unlabeled rectangle’s pixel color and position. Call task_recordCompletion with one concise evidence sentence stating both; omit claims. Do not use placeholders, infer color from text, or ask me to confirm.';
      await type('#new-task-objective', objective);
      await click('.tasks-create-card button[type="submit"]');
      const task = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProject.id)}/tasks`, { headers: smokeAuth });
        if (!response.ok) return null;
        return (await response.json()).tasks?.find(item => item.objective === objective) ?? null;
      }, 'task created through the production Tasks workspace');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.tasks-list-item[data-task-id="${task.id}"]'))`),
        'new task rendered in the project task list');
      await click(`.tasks-list-item[data-task-id="${task.id}"]`);
      await waitFor(async () => await evaluate(`document.querySelector('#selected-task-title')?.textContent === ${JSON.stringify(objective)}`),
        'new task selected for local browser review');
      await type('#task-local-browser-url', pageUrl);
      const checkbox = '#task-browser-screenshot-consent';
      assert.equal(await evaluate(`Boolean(document.querySelector('label[for="task-browser-screenshot-consent"]') &&
        document.querySelector(${JSON.stringify(checkbox)})?.checked === false)`), true,
        'Screenshot consent is visible, accessible and off by default.');
      const consentHelp = await evaluate(`document.querySelector('#task-browser-screenshot-consent-help')?.textContent ?? ''`);
      assert.match(consentHelp, /visible page image.*to Ollama on this computer/i);
      assert.match(consentHelp, /review the page first/i);
      assert.match(consentHelp, /passwords, access codes, payment details, or other sensitive information/i);
      assert.match(consentHelp, /not saved in ECHA/i);
      assert.match(consentHelp, /never sent to a cloud model/i);
      await click(checkbox);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(checkbox)})?.checked`), true,
        'The user explicitly enables screenshot analysis for this exact page run.');
      assert.equal(await evaluate(`document.querySelector('.tasks-browser-access > button')?.textContent?.trim()`), 'Run with local screenshot analysis');
      await click('.tasks-browser-access > button');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(checkbox)})?.checked`), false,
        'Screenshot consent is consumed when this exact run starts.');
      const completedTask = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProject.id)}/tasks/${encodeURIComponent(task.id)}`, { headers: smokeAuth });
        if (!response.ok) return null;
        const current = await response.json();
        return ['verifying', 'failed', 'blocked', 'cancelled'].includes(current.state) ? current : null;
      }, 'actual local screenshot-analysis task outcome', 180_000).catch(async error => {
        const browserState = await evaluate(`JSON.stringify({notice:document.querySelector('[role="status"]')?.textContent,
          alert:document.querySelector('[role="alert"]')?.textContent,task:document.querySelector('.tasks-detail-panel')?.innerText.slice(0,1000)})`).catch(() => 'browser state unavailable');
        throw new Error(`${error instanceof Error ? error.message : String(error)}; screenshot task UI=${browserState}`);
      });
      assert.equal(completedTask.state, 'verifying', completedTask.evidence ?? 'The screenshot task did not reach review.');
      assert.match(completedTask.evidence ?? '', /purple|violet/iu,
        'Actual local vision inference identifies the rectangle color from pixels.');
      assert.match(completedTask.evidence ?? '', /center|middle|central|below|above|upper|lower|left|right|wide|large/iu,
        'The visual report also describes the rectangle position or size.');
      assert.equal(pageRequests, 1, 'The exact user-approved local test page was opened once.');
      const recent = await fetch(`${apiOrigin}/v1/projects/${encodeURIComponent(smokeProject.id)}/events/recent?limit=100`, { headers: smokeAuth });
      assert.equal(recent.status, 200);
      const recentEvents = await recent.json();
      const screenshotEvents = recentEvents.events.filter(event => event.payload?.taskId === task.id && event.type.startsWith('browser.screenshot-'));
      assert.deepEqual(screenshotEvents.map(event => [event.type, event.payload?.outcome]), [
        ['browser.screenshot-consent', 'granted'], ['browser.screenshot-captured', 'succeeded'], ['browser.screenshot-analysis', 'succeeded']
      ]);
      assert.doesNotMatch(JSON.stringify(screenshotEvents), /iVBORw0KGgo|Local color fixture|colored panel/iu,
        'Durable activity stores only the approved status and outcome.');
      const db = new DatabaseSync(join(temp, 'echa.db'));
      try {
        const effect = db.prepare("SELECT state,result FROM tool_effects WHERE task_id=? AND tool_id='browser.analyzeScreenshotLocally'").get(task.id);
        assert.equal(effect?.state, 'succeeded');
        assert.equal(effect?.result, '{"redacted":true}', 'The screenshot analysis result is suppressed from the effect journal.');
      } finally { db.close(); }
      assert.deepEqual(imageVisionExternalRequests, [], 'The UI browser made no request outside the local ECHA app origin.');
      await click('#workspace-activity');
      await waitSelector('#activity-center-title');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-task-list li')).some(item =>
        item.textContent.includes(${JSON.stringify(objective)}) && item.querySelector('.activity-task-status')?.textContent?.includes('Needs review'))`),
        'Activity refreshes the completed local task to its needs-review state');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.activity-event')).some(item =>
        item.dataset.taskId === ${JSON.stringify(task.id)} && item.textContent.includes('Local screenshot analysis finished') && item.querySelector('.activity-event-link'))`),
        'Activity displays the real screenshot analysis event and links it to its task');
      await screenshot(join(evidenceDir, 'production-browser-screenshot-analysis-cdp.png'));
      assert.deepEqual(runtimeIssues, [], `Browser reported ${runtimeIssues.join(', ') || 'no runtime errors'}.`);
      console.log(`Browser screenshot production direct-CDP passed through the actual Tasks and Activity UI, authenticated API, native Harness, isolated Chromium capture, and live local Ollama vision inference: default-off one-run consent, one-use local screenshot, no saved image bytes, redacted effect/event records, and human review required. The verified visual report was: ${String(completedTask.evidence).slice(0, 160)}`);
      return;
    }

    if (imageVisionOnly) {
      const modelValue = JSON.stringify(['ollama', 'qwen3-vl:2b']);
      await waitFor(async () => await evaluate(`Boolean(Array.from(document.querySelectorAll('#model-select option')).find(option => option.value === ${JSON.stringify(modelValue)} && option.textContent.includes('Vision verified')))`),
        'live loopback vision capability in the model selector');
      await evaluate(`(() => {
        const select = document.querySelector('#model-select');
        select.value = ${JSON.stringify(modelValue)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      const attachmentPath = join(smokeWorkspace, 'local-vision-fixture.png');
      writeFileSync(attachmentPath, imageAttachmentBytes);
      await setFile('#message-attachments', attachmentPath);
      await waitFor(async () => await evaluate(`document.querySelector('.attachment-staging .attachment-image-disclosure')?.textContent.includes('Image understanding is available through qwen3-vl:2b') === true`),
        'explicit local-only image privacy disclosure');
      await replace('#message-draft', 'Describe the color of the centered circle, the background, and the small triangle.');
      assert.equal(await evaluate(`document.querySelector('.send-button')?.disabled`), false,
        'The real vision request is available after selecting a live verified local model.');
      await click('.send-button');
      const visualAnswerExpression = "Array.from(document.querySelectorAll('article.message.assistant .message-text')).at(-1)?.textContent ?? ''";
      await waitFor(async () => await evaluate(`(() => {
        const answer = (${visualAnswerExpression}).toLowerCase();
        return /red/.test(answer) && /blue/.test(answer) && /yellow/.test(answer);
      })()`), 'actual local image understanding response', 180_000).catch(async error => {
        const state = await evaluate(`JSON.stringify({
          messages: Array.from(document.querySelectorAll('article.message'), article => article.innerText.slice(0, 400)),
          alerts: Array.from(document.querySelectorAll('[role="alert"]'), node => node.textContent?.slice(0, 240)),
          disclosure: document.querySelector('.attachment-image-disclosure')?.textContent,
          model: document.querySelector('#model-select')?.selectedOptions[0]?.textContent
        })`).catch(() => 'browser state unavailable');
        throw new Error(`${error instanceof Error ? error.message : String(error)}; local vision browser state=${state}`);
      });
      const answer = await evaluate(visualAnswerExpression);
      assert.match(answer.toLowerCase(), /red/);
      assert.match(answer.toLowerCase(), /blue/);
      assert.match(answer.toLowerCase(), /yellow/);
      assert.deepEqual(imageVisionExternalRequests, [],
        'The local-only vision browser flow made no request to an external origin.');
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      await screenshot(join(evidenceDir, 'local-image-vision-cdp.png'));
      console.log(`Image vision production direct-CDP passed with actual loopback Ollama qwen3-vl:2b inference: live /api/show capability selection, explicit pixel-local privacy disclosure, authenticated image attachment and OCR, streaming visual identification (${answer.slice(0, 180)}), and no external browser requests. This single generated-shape fixture does not establish general model quality or performance.`);
      return;
    }
    if (generativeUiOnly) {
      const validBlock = {
        schemaVersion: 1,
        components: [
          { type: 'text', id: 'intro', text: 'Interactive results are reviewable and stay in this conversation.' },
          { type: 'chart', id: 'chart', title: 'Weekly work', chartType: 'bar', labels: ['Mon', 'Tue'], series: [{ name: 'Tasks', values: [2, 4] }] },
          { type: 'diagram', id: 'diagram', title: 'Safe flow', nodes: [{ id: 'input', label: 'Input' }, { id: 'review', label: 'Review' }], edges: [{ from: 'input', to: 'review', label: 'User confirmed' }] },
          { type: 'progress', id: 'progress', label: 'Review progress', current: 2, total: 4 },
          { type: 'calculator', id: 'calculator', title: 'Budget calculator', left: 2, right: 3, operation: 'add', actionId: 'echa.calculator.evaluate' },
          { type: 'calculator', id: 'divide', title: 'Division check', left: 8, right: 0, operation: 'divide', actionId: 'echa.calculator.evaluate' },
          { type: 'form', id: 'request', title: 'Project brief', fields: [
            { type: 'input', id: 'goal', label: 'Goal', required: true, maxLength: 100 },
            { type: 'number', id: 'weeks', label: 'Weeks', required: true, min: 1, max: 52 },
            { type: 'select', id: 'priority', label: 'Priority', required: true, options: [{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }] },
            { type: 'checkbox', id: 'review', label: 'Include a review step', defaultChecked: true },
            { type: 'slider', id: 'budget', label: 'Effort level', min: 1, max: 5, step: 1, defaultValue: 3 }
          ], submitActionId: 'echa.chat.prefill' },
          { type: 'button', id: 'quick', label: 'Use quick prompt', payload: 'Review this saved response.', actionId: 'echa.chat.prefill' },
          { type: 'preview', id: 'preview', title: 'Safe text preview', format: 'text', content: '<script>remains text</script>' },
          { type: 'gallery', id: 'gallery', title: 'Options', items: [{ title: 'Plan', description: 'A concise option.' }, { title: 'Review', description: 'A second option.' }] },
          { type: 'comparison', id: 'comparison', title: 'Compare plans', columns: ['Basic', 'Extended'], rows: [{ label: 'Duration', values: ['2 weeks', '4 weeks'] }] },
          { type: 'card', id: 'card', title: 'Review before sending', body: 'Generated content does not run until you choose an action.' },
          { type: 'table', id: 'table', title: 'Inputs', columns: ['Field', 'Value'], rows: [['Status', 'Ready']] },
          { type: 'text', id: 'script-text', text: '<script>window.__echaGenerativeScriptRan=true</script>' },
          { type: 'html-app', id: 'sandbox-app', title: 'Local mini app', height: 360,
            html: '<main><h4>Local mini app</h4><label for="app-value">App value</label><input id="app-value" value="fixture value"><button id="prepare-result" type="button">Prepare app result</button><output id="app-result" aria-live="polite"></output><script>(function(){document.documentElement.setAttribute("data-echa-sandbox-started","true");document.getElementById("prepare-result").addEventListener("click",function(){var result="Prepared " + document.getElementById("app-value").value;document.getElementById("app-result").textContent=result;parent.postMessage({type:"echa-app:prefill",payload:"APP_MUST_NOT_REPLACE_HOST_DRAFT"},"*");});})();</script></main>' }
        ]
      };
      const invalidBlocks = [
        { schemaVersion: 1, components: [{ type: 'html', id: 'bad', html: '<script>window.__echaGenerativeScriptRan=true</script>' }] },
        { schemaVersion: 1, components: [{ type: 'button', id: 'bad-action', label: 'Run', payload: 'x', actionId: 'echa.shell.execute' }] }
      ];
      const fixtures = [
        `Safe interactive response.\n\n\`\`\`echa-ui+json\n${JSON.stringify(validBlock)}\n\`\`\``,
        ...invalidBlocks.map(block => `Unsupported response fixture.\n\n\`\`\`echa-ui+json\n${JSON.stringify(block)}\n\`\`\``)
      ];
      for (const content of fixtures) {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages`, {
          method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
          body: JSON.stringify({ role: 'assistant', content })
        });
        assert.equal(response.status, 201, 'The direct-CDP fixture is persisted through the scoped ECHA message API; no inference is performed.');
      }
      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token'); await type('#api-token', token); await click('.unlock-card .primary-button'); await waitSelector('.sidebar');
      await ensureChatWorkspace();
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]'))`),
        'generative UI fixture conversation');
      await click(`.conversation-item[data-conversation-id="${smokeConversation.id}"]`);
      await waitFor(async () => await evaluate(`document.querySelectorAll('.generative-ui[data-generative-ui-version="1"]').length === 1 &&
        document.querySelectorAll('.generative-ui-fallback').length === 2`), 'validated component tree and inert invalid fallbacks');
      assert.equal(await evaluate(`Boolean(document.querySelector('.generative-ui-chart svg[role="img"]') && document.querySelector('.generative-ui-diagram-edges') &&
        document.querySelector('.generative-ui-progress progress') && document.querySelector('.generative-ui-preview pre') &&
        document.querySelector('.generative-ui-gallery') && document.querySelector('.generative-ui-table-wrap table') &&
        document.querySelector('.generative-ui-component[data-component-type="comparison"] table'))`), true,
      'Text, cards, tables, accessible charts/diagrams/progress, controls, safe preview, gallery, calculator and comparison primitives render.');
      assert.equal(await evaluate(`document.querySelectorAll('.generative-ui-fallback').length`), 2,
        'Unknown components and unknown action IDs reject the entire block instead of partially rendering it.');
      const rejectedFallbacks = await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('.message.assistant .generative-ui-fallback'), node => node.textContent))`);
      assert.ok(JSON.parse(rejectedFallbacks).some(text => text.includes('echa.shell.execute')),
        `Rejected component JSON remains visible as escaped, inert text for accessible recovery: ${rejectedFallbacks}`);
      assert.equal(await evaluate(`Boolean(document.querySelector('.message.assistant script, .message.assistant iframe, .message.assistant [onerror], .message.assistant [onclick]'))`), false,
        'Model-supplied scripts and event-handler attributes never become active DOM.');

      await click('.generative-ui-button-wrap button');
      await waitFor(async () => await evaluate(`document.querySelector('#message-draft')?.value === 'Review this saved response.'`),
        'allowlisted button action prepares a draft without sending it');

      const calculator = '.generative-ui-component[data-component-id="calculator"] .generative-ui-calculator';
      const leftInput = `${calculator} .generative-ui-calculator-fields .generative-ui-field:first-child input`;
      const rightInput = `${calculator} .generative-ui-calculator-fields .generative-ui-field:nth-child(3) input`;
      await replace(leftInput, ''); await replace(rightInput, '5');
      const calculatorInputs = await evaluate(`JSON.stringify([document.querySelector(${JSON.stringify(leftInput)})?.value,
        document.querySelector(${JSON.stringify(rightInput)})?.value])`);
      assert.deepEqual(JSON.parse(calculatorInputs), ['', '5'], `The browser entered the blank operand and replacement value: ${calculatorInputs}`);
      const calculate = `${calculator} button`;
      const calculatorStatus = `${calculator} [role="status"]`;
      const calculatorError = `${calculator} [role="alert"]`;
      await click(calculate);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(calculatorError)})?.textContent`), 'Enter both values before calculating.',
        'Blank calculator operands are rejected instead of silently becoming zero.');
      await replace(leftInput, '7');
      await evaluate(`document.querySelector(${JSON.stringify(calculate)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(calculatorStatus)})?.textContent.includes('Result: 12')`),
        'keyboard-operated local calculator result').catch(async error => {
        const state = await evaluate(`JSON.stringify({ html:document.querySelector(${JSON.stringify(calculator)})?.outerHTML,
          left:document.querySelector(${JSON.stringify(leftInput)})?.value, right:document.querySelector(${JSON.stringify(rightInput)})?.value,
          active:document.activeElement?.outerHTML?.slice(0,180) })`);
        throw new Error(`${error.message}; calculator=${state}`);
      });
      const division = '.generative-ui-component[data-component-id="divide"] .generative-ui-calculator';
      await click(`${division} button`);
      const divisionError = `${division} [role="alert"]`;
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(divisionError)})?.textContent`), 'Division by zero is undefined.',
        'The calculator rejects division by zero with an accessible error.');

      const form = '.generative-ui-form[aria-label="Project brief"]';
      const goal = `${form} input[type="text"]`;
      const submit = `${form} button[type="submit"]`;
      const formStatus = `${form} [role="status"]`;
      await click(submit);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(goal)})?.getAttribute('aria-invalid') === 'true' &&
        document.querySelector(${JSON.stringify(formStatus)})?.textContent.includes('Check the highlighted fields')`), 'required-field validation');
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(goal)})`), true,
        'Invalid form submission moves focus to the first invalid field.');
      await replace(goal, 'Build a weekly planning review');
      await replace(`${form} input[type="number"]`, '4');
      await evaluate(`(() => { const select = document.querySelector(${JSON.stringify(`${form} select`)}); select.value = 'urgent'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      const checkbox = `${form} input[type="checkbox"]`;
      await evaluate(`document.querySelector(${JSON.stringify(checkbox)})?.click()`);
      const range = `${form} input[type="range"]`;
      await evaluate(`(() => { const slider = document.querySelector(${JSON.stringify(range)}); slider.value = '4'; slider.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await evaluate(`document.querySelector(${JSON.stringify(submit)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('#message-draft')?.value.includes('Build a weekly planning review') &&
        document.querySelector('#message-draft')?.value.includes('Priority: Urgent') && document.querySelector('#message-draft')?.value.includes('Weeks: 4')`),
      'validated form values routed into composer for user review');
      await waitFor(async () => await evaluate(`document.activeElement === document.querySelector('#message-draft')`), 'focus on the prepared form draft');
      assert.equal(await evaluate(`document.activeElement === document.querySelector('#message-draft')`), true,
        'Using a generated form focuses the composer and requires a separate user send action.');
      assert.equal(await evaluate(`document.querySelector('.send-button')?.disabled`), false,
        'The user may review and choose whether to send the prepared message.');
      assert.equal((await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages?limit=50`, { headers: smokeAuth })).json()).messages
        .some(message => message.role === 'user' && message.content.includes('Build a weekly planning review')), false,
      'Form interaction does not send or persist a user message automatically.');

      assert.equal(sandboxHtmlAppRequests.length, 0, 'Generated HTML is not posted to the isolated app endpoint until the user explicitly launches it.');
      const originalDraft = await evaluate(`document.querySelector('#message-draft')?.value ?? ''`);
      const originalConversationPath = await evaluate('location.pathname');
      const appFrameSelector = '.generative-ui-component[data-component-id="sandbox-app"] iframe';
      assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(appFrameSelector)}))`), false,
        'No executable frame is created before the user chooses Run isolated app.');
      const launchButton = '.generative-ui-component[data-component-id="sandbox-app"] .generative-ui-html-app-launch';
      assert.equal(await evaluate(`Boolean(document.querySelector(${JSON.stringify(launchButton)}) &&
        !document.querySelector(${JSON.stringify(launchButton)}).disabled &&
        document.querySelector(${JSON.stringify(launchButton)}).textContent.trim() === 'Run isolated app')`), true,
      'The app is explicitly user-launched through a named, enabled button.');
      const appWarning = await evaluate(`document.querySelector('.generative-ui-component[data-component-id="sandbox-app"] .generative-ui-html-app-description')?.textContent ?? ''`);
      assert.match(appWarning, /can navigate away from ECHA/);
      assert.match(appWarning, /do not enter secrets or personal data/i);

      await click(launchButton);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(appFrameSelector)})?.contentWindow &&
        document.querySelector(${JSON.stringify(appFrameSelector)}).title === 'Local mini app')`),
        'explicitly launched sandbox app iframe');
      const appDescriptionState = JSON.parse(await evaluate(`(() => {
        const frame = document.querySelector(${JSON.stringify(appFrameSelector)});
        const description = frame?.getAttribute('aria-describedby');
        return JSON.stringify({ title: frame?.title, described: Boolean(description && document.getElementById(description)),
          sandbox: frame?.getAttribute('sandbox'), hasSrcdoc: frame?.hasAttribute('srcdoc'), sameOrigin: frame ? new URL(frame.src).origin === location.origin : false,
          appPath: frame ? /^\\/sandbox-apps\\/[A-Za-z0-9_-]{43}$/.test(new URL(frame.src).pathname) : false });
      })()`));
      assert.equal(appDescriptionState.title, 'Local mini app');
      assert.equal(appDescriptionState.described, true, 'The frame has a text description associated with its accessible title.');
      assert.equal(appDescriptionState.hasSrcdoc, false, 'Generated app code is not placed in the parent document as srcdoc.');
      assert.equal(appDescriptionState.sandbox, 'allow-scripts', 'The frame grants script execution only; it omits same-origin, forms, popups, downloads, and navigation privileges.');
      assert.equal(appDescriptionState.sameOrigin, true, 'Only the short-lived opaque path on the active ECHA origin is assigned to the frame.');
      assert.equal(appDescriptionState.appPath, true, 'The frame URL contains only the bounded one-use app capability path.');
      await waitFor(async () => sandboxHtmlAppRequests.some(request => request.kind === 'create' && request.method === 'POST') &&
        sandboxHtmlAppRequests.some(request => request.kind === 'consume' && request.method === 'GET') &&
        sandboxHtmlAppResponses.some(response => response.kind === 'consume' && response.status === 200), 'one-use generated app document and restrictive response CSP');
      const appGetResponse = sandboxHtmlAppResponses.find(response => response.kind === 'consume' && response.status === 200);
      assert.ok(appGetResponse?.csp.includes("default-src 'none'"));
      assert.ok(appGetResponse?.csp.includes("script-src 'unsafe-inline'"), 'The isolated document policy permits its own inline script without weakening the ECHA shell policy.');
      assert.ok(appGetResponse?.csp.includes("connect-src 'none'"));
      assert.ok(appGetResponse?.csp.includes('sandbox allow-scripts'));
      assert.doesNotMatch(appGetResponse?.csp ?? '', /allow-same-origin|allow-forms|allow-popups|allow-top-navigation|navigate-to|unsafe-eval/i);

      const findSandboxFrame = node => {
        const frame = node?.frame;
        if (frame?.url && /^\/sandbox-apps\/[A-Za-z0-9_-]{43}$/u.test(new URL(frame.url).pathname)) return frame;
        for (const child of node?.childFrames ?? []) {
          const found = findSandboxFrame(child);
          if (found) return found;
        }
        return null;
      };
      const sandboxFrameContext = await waitFor(async () => {
        const localFrame = findSandboxFrame((await cdp.send('Page.getFrameTree')).frameTree);
        if (localFrame) return { frame: localFrame, sessionId: undefined };
        if (!sandboxHtmlAppSessionId) {
          const { targetInfos } = await browserCdp.send('Target.getTargets');
          const iframeTarget = targetInfos?.find(target => {
            if (target.type !== 'iframe') return false;
            try {
              const targetUrl = new URL(target.url);
              return targetUrl.origin === webOrigin && /^\/sandbox-apps\/[A-Za-z0-9_-]{43}$/u.test(targetUrl.pathname);
            } catch { return false; }
          });
          if (!iframeTarget) return null;
          const attached = await browserCdp.send('Target.attachToTarget', { targetId: iframeTarget.targetId, flatten: true });
          sandboxHtmlAppSessionId = attached.sessionId;
          for (const command of ['Page.enable', 'Runtime.enable', 'Network.enable']) {
            await browserCdp.send(command, {}, 10_000, sandboxHtmlAppSessionId);
          }
        }
        const remoteTree = await browserCdp.send('Page.getFrameTree', {}, 10_000, sandboxHtmlAppSessionId);
        const remoteFrame = remoteTree.frameTree?.frame;
        if (!remoteFrame?.url || new URL(remoteFrame.url).origin !== webOrigin ||
            !/^\/sandbox-apps\/[A-Za-z0-9_-]{43}$/u.test(new URL(remoteFrame.url).pathname)) return null;
        return { frame: remoteFrame, sessionId: sandboxHtmlAppSessionId };
      }, 'committed sandbox app frame').catch(async error => {
        const frameTree = await cdp.send('Page.getFrameTree');
        const frameSummary = node => node ? [{ id: node.frame?.id, url: String(node.frame?.url ?? '').replace(/\/sandbox-apps\/[A-Za-z0-9_-]{43}/u, '/sandbox-apps/[redacted]') },
          ...(node.childFrames ?? []).flatMap(frameSummary)] : [];
        const iframeSrc = await evaluate(`document.querySelector(${JSON.stringify(appFrameSelector)})?.src ?? ''`);
        const iframeState = await evaluate(`(() => { const frame = document.querySelector(${JSON.stringify(appFrameSelector)}); if (!frame) return null;
          let readyState = null; try { readyState = frame.contentDocument?.readyState ?? null; } catch {}
          return JSON.stringify({ connected:frame.isConnected, sandbox:frame.getAttribute('sandbox'),
            srcPath:new URL(frame.src).pathname.replace(/\\/sandbox-apps\\/[A-Za-z0-9_-]{43}/u,'/sandbox-apps/[redacted]'),
            contentWindow:Boolean(frame.contentWindow), contentLength:frame.contentWindow?.length ?? null, readyState }); })()`);
        throw new Error(`${error.message}; frames=${JSON.stringify(frameSummary(frameTree.frameTree))}; ` +
          `iframe=${String(iframeSrc).replace(/\/sandbox-apps\/[A-Za-z0-9_-]{43}/u, '/sandbox-apps/[redacted]')}; ` +
          `iframeState=${iframeState}; requests=${JSON.stringify(sandboxHtmlAppRequests)}; ` +
          `frameEvents=${JSON.stringify(sandboxFrameEvents.slice(-12))}; ` +
          `iframeTarget=${JSON.stringify({ attached: Boolean(sandboxHtmlAppSessionId), targets: (await browserCdp.send('Target.getTargets').catch(() => ({ targetInfos: [] }))).targetInfos?.filter(target => target.type === 'iframe').map(target => ({ type: target.type, origin: (() => { try { return new URL(target.url).origin; } catch { return 'invalid'; } })(), path: (() => { try { return new URL(target.url).pathname.replace(/\/sandbox-apps\/[A-Za-z0-9_-]{43}/u, '/sandbox-apps/[redacted]'); } catch { return 'invalid'; } })() })) })}; ` +
          `runtime=${JSON.stringify(runtimeIssueDetails.slice(-8))}; failed=${JSON.stringify(failedBrowserAssets.slice(-8))}; ` +
          `appResponses=${JSON.stringify(sandboxHtmlAppResponses)}`);
      });
      const sandboxFrame = sandboxFrameContext.frame;
      const sandboxSessionId = sandboxFrameContext.sessionId;
      assert.ok(sandboxFrame?.id, 'The browser exposes the launched app as a real nested frame.');
      const sandboxCdp = sandboxSessionId ? browserCdp : cdp;
      const evaluateSandbox = async (expression, awaitPromise = false) => {
        const result = await sandboxCdp.send('Runtime.evaluate', { expression,
          returnByValue: true, awaitPromise }, 10_000, sandboxSessionId);
        if (result.exceptionDetails) {
          const detail = String(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'sandbox evaluation failed')
            .replaceAll(token, '[redacted]').slice(0, 240);
          throw new Error(`Sandbox evaluation failed: ${detail}`);
        }
        return result.result.value;
      };
      const sandboxState = await waitFor(async () => {
        try {
          return JSON.parse(await evaluateSandbox(`JSON.stringify({ origin:self.origin, locationOrigin:location.origin,
            started:document.documentElement.getAttribute('data-echa-sandbox-started') === 'true',
            parentAccessDenied:(() => { try { void parent.document.body; return false; } catch { return true; } })(),
            storageDenied:(() => { try { void localStorage.length; return false; } catch { return true; } })(),
            cookie:(() => { try { return document.cookie; } catch { return null; } })() })`));
        } catch { return null; }
      }, 'real isolated app script execution').then(value => value);
      assert.equal(sandboxState.origin, 'null', 'The generated app runs with an opaque origin.');
      assert.equal(sandboxState.started, true, 'The browser executed the generated inline script under the response policy.');
      assert.equal(sandboxState.parentAccessDenied, true, 'The app cannot read the host document.');
      assert.equal(sandboxState.storageDenied, true, 'The app cannot read same-origin browser storage.');
      assert.ok(sandboxState.cookie === '' || sandboxState.cookie === null, 'The sandbox document has no readable host cookies.');
      const policyIssueStart = runtimeIssueDetails.length;
      const blockedFetch = await evaluateSandbox(`(async () => { try {
        const response = await fetch('https://example.invalid/echa-html-app-connect'); return response.ok ? 'loaded' : 'response';
      } catch { return 'blocked'; } })()`, true);
      assert.equal(blockedFetch, 'blocked', 'The sandbox CSP rejects a generated app network request.');
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(Array.from(browserResourceUrls.entries()).some(([key, url]) => url.includes('example.invalid/echa-html-app-connect') &&
        browserResponseStatuses.has(key)) || Array.from(sandboxTargetRequestUrls.entries()).some(([requestId, url]) =>
        url.includes('example.invalid/echa-html-app-connect') && sandboxTargetResponseIds.has(requestId)), false,
      'The rejected fetch receives no network response in either the host page or isolated frame target.');
      assert.equal(await evaluate(`location.pathname`), originalConversationPath, 'The ECHA page remains in the original conversation.');

      await evaluateSandbox(`(() => {
        const input = document.getElementById('app-value'); input.value = 'CDP result';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('prepare-result').click();
      })()`);
      await waitFor(async () => await evaluateSandbox(`document.getElementById('app-result')?.textContent === 'Prepared CDP result'`),
        'interactive sandbox app result');
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(await evaluate(`document.querySelector('#message-draft')?.value ?? ''`), originalDraft,
        'The app’s attempted postMessage cannot overwrite the existing composer draft.');
      const afterAppInteraction = await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages?limit=50`, { headers: smokeAuth })).json();
      assert.equal(afterAppInteraction.messages.some(message => message.role === 'user' && message.content.includes('APP_MUST_NOT_REPLACE_HOST_DRAFT')), false,
        'The app cannot create or auto-send a host conversation message.');
      assert.equal(await evaluate(`location.pathname`), originalConversationPath, 'Sandbox interaction leaves the host conversation in place.');
      assert.deepEqual(runtimeIssueDetails.slice(0, policyIssueStart), [], 'The app runs without browser runtime errors before the deliberate blocked-request probe.');
      assert.ok(runtimeIssueDetails.slice(policyIssueStart).every(issue => /content security policy|refused to connect|connect-src/i.test(issue)),
        `Only expected blocked-network CSP diagnostics may follow the app probe: ${JSON.stringify(runtimeIssueDetails.slice(policyIssueStart))}`);
      const cspBlockedNetworkProbe = sandboxHtmlAppExternalRequests.some(request => request.kind === 'request-failed' &&
        request.path === '/echa-html-app-connect' && request.blockedReason.toLowerCase() === 'csp');
      assert.ok(!sandboxHtmlAppExternalRequests.some(request => request.kind === 'request-started') || cspBlockedNetworkProbe,
        'Any attempted external request is stopped by the browser CSP before receiving a network response.');

      await evaluate(`document.querySelector(${JSON.stringify(appFrameSelector)})?.scrollIntoView({block:'center'})`);
      await screenshot(join(evidenceDir, 'generative-ui-cdp.png'));
      await evaluate(`document.querySelector('.generative-ui-component[data-component-id="chart"]')?.scrollIntoView({block:'start'})`);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate(`innerWidth === 390`), 'mobile viewport for interactive response');
      assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true,
        'The generated response and adjacent application layout have no horizontal overflow at a phone width.');
      await evaluate(`document.querySelector('.generative-ui-component[data-component-id="calculator"]')?.scrollIntoView({block:'center'})`);
      await screenshot(join(evidenceDir, 'generative-ui-mobile-cdp.png'));
      await cdp.send('Emulation.clearDeviceMetricsOverride');
      assert.deepEqual(runtimeIssueDetails.slice(0, policyIssueStart), [], `Browser reported unexpected runtime issues before the intentional CSP probe: ${runtimeIssues.join(', ') || 'none'}.`);
      assert.ok(runtimeIssueDetails.slice(policyIssueStart).every(issue => /content security policy|refused to connect|connect-src/i.test(issue)),
        `Browser console reported unexpected issues after the intentional CSP probe: ${JSON.stringify(runtimeIssueDetails.slice(policyIssueStart))}`);
      console.log('Dynamic UI direct-CDP passed: schema-validated native components; explicit one-use HTML app launch; actual inline-script execution in an opaque sandbox; denied host DOM/storage access and CSP-blocked fetch; ignored app postMessage with draft preservation; keyboard calculator and form flows. The isolated frame may navigate itself, so users are warned not to enter secrets. Fixtures were seeded without inference; production model generation remains separate.');
      return;
    }
    if (generativeUiLiveOnly) {
      if (await evaluate(`document.querySelector('[aria-label="Privacy mode"] button.active')?.textContent?.trim()`) !== 'Local only') {
        await click('[aria-label="Privacy mode"] button:first-child');
      }
      await waitFor(async () => await evaluate(`Boolean(Array.from(document.querySelectorAll('#model-select option'))
        .find(option => option.value === ${JSON.stringify(JSON.stringify(['ollama-custom', 'qwen2.5:3b']))}))`), 'installed local Qwen model').catch(async error => {
        const state = await evaluate(`JSON.stringify({privacy:document.querySelector('[aria-label="Privacy mode"] button.active')?.textContent?.trim(),
          options:Array.from(document.querySelectorAll('#model-select option'), option => ({value:option.value,label:option.textContent})),
          alerts:Array.from(document.querySelectorAll('[role="alert"]'), node => node.textContent)})`);
        throw new Error(`${error.message}; local model UI=${state}`);
      });
      const modelValue = JSON.stringify(['ollama-custom', 'qwen2.5:3b']);
      await evaluate(`(() => { const select = document.querySelector('#model-select'); select.value = ${JSON.stringify(modelValue)};
        select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      assert.equal(await evaluate(`document.querySelector('[aria-label="Privacy mode"] button.active')?.textContent?.trim()`), 'Local only',
        'The model-generated component test stays on local-only routing.');
      const prompt = 'Create a compact interactive calculator. Return a short sentence followed by exactly this complete echa-ui+json block. Copy the wrapper and every JSON key exactly; do not output bare JSON or a different fence. The required calculator evaluates 8 + 9.\n```echa-ui+json\n{"schemaVersion":1,"components":[{"type":"calculator","id":"addition","title":"Add two numbers","left":8,"right":9,"operation":"add","actionId":"echa.calculator.evaluate"}]}\n```\nDo not return HTML, scripts, URLs, or extra component properties.';
      const messagesUrl = `${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages?limit=50`;
      const beforeResponse = await fetch(messagesUrl, { headers: smokeAuth });
      assert.equal(beforeResponse.status, 200);
      const priorAssistantCount = (await beforeResponse.json()).messages.filter(message => message.role === 'assistant').length;
      await replace('#message-draft', prompt);
      await click('.send-button');
      const answer = await waitFor(async () => {
        const response = await fetch(messagesUrl, { headers: smokeAuth });
        if (!response.ok) return null;
        const messages = (await response.json()).messages.filter(message => message.role === 'assistant');
        return messages.length > priorAssistantCount ? messages.at(-1) ?? null : null;
      }, 'saved assistant response from local qwen2.5:3b inference', 180_000);
      const block = /```echa-ui\+json\s*([\s\S]*?)```/u.exec(answer.content);
      assert.ok(block, `The real local model did not return the requested typed UI block. Answer: ${answer.content.slice(0, 1_200)}`);
      const document = JSON.parse(block[1]);
      assert.equal(document.schemaVersion, 1);
      assert.ok(document.components.some(component => component.type === 'calculator' && component.id === 'addition' &&
        component.left === 8 && component.right === 9 && component.operation === 'add' && component.actionId === 'echa.calculator.evaluate'),
      'The model response itself conforms to the requested calculator contract.');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.message.assistant .generative-ui-component[data-component-id="addition"] .generative-ui-calculator'))`),
        'actual local-model calculator rendered through the production interface');
      const calculator = '.generative-ui-component[data-component-id="addition"] .generative-ui-calculator';
      const button = `${calculator} button`;
      await evaluate(`document.querySelector(${JSON.stringify(button)})?.focus()`);
      await press('Enter', 'Enter', 13);
      const result = `${calculator} [role="status"]`;
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(result)})?.textContent.includes('Result: 17')`),
        'interactive result for actual locally generated component');
      await evaluate(`document.querySelector(${JSON.stringify(calculator)})?.scrollIntoView({block:'center'})`);
      await screenshot(join(evidenceDir, 'generative-ui-live-cdp.png'));
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log('Dynamic UI real-inference direct-CDP passed with local Ollama qwen2.5:3b: the model emitted a versioned valid calculator block, the production renderer accepted it, and keyboard use produced 17. Local-only routing was confirmed; this one prompt is not a general model-quality evaluation.');
      return;
    }
    if (artifactOnly) {
      const modelValue = JSON.stringify(['ollama', 'qwen2.5:1.5b']);
      await waitFor(async () => await evaluate(`Boolean(Array.from(document.querySelectorAll('#model-select option'))
        .find(option => option.value === ${JSON.stringify(modelValue)}))`), 'installed local artifact model');
      await evaluate(`(() => { const select = document.querySelector('#model-select'); select.value = ${JSON.stringify(modelValue)};
        select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      assert.equal(await evaluate(`document.querySelector('[aria-label="Privacy mode"] button.active')?.textContent?.trim()`), 'Local only',
        'The artifact source answer is generated within ECHA local-only mode.');
      const prompt = 'Write a short answer that I can save as a Markdown artifact.';
      await replace('#message-draft', prompt);
      assert.equal(await evaluate(`document.querySelector('.send-button')?.disabled`), false);
      await click('.send-button');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('article.message.assistant:not(.streaming) .message-text'))
        .some(node => Boolean(node.textContent?.trim()))`), 'actual local answer persisted in the conversation', 180_000)
        .catch(async error => {
          const state = await evaluate(`JSON.stringify({model:document.querySelector('#model-select')?.selectedOptions[0]?.textContent,
            messages:Array.from(document.querySelectorAll('article.message'), node=>node.innerText.slice(0,320)),
            alerts:Array.from(document.querySelectorAll('[role="alert"]'), node=>node.textContent?.slice(0,200))})`);
          throw new Error(`${error.message}; local artifact inference state=${state}`);
        });
      const sourceMessagesResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages?limit=50`, { headers: smokeAuth });
      assert.equal(sourceMessagesResponse.status, 200, 'The persisted chat transcript is available to identify the real answer.');
      const source = (await sourceMessagesResponse.json()).messages.filter(message => message.role === 'assistant').at(-1);
      assert.ok(source?.id && source.content.trim().length > 0, 'The source artifact is a non-empty local-provider answer saved by the ECHA chat route.');
      const action = `[data-artifact-message="${source.id}"]`;
      const saveButton = `${action} button`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(`${action} button`)}))`),
        'saved assistant artifact action');
      await evaluate(`document.querySelector(${JSON.stringify(saveButton)})?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(saveButton)})`), true,
        'The artifact action is reachable by keyboard.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(action)})?.textContent.includes('Saved · Markdown')`),
        'artifact saved from the persisted answer', 15_000);
      const artifactsResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts`, { headers: smokeAuth });
      assert.equal(artifactsResponse.status, 200);
      const artifactList = await artifactsResponse.json();
      assert.equal(artifactList.artifacts.length, 1, 'One saved answer creates one project artifact.');
      const artifactMetadata = artifactList.artifacts[0];
      assert.equal(artifactMetadata.sourceMessageId, source.id, 'The artifact points to the exact persisted assistant message.');
      const detailResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts/${artifactMetadata.id}`, { headers: smokeAuth });
      assert.equal(detailResponse.status, 200);
      const detail = (await detailResponse.json()).artifact;
      assert.equal(detail.content, source.content, 'The backend stores exactly the real saved model answer.');
      assert.equal(Object.hasOwn(detail, 'contentBytes'), false, 'No storage byte buffer leaks through the API.');
      const replayResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts/from-message`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': `artifact-cdp-replay-${randomBytes(8).toString('hex')}` },
        body: JSON.stringify({ conversationId: smokeConversation.id, messageId: source.id })
      });
      assert.equal(replayResponse.status, 200, 'A second save attempt returns the source-bound artifact without creating a duplicate.');
      assert.equal((await replayResponse.json()).artifact.id, artifactMetadata.id);
      await waitFor(async () => await evaluate(`document.querySelectorAll('[data-artifact-message="${source.id}"] button').length >= 3`),
        'preview, download and removal controls');
      const projectArtifactDownloads = new Map();
      browserCdp.onEvent((method, params) => {
        if (method === 'Browser.downloadWillBegin') projectArtifactDownloads.set(params.guid, { suggestedFilename: params.suggestedFilename, state: 'inProgress' });
        if (method === 'Browser.downloadProgress') {
          const current = projectArtifactDownloads.get(params.guid);
          if (current) current.state = params.state;
        }
      });
      await browserCdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: temp, eventsEnabled: true });
      const downloadButton = `${action} button[data-artifact-action="download"]`;
      await evaluate(`document.querySelector(${JSON.stringify(downloadButton)})?.focus()`);
      await press('Enter', 'Enter', 13);
      const downloadedFile = join(temp, artifactMetadata.name);
      await waitFor(async () => [...projectArtifactDownloads.values()].some(download => download.state === 'completed'),
        'project artifact browser download completion', 15_000);
      assert.ok([...projectArtifactDownloads.values()].some(download => download.suggestedFilename === artifactMetadata.name && download.state === 'completed'),
        'The browser finished downloading the generated artifact under its safe server-provided filename.');
      await waitFor(async () => existsSync(downloadedFile), 'project artifact file flush', 5_000);
      assert.equal(readFileSync(downloadedFile, 'utf8'), source.content, 'The browser download contains the exact saved answer.');
      const previewButton = `${action} button[data-artifact-action="preview"]`;
      await click(previewButton);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Preview ${artifactMetadata.name}"] .echa-markdown')?.textContent.trim())`),
        'non-empty safe Markdown artifact preview');
      await screenshot(join(evidenceDir, 'project-artifact-preview-cdp.png'));
      await click('#workspace-artifacts');
      await waitFor(async () => await evaluate(`document.querySelector('.app-shell')?.dataset.primaryView === 'artifacts' && Boolean(document.querySelector('#artifact-document-content'))`),
        'project artifact editor workspace');
      assert.equal(await evaluate(`document.querySelector('#artifact-document-content')?.labels?.[0]?.textContent === 'Markdown document content'`), true,
        'The editor has a programmatic label for assistive technology.');
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('#artifact-document-content')?.labels?.[0]).position === 'absolute'`), true,
        'The editor label is accessible without adding visible form text.');
      assert.equal(await evaluate(`document.querySelector('#artifact-document-content')?.value === ${JSON.stringify(source.content)}`), true,
        'The editor opens the exact saved content for the active project.');
      const editedContent = '# ECHA artifact editor\n\nA checked **working revision**.\n';
      await replace('#artifact-document-content', editedContent);
      await evaluate(`document.querySelector('button[aria-label="Undo draft edit"]')?.focus()`);
      assert.equal(await evaluate(`document.activeElement?.getAttribute('aria-label') === 'Undo draft edit'`), true,
        'Undo is keyboard focusable and labelled.');
      await press('Enter', 'Enter', 13);
      assert.equal(await evaluate(`document.querySelector('#artifact-document-content')?.value === ${JSON.stringify(source.content)}`), true,
        'Undo restores the saved text in the local draft.');
      await evaluate(`document.querySelector('button[aria-label="Redo draft edit"]')?.focus()`);
      await press('Enter', 'Enter', 13);
      assert.equal(await evaluate(`document.querySelector('#artifact-document-content')?.value === ${JSON.stringify(editedContent)}`), true,
        'Redo restores the edited text in the local draft.');
      const concurrentContent = '# ECHA concurrent revision\n\nA second editor saved this first.\n';
      const concurrentSave = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts/${artifactMetadata.id}`, {
        method: 'PUT', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': `artifact-cdp-concurrent-${randomBytes(8).toString('hex')}` },
        body: JSON.stringify({ content: concurrentContent, expectedVersion: 1, expectedSha256: artifactMetadata.sha256 })
      });
      assert.equal(concurrentSave.status, 201, 'A concurrent editor can save the exact current revision.');
      await click('[data-artifact-action="refresh"]');
      await waitFor(async () => await evaluate(`document.querySelector('.artifacts-conflict-panel')?.innerText.includes('Your draft compared with revision 2') === true`),
        'dirty editor discovers an externally saved revision without losing its draft');
      assert.equal(await evaluate(`document.querySelector('#artifact-document-content')?.value === ${JSON.stringify(editedContent)}`), true,
        'Checking for updates preserves the unsaved editor draft.');
      assert.equal(await evaluate(`document.querySelector('.artifacts-conflict-panel')?.innerText.includes('second editor saved this first')`), true,
        'Checking for updates shows the newer saved content for comparison.');
      await click('[data-artifact-action="save-revision"]');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts/${artifactMetadata.id}`, { headers: smokeAuth });
        return response.ok && (await response.json()).artifact.version === 2;
      }, 'stale editor save is rejected without replacing the externally saved version');
      await waitFor(async () => await evaluate(`document.querySelector('.artifacts-conflict-panel')?.innerText.includes('Your draft compared with revision 2') === true`),
        'stale editor conflict with current revision');
      assert.equal(await evaluate(`document.querySelector('#artifact-document-content')?.value === ${JSON.stringify(editedContent)}`), true,
        'A stale save keeps the user draft intact.');
      assert.equal(await evaluate(`document.querySelector('.artifacts-conflict-panel')?.innerText.includes('second editor saved this first')`), true,
        'The conflict comparison shows the newer saved revision.');
      await waitFor(async () => await evaluate(`!document.querySelector('[data-artifact-action="keep-draft"]')?.disabled &&
        !document.querySelector('[data-artifact-action="save-revision"]')?.disabled`),
      'draft conflict actions finish loading before the user keeps and saves the draft');
      await click('[data-artifact-action="keep-draft"]');
      await click('[data-artifact-action="save-revision"]');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts/${artifactMetadata.id}`, { headers: smokeAuth });
        return response.ok && (await response.json()).artifact.version === 3;
      }, 'kept draft saved as the next revision');
      await waitFor(async () => await evaluate(`document.querySelector('.artifacts-save-status')?.innerText.includes('Revision 3 is saved.') === true`),
        'editor reports the persisted revision');
      await click('.artifacts-version[data-artifact-version="1"]');
      await waitFor(async () => await evaluate(`document.querySelector('.artifacts-diff-panel')?.innerText.includes('Revision 1 compared with current')`),
        'historical artifact diff').catch(async error => {
          const state = await evaluate(`JSON.stringify({
            heading:document.querySelector('.artifacts-file-heading')?.innerText,
            versions:Array.from(document.querySelectorAll('.artifacts-version'),button=>({version:button.dataset.artifactVersion,pressed:button.getAttribute('aria-pressed'),text:button.innerText})),
            diff:document.querySelector('.artifacts-diff-panel')?.innerText,
            status:document.querySelector('.artifacts-save-status')?.innerText,
            alerts:Array.from(document.querySelectorAll('[role="alert"]'),item=>item.innerText)
          })`);
          const historyState = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts/${artifactMetadata.id}/versions`, { headers: smokeAuth })
            .then(async response => JSON.stringify({ status: response.status, body: await response.json() }));
          throw new Error(`${error.message}; UI=${state}; API=${historyState}`);
        });
      await waitFor(async () => await evaluate(`document.querySelector('.artifacts-diff-list')?.innerText.includes('working revision') === true`),
        'historical artifact diff contents');
      await click('[data-artifact-action="restore-revision"]');
      assert.equal(await evaluate(`document.querySelector('#artifact-document-content')?.value === ${JSON.stringify(source.content)}`), true,
        'Restore places historical content into the draft without deleting newer history.');
      await click('[data-artifact-action="save-revision"]');
      await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts/${artifactMetadata.id}`, { headers: smokeAuth });
        return response.ok && (await response.json()).artifact.version === 4;
      }, 'restore saved as a new artifact revision');
      const versionHistoryResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts/${artifactMetadata.id}/versions`, { headers: smokeAuth });
      assert.equal(versionHistoryResponse.status, 200);
      assert.deepEqual((await versionHistoryResponse.json()).versions.map(version => version.version), [4, 3, 2, 1]);
      await click('.artifacts-version[data-artifact-version="2"]');
      await waitFor(async () => await evaluate(`document.querySelector('.artifacts-version[data-artifact-version="2"]')?.getAttribute('aria-pressed') === 'true'`),
        'select exact historical PDF revision').catch(async error => {
          const ui = await evaluate(`JSON.stringify({heading:document.querySelector('.artifacts-file-heading')?.innerText,
            versions:Array.from(document.querySelectorAll('.artifacts-version'),button=>({version:button.dataset.artifactVersion,
              pressed:button.getAttribute('aria-pressed'),disabled:button.disabled})),
            exportVersion:document.querySelector('[data-artifact-action="export-pdf"]')?.dataset.artifactVersion,
            status:document.querySelector('.artifacts-save-status')?.innerText,
            alerts:Array.from(document.querySelectorAll('[role="alert"]'),item=>item.innerText)})`);
          throw new Error(`${error.message}; revision selection UI=${ui}`);
        });
      const pdfExportButton = '[data-artifact-action="export-pdf"]';
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(pdfExportButton)})?.dataset.artifactVersion === '2'`), true,
        'The PDF action is bound to the selected immutable history revision.');
      const completedDownloadsBeforePdf = [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length;
      await click(pdfExportButton);
      await waitFor(async () => [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length > completedDownloadsBeforePdf,
        'historical artifact PDF download completion', 15_000).catch(async error => {
          const ui = await evaluate(`JSON.stringify({button:document.querySelector(${JSON.stringify(pdfExportButton)})?.outerHTML,
            status:document.querySelector('.artifacts-save-status')?.innerText,alerts:Array.from(document.querySelectorAll('[role="alert"]'),item=>item.innerText)})`);
          const probe = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts/${artifactMetadata.id}/versions/2/export.pdf`, { headers: smokeAuth });
          const api = JSON.stringify({ status: probe.status, contentType: probe.headers.get('content-type'), disposition: probe.headers.get('content-disposition') });
          throw new Error(`${error.message}; PDF UI=${ui}; direct export API=${api}; downloads=${JSON.stringify([...projectArtifactDownloads.values()])}`);
        });
      const pdfDownload = [...projectArtifactDownloads.values()].findLast(download => download.state === 'completed');
      const expectedPdfName = `echa-response-${artifactMetadata.id.slice(0, 8)}-v2.pdf`;
      assert.equal(pdfDownload?.suggestedFilename, expectedPdfName,
        'The historical PDF uses the safe filename derived from its project artifact and exact version.');
      const downloadedPdfPath = join(temp, expectedPdfName);
      await waitFor(async () => existsSync(downloadedPdfPath), 'historical PDF file flush', 5_000);
      const downloadedPdf = readFileSync(downloadedPdfPath);
      assert.equal(downloadedPdf.subarray(0, 5).toString('ascii'), '%PDF-', 'The browser downloaded a real PDF file.');
      const parsedPdf = await inspectDownloadedPdf(downloadedPdfPath);
      assert.match(parsedPdf.text, /second editor saved this first/u,
        'PDF text matches the selected version two content rather than the current draft.');
      assert.doesNotMatch(parsedPdf.text, /working revision/u,
        'The selected historical PDF excludes the newer version three content.');
      assert.ok(parsedPdf.pageCount >= 1 && parsedPdf.pageCount <= 100, 'The PDF page count stays within the renderer bounds.');
      assert.ok(parsedPdf.visiblePixels > 100, 'Rasterizing the PDF page produces visible nonblank document content.');
      await screenshot(join(evidenceDir, 'project-artifact-pdf-cdp.png'));
      const docxExportButton = '[data-artifact-action="export-docx"]';
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(docxExportButton)})?.dataset.artifactVersion === '2'`), true,
        'The Word action is bound to the selected immutable history revision.');
      const completedDownloadsBeforeDocx = [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length;
      await click(docxExportButton);
      await waitFor(async () => [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length > completedDownloadsBeforeDocx,
        'historical artifact Word document download completion', 15_000);
      const docxDownload = [...projectArtifactDownloads.values()].findLast(download => download.state === 'completed');
      const expectedDocxName = `echa-response-${artifactMetadata.id.slice(0, 8)}-v2.docx`;
      assert.equal(docxDownload?.suggestedFilename, expectedDocxName,
        'The historical Word export uses the safe filename derived from its artifact ID and exact version.');
      const downloadedDocxPath = join(temp, expectedDocxName);
      await waitFor(async () => existsSync(downloadedDocxPath), 'historical Word file flush', 5_000);
      const downloadedDocx = new Uint8Array(readFileSync(downloadedDocxPath));
      assert.deepEqual([...downloadedDocx.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04], 'The browser downloaded a ZIP based Word document.');
      const docxArchive = unzipSync(downloadedDocx);
      const docxXml = strFromU8(docxArchive['word/document.xml'] ?? new Uint8Array());
      assert.match(docxXml, /second editor saved this first/u, 'DOCX text matches the selected version two revision.');
      assert.doesNotMatch(docxXml, /working revision/u, 'The selected historical Word export excludes newer revision content.');
      for (const [name, bytes] of Object.entries(docxArchive)) {
        if (name.endsWith('.rels')) assert.doesNotMatch(strFromU8(bytes), /TargetMode="External"/u, 'Word export has no external relationships.');
      }
      await screenshot(join(evidenceDir, 'project-artifact-docx-cdp.png'));
      const xlsxExportButton = '[data-artifact-action="export-xlsx"]';
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(xlsxExportButton)})?.dataset.artifactVersion === '2'`), true,
        'The spreadsheet action is bound to the selected immutable history revision.');
      const completedDownloadsBeforeXlsx = [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length;
      await click(xlsxExportButton);
      await waitFor(async () => [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length > completedDownloadsBeforeXlsx,
        'historical artifact spreadsheet download completion', 15_000);
      const xlsxDownload = [...projectArtifactDownloads.values()].findLast(download => download.state === 'completed');
      const expectedXlsxName = `echa-response-${artifactMetadata.id.slice(0, 8)}-v2.xlsx`;
      assert.equal(xlsxDownload?.suggestedFilename, expectedXlsxName,
        'The historical spreadsheet uses the safe filename derived from its artifact ID and exact version.');
      const downloadedXlsxPath = join(temp, expectedXlsxName);
      await waitFor(async () => existsSync(downloadedXlsxPath), 'historical spreadsheet file flush', 5_000);
      const downloadedXlsx = new Uint8Array(readFileSync(downloadedXlsxPath));
      assert.deepEqual([...downloadedXlsx.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04], 'The browser downloaded an XLSX ZIP package.');
      const { parseDocument } = await import('../../dist/documents.js');
      const parsedXlsx = await parseDocument({ name: expectedXlsxName, bytes: downloadedXlsx });
      const xlsxText = parsedXlsx.chunks.map(chunk => chunk.text).join('\n');
      assert.match(xlsxText, /second editor saved this first/u, 'Spreadsheet text matches the selected version two revision.');
      assert.doesNotMatch(xlsxText, /working revision/u, 'The selected historical spreadsheet excludes newer revision content.');
      await screenshot(join(evidenceDir, 'project-artifact-xlsx-cdp.png'));
      const pptxExportButton = '[data-artifact-action="export-pptx"]';
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(pptxExportButton)})?.dataset.artifactVersion === '2'`), true,
        'The PowerPoint action is bound to the selected immutable history revision.');
      const completedDownloadsBeforePptx = [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length;
      await click(pptxExportButton);
      await waitFor(async () => [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length > completedDownloadsBeforePptx,
        'historical artifact PowerPoint download completion', 15_000);
      const pptxDownload = [...projectArtifactDownloads.values()].findLast(download => download.state === 'completed');
      const expectedPptxName = `echa-response-${artifactMetadata.id.slice(0, 8)}-v2.pptx`;
      assert.equal(pptxDownload?.suggestedFilename, expectedPptxName,
        'The historical PowerPoint uses the safe filename derived from its artifact ID and exact version.');
      const downloadedPptxPath = join(temp, expectedPptxName);
      await waitFor(async () => existsSync(downloadedPptxPath), 'historical PowerPoint file flush', 5_000);
      const downloadedPptx = new Uint8Array(readFileSync(downloadedPptxPath));
      assert.deepEqual([...downloadedPptx.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04], 'The browser downloaded a PowerPoint ZIP package.');
      const parsedPptx = await parseDocument({ name: expectedPptxName, bytes: downloadedPptx });
      const pptxText = parsedPptx.chunks.map(chunk => chunk.text).join('\n');
      assert.match(pptxText, /second editor saved this first/u, 'Presentation text matches the selected version two revision.');
      assert.doesNotMatch(pptxText, /working revision/u, 'The selected historical presentation excludes newer revision content.');
      await screenshot(join(evidenceDir, 'project-artifact-pptx-cdp.png'));
      await click('.artifacts-version[data-artifact-version="1"]');
      await waitFor(async () => await evaluate(`document.querySelector('.artifacts-version[data-artifact-version="1"]')?.getAttribute('aria-pressed') === 'true'`),
        'restore selected version one before the existing restore flow');
      const completedDownloadsBeforeWorkspaceExport = [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length;
      const historicalMarkdownName = artifactMetadata.name.replace(/\.md$/u, '-v1.md');
      const historicalMarkdownFile = join(temp, historicalMarkdownName);
      if (existsSync(historicalMarkdownFile)) unlinkSync(historicalMarkdownFile);
      await click('[data-artifact-action="export"]');
      await waitFor(async () => [...projectArtifactDownloads.values()].filter(download => download.state === 'completed').length > completedDownloadsBeforeWorkspaceExport,
        'artifact workspace export completion', 15_000);
      assert.ok([...projectArtifactDownloads.values()].filter(download => download.state === 'completed').slice(completedDownloadsBeforeWorkspaceExport).some(download =>
        download.suggestedFilename === historicalMarkdownName && download.state === 'completed'),
      'The project editor exports the selected immutable Markdown revision.');
      await waitFor(async () => existsSync(historicalMarkdownFile), 'exported Markdown file flush', 5_000);
      assert.equal(readFileSync(historicalMarkdownFile, 'utf8'), source.content, 'Export contains the exact historical revision content.');
      await click('button[aria-label="Remove artifact"]');
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('#artifact-remove-confirmation'))`), 'accessible editor removal confirmation');
      assert.equal(await evaluate(`document.activeElement?.dataset.artifactAction === 'confirm-remove'`), true,
        'Opening the removal confirmation moves keyboard focus to its first action.');
      assert.equal(await evaluate(`document.querySelector('#artifact-remove-confirmation')?.getAttribute('role') === 'group'`), true,
        'Removal choices are exposed as a labelled confirmation group.');
      await click('[data-artifact-action="cancel-remove"]');
      assert.equal(await evaluate(`document.activeElement?.getAttribute('aria-label') === 'Remove artifact'`), true,
        'Cancelling removal returns keyboard focus to the trigger.');
      await screenshot(join(evidenceDir, 'project-artifact-editor-cdp.png'));
      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token'); await type('#api-token', token); await click('.unlock-card .primary-button'); await waitSelector('.sidebar');
      await ensureChatWorkspace();
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]'))`),
        'saved artifact conversation after reload');
      await click(`.conversation-item[data-conversation-id="${smokeConversation.id}"]`);
      await waitFor(async () => await evaluate(`document.querySelector('[data-artifact-message="${source.id}"]')?.textContent.includes('Saved · Markdown')`),
        'project artifact status after restart');
      const reloadedPreviewButton = `${action} button[data-artifact-action="preview"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(reloadedPreviewButton + ':not(:disabled)')}))`),
        'reloaded artifact preview action enabled');
      await evaluate(`document.querySelector(${JSON.stringify(reloadedPreviewButton)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('[aria-label="Preview ${artifactMetadata.name}"] .echa-markdown')?.textContent.trim())`),
        'non-empty persistent artifact preview after reload').catch(async error => {
          const state = await evaluate(`JSON.stringify({action:document.querySelector(${JSON.stringify(reloadedPreviewButton)})?.outerHTML,
            preview:document.querySelector('.project-artifact-preview')?.innerText.slice(0,200),
            alerts:Array.from(document.querySelectorAll('[role="alert"]'), node=>node.textContent?.slice(0,160))})`);
          throw new Error(`${error.message}; reloaded preview state=${state}`);
        });
      await click(`${action} button[data-artifact-action="remove"]`);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(`${action} .project-artifact-confirm`)}))`), 'artifact deletion confirmation');
      await click(`${action} [data-artifact-action="confirm-delete"]`);
      await waitFor(async () => (await (await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/artifacts`, { headers: smokeAuth })).json()).artifacts.length === 0,
        'artifact deleted from persistent project storage');
      await click('#workspace-activity');
      await waitFor(async () => await evaluate(`document.querySelector('#activity-center-title')?.textContent === 'Your activity' && document.body.innerText.includes('Artifact removed') && document.body.innerText.includes('Artifact revised')`),
        'saved artifact change in the real Activity Center');
      assert.equal(await evaluate(`document.body.innerText.includes(${JSON.stringify(source.content)})`), false,
        'Activity summaries do not copy private answer text into the event feed.');
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log(`Project artifact production direct-CDP passed with real local Ollama qwen2.5:1.5b inference: saved answer -> accessible project library -> editable draft with undo/redo -> append-only revision and history diff -> restore as a new revision -> exact historical PDF, DOCX, XLSX and PPTX downloads with parser checks -> authenticated Markdown export -> reload -> scoped removal -> live Activity event. Tagged-PDF accessibility and broad artifact-quality acceptance remain open.`);
      return;
    }
    if (attachmentOnly || imageAttachmentOnly) {
      const attachmentPath = join(smokeWorkspace, imageAttachmentOnly ? 'image-ocr-fixture.png' : 'attachment-fixture.md');
      if (imageAttachmentBytes) writeFileSync(attachmentPath, imageAttachmentBytes);
      else writeFileSync(attachmentPath, `The saved attachment contains ${afterMarker}.\n`);
      await setFile('#message-attachments', attachmentPath);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.attachment-staging .attachment-staged-item')?.textContent.includes(${JSON.stringify(imageAttachmentOnly ? 'image-ocr-fixture.png' : 'attachment-fixture.md')}))`),
        'staged attachment preview');
      if (imageAttachmentOnly) {
        await waitFor(async () => await evaluate(`document.querySelector('.attachment-staging .attachment-image-disclosure')?.textContent.includes('image pixels') === true`),
          'pre-send OCR-only image disclosure');
        assert.equal(await evaluate(`document.querySelector('.attachment-staging .attachment-image-disclosure')?.textContent.includes('visual details')`), true,
          'The UI discloses that image pixels and visual details are unavailable before sending.');
      }
      assert.equal(await evaluate(`document.querySelector('.send-button')?.disabled`), false,
        'An attachment-only message can be submitted without client-extracted text.');
      assert.equal(await evaluate(`document.querySelector('.attachment-staged-info small')?.textContent.includes('Ready to upload')`), true,
        'The selected file exposes its pending-upload state.');
      await click('.send-button');
      const savedAttachmentButton = 'article.message.user button[data-message-attachment]';
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(savedAttachmentButton)}))`), 'saved message attachment chip');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('article.message.assistant .message-text')).some(node => node.textContent?.includes(${JSON.stringify(afterMarker)}))`),
        'deterministic local attachment-context response').catch(async error => {
        const state = await evaluate(`JSON.stringify({
          messages: Array.from(document.querySelectorAll('article.message'), article => article.innerText.slice(0, 240)),
          alerts: Array.from(document.querySelectorAll('[role="alert"]'), node => node.textContent?.slice(0, 200)),
          statuses: Array.from(document.querySelectorAll('[role="status"]'), node => node.textContent?.slice(0, 160)),
          provider: ${JSON.stringify(citationProviderContext)}
        })`).catch(() => 'browser state unavailable');
        throw new Error(`${error instanceof Error ? error.message : String(error)}; attachment smoke state=${state}`);
      });
      assert.equal(citationProviderContext.hasAttachmentContext, true,
        'The deterministic local adapter received the extracted context for the uploaded attachment.');
      assert.equal(await evaluate(`document.querySelector('article.message.user .message-text')?.textContent.trim()`),
        'Please use the attached files as source material.', 'The browser persists only the user prompt and attachment reference, not extracted file text.');
      const attachmentMessagesResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages?limit=50`, { headers: smokeAuth });
      assert.equal(attachmentMessagesResponse.status, 200, 'The saved conversation can be reloaded through the authenticated messages API.');
      const attachmentMessages = (await attachmentMessagesResponse.json()).messages;
      const attachmentUserMessage = attachmentMessages.find(message => message.role === 'user' && message.attachments?.length === 1);
      assert.ok(attachmentUserMessage?.id, 'The user message and attachment summary are durable.');
      assert.equal(attachmentUserMessage.content, 'Please use the attached files as source material.');
      assert.equal(attachmentUserMessage.content.includes(afterMarker), false, 'Extracted content stays on the server-side retrieval path.');

      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await ensureChatWorkspace();
      await waitFor(async () => await evaluate(`(() => {
        const item = document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]');
        if (!item) return false;
        item.click();
        return true;
      })()`), 'reopen attachment conversation after reload');
      const persistedAttachmentButton = `article.message.user button[data-message-attachment="${attachmentUserMessage.attachments[0].id}"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(persistedAttachmentButton)}))`), 'reloaded attachment summary chip');
      await evaluate(`document.querySelector(${JSON.stringify(persistedAttachmentButton)})?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(persistedAttachmentButton)})`), true,
        'The persisted attachment preview control is keyboard focusable.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.attachment-preview-chunks pre')?.textContent.includes(${JSON.stringify(afterMarker)})`),
        'saved attachment preview retrieval');
      if (imageAttachmentOnly) {
        assert.equal(await evaluate(`document.querySelector('#attachment-preview-panel .attachment-image-disclosure')?.textContent.includes('image pixels')`), true,
          'The saved image preview repeats the OCR-only limitation.');
        assert.equal(citationProviderContext.hasImagePayload, false, 'No image byte slice reaches the model provider request.');
      }
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(persistedAttachmentButton)})?.getAttribute('aria-expanded')`), 'true');
      await evaluate(`document.querySelector('#attachment-preview-panel button[aria-label="Close attachment preview"]')?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector('#attachment-preview-panel button[aria-label="Close attachment preview"]')`), true,
        'The attachment preview close action is keyboard reachable.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`!document.querySelector('#attachment-preview-panel') && document.activeElement === document.querySelector(${JSON.stringify(persistedAttachmentButton)})`),
        'attachment preview close and focus restoration');
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log(`${imageAttachmentOnly ? 'Image OCR attachment' : 'Attachment-only'} CDP flow passed with actual local Tesseract OCR and a deterministic local chat test adapter: scoped upload, saved message attachment ID, OCR-only disclosure, server-resolved context, no image-byte provider payload, reload, accessible preview and focus restoration. This verifies local OCR and UI/API integration, not vision inference.`);
      return;
    }
    if (attachmentDropOnly) {
      const droppedContent = `The saved attachment contains ${afterMarker}.\n`;
      const firstDrop = await dragFiles([{ name: 'dropped-fixture.md', content: droppedContent }], ['dragenter']);
      assert.equal(firstDrop.supported, true, 'Chrome supports file DataTransfer events for the production drag-and-drop check.');
      assert.deepEqual(firstDrop.types, ['Files']);
      assert.equal(firstDrop.prevented.dragenter, true, 'The app prevents the browser from navigating to a dropped file.');
      assert.equal(await evaluate(`document.querySelector('.composer-wrap')?.classList.contains('attachment-drop-active')`), true,
        'The composer announces a valid drag target.');
      const completedDrop = await dragFiles([{ name: 'dropped-fixture.md', content: droppedContent }], ['dragover', 'drop']);
      assert.equal(completedDrop.prevented.drop, true);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('.attachment-staged-item')?.textContent.includes('dropped-fixture.md'))`),
        'dropped attachment staging');
      assert.equal(await evaluate(`document.querySelector('.composer-wrap')?.classList.contains('attachment-drop-active')`), false,
        'The drop affordance clears after a drop.');

      await dragFiles([{ name: 'unsupported.exe', content: 'not a supported attachment' }]);
      await waitFor(async () => await evaluate(`document.querySelector('[role="alert"]')?.textContent.includes('unsupported.exe')`),
        'unsupported file drop rejection');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.attachment-staged-item')).some(item => item.textContent.includes('unsupported.exe'))`), false);

      await dragFiles([{ name: 'too-large.md', content: 'x'.repeat(2_000_001) }]);
      await waitFor(async () => await evaluate(`document.querySelector('[role="alert"]')?.textContent.includes('too-large.md')`),
        'oversized file drop rejection');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.attachment-staged-item')).some(item => item.textContent.includes('too-large.md'))`), false);

      const additionalFiles = Array.from({ length: 10 }, (_, index) => ({
        name: `count-${index + 1}.md`, content: `Attachment ${index + 1} for ${afterMarker}.\n`
      }));
      await dragFiles(additionalFiles);
      await waitFor(async () => await evaluate(`document.querySelectorAll('.attachment-staged-item').length === 10`), 'attachment count limit');
      assert.equal(await evaluate(`document.querySelector('[role="alert"]')?.textContent.includes('up to 10 files')`), true,
        'Dropped files respect the shared ten-file message limit.');
      await click('.send-button');
      const attachmentChipSelector = 'article.message.user button[data-message-attachment]';
      await waitFor(async () => await evaluate(`document.querySelectorAll(${JSON.stringify(attachmentChipSelector)}).length === 10`),
        'all dropped files persisted on the user message');
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('article.message.assistant .message-text')).some(node => node.textContent?.includes(${JSON.stringify(afterMarker)}))`),
        'server-resolved dropped attachment context');
      assert.equal(citationProviderContext.hasAttachmentContext, true,
        'Only server-resolved attachment chunks reach the deterministic local adapter.');

      const messagesResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages?limit=50`, { headers: smokeAuth });
      assert.equal(messagesResponse.status, 200);
      const savedMessages = (await messagesResponse.json()).messages;
      const savedUser = savedMessages.find(message => message.role === 'user' && message.attachments?.length === 10);
      assert.ok(savedUser?.id, 'The dropped attachments are bound to the durable user message.');
      await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/archive`, {
        method: 'POST', headers: smokeAuth
      }).then(response => assert.equal(response.status, 200, 'The conversation can be moved to read-only Archived state.'));
      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitSelector('.sidebar');
      await ensureChatWorkspace();
      await click('#conversation-view');
      await press('ArrowDown', 'ArrowDown', 40);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('#conversation-view')?.value === 'archived'`), 'archived conversation view');
      const archivedRow = `.conversation-item[data-conversation-id="${smokeConversation.id}"]`;
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(archivedRow)}))`), 'archived conversation row');
      await click(archivedRow);
      await waitFor(async () => await evaluate(`document.querySelector('#message-draft')?.disabled === true`), 'read-only archived composer');
      const rejectedReadOnlyDrop = await dragFiles([{ name: 'readonly.md', content: 'must not be staged' }]);
      assert.equal(rejectedReadOnlyDrop.prevented.drop, true, 'Read-only drops are prevented from opening in the browser.');
      await waitFor(async () => await evaluate(`document.querySelector('[role="alert"]')?.textContent.includes('active conversation')`),
        'read-only attachment drop rejection');
      assert.equal(await evaluate(`document.querySelector('.attachment-staging') === null`), true,
        'Read-only conversations do not stage dropped files.');
      assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
      console.log('Attachment drag-and-drop CDP flow passed: accessible drag state, ten-file cap, unsupported/oversized rejection, durable upload/context, and read-only drop denial. Deterministic adapter; no production inference.');
      return;
    }
    if (citationOnly) {
      const conversationUrl = `${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}`;
      const citationFetch = (url, init = {}) => fetch(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(10_000)
      });
      const diagnose = async () => evaluate(`JSON.stringify({
        path: location.pathname,
        heading: document.querySelector('.topbar h1')?.textContent ?? null,
        alerts: Array.from(document.querySelectorAll('[role=alert]'), node => node.textContent?.slice(0, 160)),
        citations: document.querySelectorAll('article.message.assistant [data-message-citation]').length,
        preview: Boolean(document.querySelector('.knowledge-source-preview')),
        focus: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? null
      })`).catch(() => 'page diagnostics unavailable');
      try {
        writeFileSync(knowledgeFile, `The smoke fixture now contains ${afterMarker} after an approved file change.\n`);
        await replace('#workspace-root', smokeWorkspace);
        await waitFor(async () => await evaluate(`Boolean(document.querySelector('.knowledge-panel .knowledge-actions .primary-button') && !document.querySelector('.knowledge-panel .knowledge-actions .primary-button').disabled)`), 'citation fixture index action');
        await click('.knowledge-panel .knowledge-actions .primary-button');
        await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes('1 files indexed')`), 'citation fixture indexing');

        const question = `smoke fixture now contains ${afterMarker}`;
        const searchResponse = await citationFetch(`${apiOrigin}/v1/projects/${smokeProject.id}/knowledge/search?q=${encodeURIComponent(question)}`, { headers: smokeAuth });
        assert.equal(searchResponse.status, 200, 'The indexed knowledge search route is available for the citation fixture.');
        const searchBody = await searchResponse.json();
        assert.equal(searchBody.results?.some(result => result.excerpt?.includes(afterMarker)), true,
          `The exact citation question finds the just-indexed source content; search result=${JSON.stringify(searchBody)}`);
        const userMessageResponse = await citationFetch(`${conversationUrl}/messages`, {
          method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
          body: JSON.stringify({ role: 'user', content: question })
        });
        assert.equal(userMessageResponse.status, 201, 'The citation question is durably saved before inference.');
        const citationChatResponse = await citationFetch(`${apiOrigin}/v1/chat`, {
          method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json' },
          body: JSON.stringify({
            messages: [{ role: 'user', content: question }],
            privacy: 'local-only', model: 'echa-citation-test-model', providerId: 'ollama',
            projectId: smokeProject.id, conversationId: smokeConversation.id
          })
        });
        assert.equal(citationChatResponse.status, 200, 'The scoped chat endpoint returns the deterministic local test-provider completion.');
        const citationChat = await citationChatResponse.json();
        const citationContent = citationChat.choices?.[0]?.message?.content;
        assert.equal(citationContent, `The indexed fixture states ${afterMarker}.`,
          `The backend strips the provider citation marker from visible assistant text (provider context flags=${JSON.stringify(citationProviderContext)}; returned citations=${citationChat.citations?.length ?? 0}).`);
        assert.equal(typeof citationChat.citationReceipt, 'string', 'A server-issued receipt binds the citation to this answer and conversation.');
        assert.equal(citationChat.citations?.length, 1, 'Project retrieval resolves the fixture label to one verified source.');
        assert.deepEqual(Object.keys(citationChat.citations[0]).sort(), ['endLine', 'sha256', 'sourceId', 'startLine'],
          'The response exposes only a minimal source reference, with no model-supplied path or URL.');
        const savedMessageResponse = await citationFetch(`${conversationUrl}/messages`, {
          method: 'POST',
          headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
          body: JSON.stringify({ role: 'assistant', content: citationContent, citationReceipt: citationChat.citationReceipt })
        });
        assert.equal(savedMessageResponse.status, 201, 'The server-issued receipt authorizes citation persistence.');
        const savedMessage = await savedMessageResponse.json();
        assert.deepEqual(savedMessage.citations, citationChat.citations, 'Verified citation metadata is stored with the assistant message.');

        await cdp.send('Page.reload', { ignoreCache: true });
        await waitSelector('#api-token');
        await type('#api-token', token);
        await click('.unlock-card .primary-button');
        await waitSelector('.sidebar');
      await ensureChatWorkspace();
        await waitFor(async () => await evaluate(`(() => {
          const item = document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]');
          if (!item) return false;
          item.click();
          return true;
        })()`), 'reopen saved citation conversation');
        const citationButton = `article.message.assistant button[data-message-citation="1"]`;
        await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(citationButton)}))`), 'persisted citation control');
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(citationButton)})?.getAttribute('aria-label')`),
          `Open cited source 1, lines ${citationChat.citations[0].startLine} to ${citationChat.citations[0].endLine}`,
          'The citation control exposes the source line range to assistive technology.');
        assert.equal(await evaluate(`document.querySelector('.message.assistant .message-citations')?.previousElementSibling?.classList.contains('message-text')`), true,
          'Citation controls render after the assistant Markdown.');
        assert.equal(await evaluate(`Boolean(document.querySelector('.message.assistant .message-text')?.textContent.includes('[[ECHA-CITATION:'))`), false,
          'Provider citation markers never appear as visible text.');

        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 1, mobile: true });
        await evaluate(`document.querySelector(${JSON.stringify(citationButton)})?.focus()`);
        assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(citationButton)})`), true,
          'The citation control is keyboard focusable.');
        await press('Enter', 'Enter', 13);
        await waitFor(async () => await evaluate(`document.querySelector('.knowledge-source-preview pre')?.textContent.includes(${JSON.stringify(afterMarker)})`), 'verified cited-source preview');
        assert.equal(await evaluate(`document.querySelector('.mobile-nav button:nth-child(3)')?.classList.contains('active')`), true,
          'Opening a source moves the mobile workspace to Activity.');
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(citationButton)})?.getAttribute('aria-expanded')`), 'true');
        await evaluate(`document.querySelector('.knowledge-source-preview button')?.focus()`);
        assert.equal(await evaluate(`document.activeElement === document.querySelector('.knowledge-source-preview button')`), true,
          'The source preview close control is keyboard focusable.');
        await press('Enter', 'Enter', 13);
        await waitFor(async () => await evaluate(`!document.querySelector('.knowledge-source-preview')`), 'source preview closing');
        await waitFor(async () => await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(citationButton)})`), 'citation trigger focus restoration');
        assert.equal(await evaluate(`document.querySelector('.mobile-nav button:nth-child(2)')?.classList.contains('active')`), true,
          'Closing the source restores the original mobile panel.');

        const staleMarker = `echaindexstale${randomBytes(6).toString('hex')}`;
        writeFileSync(knowledgeFile, `The smoke fixture changed after citation: ${staleMarker}.\n`);
        await press('Enter', 'Enter', 13);
        await waitFor(async () => await evaluate(`document.querySelector('.knowledge-source-error [role="alert"]')?.textContent.includes('changed or was removed')`), 'stale citation withholding');
        assert.equal(await evaluate(`Boolean(document.querySelector('.knowledge-source-preview'))`), false,
          'Changed source text is withheld from the old citation.');
        await evaluate('document.querySelector(".knowledge-source-dismiss")?.focus()');
        await press('Enter', 'Enter', 13);
        await waitFor(async () => await evaluate(`!document.querySelector('.knowledge-source-error') && document.activeElement === document.querySelector(${JSON.stringify(citationButton)})`),
          'stale citation notice dismissal and focus restoration');
        assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
        console.log('Citation-only CDP flow passed: project indexing and retrieval, real ECHA chat route with a deterministic test adapter, one-time receipt persistence, accessible source preview, mobile navigation, focus restoration, and stale-source withholding. This verifies application behavior, not production model inference.');
      } catch (error) {
        const state = await diagnose();
        throw new Error(`Citation-only CDP flow failed: ${error instanceof Error ? error.message : String(error)}; browser state=${state}`);
      }
      return;
    }
    const branchHistoryFixture = 'Return exactly the word OLD_RESPONSE_ONLY.';
    const seededMessageResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/messages`, {
      method: 'POST',
      headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
      body: JSON.stringify({ role: 'user', content: branchHistoryFixture })
    });
    assert.equal(seededMessageResponse.status, 201, 'A source message is seeded without invoking a model.');
    await click('.tasks-section .section-title-row button');
    await waitSelector('#task-objective');
    await click('#task-objective');
    for (const character of 'Track browser smoke') await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: character });
    await click('form:has(#task-objective) button[type="submit"]');
    await waitFor(async () => await evaluate('Array.from(document.querySelectorAll(".task-card p")).some(item => item.textContent === "Track browser smoke")'), 'task creation').catch(async error => {
      const details = await evaluate('JSON.stringify({error: document.querySelector("[role=alert]")?.textContent, tasks: Array.from(document.querySelectorAll(".task-card p")).map(item => item.textContent), form: Boolean(document.querySelector("#task-objective")), value: document.querySelector("#task-objective")?.value, valid: document.querySelector("#task-objective")?.checkValidity()})');
      throw new Error(`${error.message}: ${details}`);
    });
    await click('.task-card .danger');
    await waitFor(async () => (await evaluate('document.querySelector(".task-state")?.textContent')) === 'cancelled', 'task cancellation');
    const branchActionLabel = 'Create a branch with a copy of this conversation’s message history';
    assert.equal(await evaluate(`document.querySelector('.topbar-actions button[aria-label="Create a branch with a copy of this conversation’s message history"]')?.getAttribute('title')`),
      'Start a new conversation with a copy of this message history', 'The branch action explains that history is copied.');
    await click(`.topbar-actions button[aria-label=${JSON.stringify(branchActionLabel)}]`);
    await waitFor(async () => String(await evaluate('document.querySelector(".topbar h1")?.textContent')).includes('branch'), 'conversation branch');
    await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.message.user .message-text')).some(message => message.textContent.includes(${JSON.stringify(branchHistoryFixture)}))`),
      'inherited branch message history');
    assert.equal(await evaluate('document.querySelector(".notice[role=status]")?.textContent.includes("copy of this conversation’s message history")'), true,
      'The branch confirmation describes the copied history.');
    const readSmokeMessages = async conversationId => {
      const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${conversationId}/messages`, { headers: smokeAuth });
      assert.equal(response.status, 200, 'The isolated conversation history is available.');
      return (await response.json()).messages;
    };
    const initialBranchesResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations`, { headers: smokeAuth });
    assert.equal(initialBranchesResponse.status, 200);
    const initialBranches = (await initialBranchesResponse.json()).conversations;
    const historyBranch = initialBranches.find(conversation => conversation.parentId === smokeConversation.id);
    assert.ok(historyBranch, 'The visible branch is a child of the source conversation.');
    const historyBranchMessages = await readSmokeMessages(historyBranch.id);
    assert.deepEqual(historyBranchMessages.map(message => message.content), [branchHistoryFixture]);

    if (process.argv.includes('--live-inference') || process.argv.includes('--conversation-edit')) {
      const editButton = '.message.user button[aria-label^="Edit message: Return exactly the word OLD_RESPONSE_ONLY"]';
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(editButton)})?.getBoundingClientRect().width)`), 'mobile message edit action');
      assert.ok(String(await evaluate(`document.querySelector(${JSON.stringify(editButton)})?.getAttribute('aria-label')`)).includes(branchHistoryFixture.slice(0, 40)),
        'The edit action distinguishes same-day messages with a short excerpt.');
      await click(editButton);
      await waitSelector('textarea[aria-label="Edit message content"]');
      const mobileEditor = JSON.parse(await evaluate('JSON.stringify((() => { const editor = document.querySelector("textarea[aria-label=\\"Edit message content\\"]"); const bounds = editor?.getBoundingClientRect(); return {width: bounds?.width ?? 0, right: bounds?.right ?? 0, viewport: innerWidth}; })())'));
      assert.ok(mobileEditor.width > 0 && mobileEditor.right <= mobileEditor.viewport + 1, 'The inline editor fits the mobile viewport.');
      await click('.message-edit-form button[type="button"]');
      await waitFor(async () => !(await evaluate('Boolean(document.querySelector("textarea[aria-label=\\"Edit message content\\"]"))')), 'mobile edit cancellation');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

      const editedFixture = 'Return exactly the word READY.';
      await evaluate(`document.querySelector(${JSON.stringify(editButton)})?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(editButton)})`), true,
        'The user-message edit control receives keyboard focus.');
      await press('Enter', 'Enter', 13);
      await waitSelector('textarea[aria-label="Edit message content"]');
      assert.equal(await evaluate('document.activeElement?.matches("textarea[aria-label=\\"Edit message content\\"]")'), true,
        'Opening the editor moves focus to the message text field.');
      await replace('textarea[aria-label="Edit message content"]', editedFixture);
      await click('.message-edit-form button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.conversation-item[data-conversation-id="${historyBranch.id}"]')?.disabled === true`),
        'conversation navigation locked while saving and regenerating');
      await waitFor(async () => await evaluate(`(() => {
        const edited = Array.from(document.querySelectorAll('.message.user .message-text')).some(message => message.textContent.includes(${JSON.stringify(editedFixture)}));
        const answer = Array.from(document.querySelectorAll('.message.assistant:not(.streaming) .message-text')).some(message =>
          message.textContent.includes('READY') && !message.textContent.includes('OLD_RESPONSE_ONLY'));
        return edited && answer;
      })()`), 'edited message response regeneration', 60000).catch(async error => {
        const details = await evaluate(`JSON.stringify({
          title: document.querySelector('.topbar h1')?.textContent,
          alert: document.querySelector('[role=alert]')?.textContent,
          notice: document.querySelector('.notice[role=status]')?.textContent,
          user: Array.from(document.querySelectorAll('.message.user .message-text')).map(message => message.textContent),
          answer: Array.from(document.querySelectorAll('.message.assistant:not(.streaming) .message-text')).map(message => message.textContent),
          streaming: document.querySelector('.message.assistant.streaming .message-text')?.textContent,
          busy: Boolean(document.querySelector('.stop-button'))
        })`);
        throw new Error(`${error.message}; edited response state=${details}`);
      });
      assert.equal(await evaluate('Boolean(document.querySelector(".message.assistant:not(.streaming) button[aria-label=\\"Regenerate the latest answer in a new conversation branch\\"]"))'), true,
        'The latest answer exposes an accessible regenerate action.');
      const editedBranchesResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations`, { headers: smokeAuth });
      assert.equal(editedBranchesResponse.status, 200);
      const editedBranch = (await editedBranchesResponse.json()).conversations.find(conversation => conversation.parentId === historyBranch.id);
      assert.ok(editedBranch, 'Editing creates a child branch from the displayed transcript.');
      const editedBranchMessages = await readSmokeMessages(editedBranch.id);
      assert.deepEqual(editedBranchMessages.filter(message => message.role === 'user').map(message => message.content), [editedFixture]);
      const editedAnswers = editedBranchMessages.filter(message => message.role === 'assistant');
      assert.equal(editedAnswers.length, 1, 'The edited branch stores one regenerated answer.');
      assert.ok(editedAnswers[0]?.content.includes('READY'), 'The first answer follows the edited prompt.');
      assert.equal(editedAnswers[0]?.content.includes('OLD_RESPONSE_ONLY'), false, 'The first answer does not follow the source prompt.');

      await click(`.conversation-item[data-conversation-id="${historyBranch.id}"]`);
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(historyBranch.title)} && Array.from(document.querySelectorAll('.message.user .message-text')).some(message => message.textContent.includes(${JSON.stringify(branchHistoryFixture)}) && !message.textContent.includes(${JSON.stringify(editedFixture)}))`),
        'original branch transcript reloaded after edit');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.message.user .message-text')).some(message => message.textContent.includes(${JSON.stringify(branchHistoryFixture)}))`), true,
        'The parent transcript remains visible after navigating away and back.');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.message.user .message-text')).some(message => message.textContent.includes(${JSON.stringify(editedFixture)}))`), false,
        'The parent does not show the edited message.');
      await click(`.conversation-item[data-conversation-id="${editedBranch.id}"]`);
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(editedBranch.title)} && Array.from(document.querySelectorAll('.message.user .message-text')).some(message => message.textContent.includes(${JSON.stringify(editedFixture)})) && document.querySelector('.message.assistant:not(.streaming) .message-text')?.textContent.trim().length > 0`),
        'edited child reload after parent round-trip');

      await click('.message.assistant:not(.streaming) button[aria-label="Regenerate the latest answer in a new conversation branch"]');
      await waitFor(async () => await evaluate(`document.querySelector('.conversation-item[data-conversation-id="${editedBranch.id}"]')?.disabled === true`),
        'conversation switching locked while regenerating');
      const regeneratedBranch = await waitFor(async () => {
        const response = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations`, { headers: smokeAuth });
        if (!response.ok) return null;
        return (await response.json()).conversations.find(conversation => conversation.parentId === editedBranch.id) ?? null;
      }, 'regenerated child conversation');
      await waitFor(async () => await evaluate(`(() => {
        if (document.querySelector('.topbar h1')?.textContent !== ${JSON.stringify(regeneratedBranch.title)}) return false;
        const userMessages = Array.from(document.querySelectorAll('.message.user .message-text'));
        const answers = Array.from(document.querySelectorAll('.message.assistant:not(.streaming) .message-text'));
        return userMessages.length === 1 && userMessages[0].textContent.includes(${JSON.stringify(editedFixture)}) &&
          answers.some(message => message.textContent.includes('READY') && !message.textContent.includes('OLD_RESPONSE_ONLY'));
      })()`), 'answer regeneration from the existing user message', 60000);
      assert.ok(regeneratedBranch, 'Regenerating creates a child conversation rather than duplicating the user turn.');
      const regeneratedMessages = await readSmokeMessages(regeneratedBranch.id);
      assert.deepEqual(regeneratedMessages.filter(message => message.role === 'user').map(message => message.content), [editedFixture]);
      const regeneratedAnswers = regeneratedMessages.filter(message => message.role === 'assistant');
      assert.equal(regeneratedAnswers.length, 1);
      assert.ok(regeneratedAnswers[0]?.content.includes('READY'), 'The regenerated answer follows the edited prompt.');
      assert.equal(regeneratedAnswers[0]?.content.includes('OLD_RESPONSE_ONLY'), false, 'The regenerated answer excludes the source prompt response.');
      assert.equal((regeneratedBranch.title.match(/ · edit/g) ?? []).length, 1, 'The regenerated child title has one edit suffix.');
      assert.ok(regeneratedBranch.title.endsWith(' · edit'), 'The edit marker is a single trailing title suffix.');
      assert.equal(regeneratedMessages.filter(message => message.role === 'user')[0]?.id === editedBranchMessages.filter(message => message.role === 'user')[0]?.id, false,
        'The copied user turn has its child-conversation identity.');
      assert.deepEqual((await readSmokeMessages(historyBranch.id)).map(message => message.content), [branchHistoryFixture], 'The edit parent remains unchanged.');
      assert.deepEqual((await readSmokeMessages(smokeConversation.id)).map(message => message.content), [branchHistoryFixture], 'The original source conversation remains unchanged.');
      console.log('Conversation edit/regenerate CDP flow passed: mobile editor, edited child, regenerated child, no duplicate user turns, and unchanged parents.');
    }

    const lifecycleTitle = 'CDP lifecycle renamed';
    const conversationRow = conversationId => `.conversation-row:has(.conversation-item[data-conversation-id="${conversationId}"])`;
    const activeConversationPath = `/v1/projects/${smokeProject.id}/conversations`;
    async function selectConversationView(view) {
      await evaluate(`(() => { const select = document.querySelector('#conversation-view'); if (!select) return false; select.value = ${JSON.stringify(view)}; select.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await waitFor(async () => await evaluate(`document.querySelector('#conversation-view')?.value === ${JSON.stringify(view)}`), `select ${view} conversation view`);
    }
    const readConversationLists = async () => {
      const views = ['active', 'archived', 'trash', 'temporary'];
      const responses = await Promise.all(views.map(view => fetch(`${apiOrigin}${activeConversationPath}?view=${view}`, { headers: smokeAuth })));
      for (const response of responses) {
        assert.equal(response.status, 200, 'Every explicit conversation view is available.');
      }
      const bodies = await Promise.all(responses.map(response => response.json()));
      return Object.fromEntries(views.map((view, index) => [view, bodies[index].conversations]));
    };
    // Earlier workspace checks can leave the primary view outside Chat. The
    // sidebar selects a conversation without changing that primary view.
    await ensureChatWorkspace();
    const lifecycleConversationSelector = `.conversation-item[data-conversation-id="${smokeConversation.id}"]`;
    await evaluate(`document.querySelector(${JSON.stringify(lifecycleConversationSelector)})?.focus()`);
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(lifecycleConversationSelector)})`), true,
      'The lifecycle conversation can be selected with the keyboard.');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(smokeConversation.title)}`), 'open conversation for lifecycle rename').catch(async error => {
      const state = await evaluate(`JSON.stringify({ view: document.querySelector('.app-shell')?.dataset.primaryView,
        title: document.querySelector('.topbar h1')?.textContent,
        selected: document.querySelector('.conversation-item[aria-current="page"]')?.getAttribute('data-conversation-id') })`);
      throw new Error(`${error.message}; conversation state=${state}`);
    });
    await focusConversationActionByKeyboard(smokeConversation.id, smokeConversation.title, 'Rename');
    await press('Enter', 'Enter', 13);
    await waitSelector(`${conversationRow(smokeConversation.id)} .conversation-rename-form input`);
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(`${conversationRow(smokeConversation.id)} .conversation-rename-form input`)})`), true,
      'Opening rename moves focus to its labelled text field.');
    assert.equal(await accessibleName(`${conversationRow(smokeConversation.id)} .conversation-rename-form input`), 'Rename conversation',
      'The rename field has a screen-reader label.');
    const renameInputSelector = `${conversationRow(smokeConversation.id)} .conversation-rename-form input`;
    await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(renameInputSelector)}); input?.focus(); input?.select(); })()`);
    await cdp.send('Input.insertText', { text: lifecycleTitle });
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(renameInputSelector)})?.value === ${JSON.stringify(lifecycleTitle)}`), 'rename draft updated');
    const renamePause = await pauseApiRequest(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}`);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => renamePause.requestIds.length === 1, 'paused rename request');
    const renamePendingState = JSON.parse(await evaluate(`JSON.stringify({
      busy: document.querySelector('${conversationRow(smokeConversation.id)} .conversation-action-panel')?.getAttribute('aria-busy'),
      inputDisabled: document.querySelector('${conversationRow(smokeConversation.id)} .conversation-rename-form input')?.disabled,
      saveDisabled: document.querySelector('${conversationRow(smokeConversation.id)} .conversation-rename-form button[type="submit"]')?.disabled,
      filterDisabled: document.querySelector('#conversation-view')?.disabled,
      status: document.querySelector('${conversationRow(smokeConversation.id)} [role="status"]')?.textContent
    })`));
    assert.equal(renamePendingState.busy, 'true');
    assert.equal(renamePendingState.inputDisabled, true);
    assert.equal(renamePendingState.saveDisabled, true);
    assert.equal(renamePendingState.filterDisabled, true);
    assert.ok(renamePendingState.status.includes('Saving'), 'The pending rename is announced.');
    await evaluate(`document.querySelector('${conversationRow(smokeConversation.id)} .conversation-rename-form')?.requestSubmit()`);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(renamePause.requestIds.length, 1, 'Submitting again while rename is pending does not send a duplicate request.');
    await continueApiRequest(renamePause);
    await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(lifecycleTitle)} && document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]')?.textContent.includes(${JSON.stringify(lifecycleTitle)})`), 'conversation rename');
    assert.equal(await evaluate(`document.querySelector('.notice[role=status]')?.textContent.includes(${JSON.stringify(lifecycleTitle)})`), true,
      'Rename status is announced to assistive technology.');

    const archiveAction = await focusConversationActionByKeyboard(smokeConversation.id, lifecycleTitle, 'Archive');
    const archivePause = await pauseApiRequest(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/archive`);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => archivePause.requestIds.length === 1, 'paused archive request');
    const archivePendingState = JSON.parse(await evaluate(`JSON.stringify({
      busy: document.querySelector('${conversationRow(smokeConversation.id)} .conversation-action-panel')?.getAttribute('aria-busy'),
      actionDisabled: document.querySelector('${archiveAction}')?.disabled,
      moreDisabled: document.querySelector('${conversationRow(smokeConversation.id)} .conversation-action-toggle')?.disabled,
      status: document.querySelector('${conversationRow(smokeConversation.id)} [role="status"]')?.textContent
    })`));
    assert.equal(archivePendingState.busy, 'true');
    assert.equal(archivePendingState.actionDisabled, true);
    assert.equal(archivePendingState.moreDisabled, true);
    assert.ok(archivePendingState.status.includes('Archiving'), 'The pending archive is announced.');
    await continueApiRequest(archivePause);
    await waitFor(async () => await evaluate(`!document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]') && Boolean(document.querySelector('.conversation-item.selected'))`),
      'active conversation archive selects the next active conversation');
    assert.equal(await evaluate(`document.querySelector('.notice[role=status]')?.textContent.includes('Archived')`), true,
      'Archive status is announced to assistive technology.');
    const selectedAfterArchive = await evaluate('document.querySelector(".conversation-item.selected")?.getAttribute("data-conversation-id")');
    assert.ok(selectedAfterArchive && selectedAfterArchive !== smokeConversation.id, 'Archiving the active conversation selects a remaining active chat.');
    assert.equal(await evaluate(`document.activeElement?.getAttribute('data-conversation-id') === ${JSON.stringify(selectedAfterArchive)}`), true,
      'After archiving, keyboard focus moves to the selected remaining chat.');
    const listsAfterArchive = await readConversationLists();
    assert.equal(listsAfterArchive.active.some(conversation => conversation.id === smokeConversation.id), false,
      'The archived parent is excluded from the active conversation list.');
    assert.ok(listsAfterArchive.archived.some(conversation => conversation.id === smokeConversation.id && conversation.archivedAt),
      'The archived parent appears in the archived-only API list.');
    assert.ok(listsAfterArchive.active.some(conversation => conversation.id === historyBranch.id && conversation.parentId === smokeConversation.id),
      'Archiving the parent does not cascade to its active child.');
    assert.equal(await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${historyBranch.id}"]')) && document.querySelector('.conversation-row:has(.conversation-item[data-conversation-id="${historyBranch.id}"]) .conversation-parent-archived')?.textContent.includes('Parent archived')`), true,
      'The active child remains navigable and visibly identifies its archived parent.');

    const searchDetails = 'aside details:has(#conversation-message-query)';
    await evaluate(`document.querySelector(${JSON.stringify(searchDetails)})?.setAttribute('open', '')`);
    await type('#conversation-message-query', 'OLD_RESPONSE_ONLY');
    await click('form:has(#conversation-message-query) button[type="submit"]');
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${searchDetails} [role="status"]`)})?.textContent.includes('matches for')`), 'active-conversation message search');
    const activeSearchTitles = JSON.parse(await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('[aria-label="Message search matches"] li button'), button => button.textContent))`));
    assert.equal(activeSearchTitles.includes(lifecycleTitle), false, 'Active message search excludes the archived parent.');
    assert.ok(activeSearchTitles.some(title => title?.includes('branch')), 'Active message search can still find an active child copy.');

    await selectConversationView('archived');
    await waitFor(async () => await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]')) && document.querySelector('.conversation-list')?.getAttribute('aria-label') === 'Archived conversations'`),
      'archived conversation view');
    assert.equal(await evaluate(`document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]')?.textContent.includes(${JSON.stringify(lifecycleTitle)})`), true,
      'The archived conversation is visible in the archived sidebar list.');
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${searchDetails} [role="status"]`)})?.textContent.includes('matches for') && Array.from(document.querySelectorAll('[aria-label="Message search matches"] li button')).some(button => button.textContent === ${JSON.stringify(lifecycleTitle)})`),
      'archived-only message search results');

    await click(`.conversation-item[data-conversation-id="${smokeConversation.id}"]`);
    await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(lifecycleTitle)} && document.querySelector('.archived-chat-notice[role="status"]')?.textContent.includes('read-only')`),
      'archived conversation opens read-only');
    await waitSelector('.message.user button[aria-label^="Edit message: Return exactly the word OLD_RESPONSE_ONLY"]');
    const archivedControls = JSON.parse(await evaluate(`JSON.stringify({
      composerDisabled: document.querySelector('#message-draft')?.disabled,
      sendDisabled: document.querySelector('.send-button')?.disabled,
      branchDisabled: document.querySelector('.topbar-actions button[aria-label^="Create a branch"]')?.disabled,
      editDisabled: document.querySelector('.message.user button[aria-label^="Edit message:"]')?.disabled,
      retryVisible: Boolean(document.querySelector('.retry-button'))
    })`));
    assert.equal(archivedControls.composerDisabled, true, 'Archived conversation composer is disabled.');
    assert.equal(archivedControls.sendDisabled, true, 'Archived conversation send action is disabled.');
    assert.equal(archivedControls.branchDisabled, true, 'Archived conversation branch action is disabled.');
    assert.equal(archivedControls.editDisabled, true, 'Archived user-message edit action is disabled.');
    assert.equal(archivedControls.retryVisible, false, 'Archived conversation does not expose retry.');
    const restoreAction = await focusConversationActionByKeyboard(smokeConversation.id, lifecycleTitle, 'Restore to Active');
    const restorePause = await pauseApiRequest(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${smokeConversation.id}/restore`);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => restorePause.requestIds.length === 1, 'paused restore request');
    const restorePendingState = JSON.parse(await evaluate(`JSON.stringify({
      busy: document.querySelector('${conversationRow(smokeConversation.id)} .conversation-action-panel')?.getAttribute('aria-busy'),
      actionDisabled: document.querySelector('${restoreAction}')?.disabled,
      filterDisabled: document.querySelector('#conversation-view')?.disabled,
      status: document.querySelector('${conversationRow(smokeConversation.id)} [role="status"]')?.textContent
    })`));
    assert.equal(restorePendingState.busy, 'true');
    assert.equal(restorePendingState.actionDisabled, true);
    assert.equal(restorePendingState.filterDisabled, true);
    assert.ok(restorePendingState.status.includes('Restoring'), 'The pending restore is announced.');
    await continueApiRequest(restorePause);
    await waitFor(async () => await evaluate(`document.querySelector('#conversation-view')?.value === 'active' &&
      Boolean(document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]')) &&
      document.querySelector('.notice[role=status]')?.textContent.includes('Restored')`),
      'conversation restore');
    assert.equal(await evaluate(`document.activeElement?.id === 'conversation-view'`), true,
      'After restore, keyboard focus returns to the conversation-view selector.');
    const listsAfterRestore = await readConversationLists();
    assert.ok(listsAfterRestore.active.some(conversation => conversation.id === smokeConversation.id && conversation.archivedAt === null && conversation.title === lifecycleTitle),
      'Restore returns the renamed conversation to the active API list.');
    assert.equal(listsAfterRestore.archived.some(conversation => conversation.id === smokeConversation.id), false,
      'A restored conversation is excluded from the archived-only API list.');
    await waitFor(async () => await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]')) && document.querySelector('.conversation-list')?.getAttribute('aria-label') === 'Active conversations'`),
      'restored conversation in active sidebar list');
    assert.equal(await evaluate(`Boolean(document.querySelector('.conversation-row:has(.conversation-item[data-conversation-id="${historyBranch.id}"]) .conversation-parent-archived'))`), false,
      'Restoring the parent removes the archived-parent label from its active child.');

    await cdp.send('Page.reload', { ignoreCache: true });
    await waitSelector('#api-token');
    await type('#api-token', token);
    await click('.unlock-card .primary-button');
    await waitSelector('.sidebar');
      await ensureChatWorkspace();
    await waitFor(async () => await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]')) && Boolean(document.querySelector('.conversation-item[data-conversation-id="${historyBranch.id}"]'))`),
      'renamed parent and active child after reload');
    assert.equal(await evaluate(`document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"] .nav-text')?.textContent`), lifecycleTitle,
      'The reloaded UI renders the persisted renamed title.');
    const persistedLists = await readConversationLists();
    assert.ok(persistedLists.active.some(conversation => conversation.id === smokeConversation.id && conversation.title === lifecycleTitle && conversation.archivedAt === null),
      'The rename and restore survive a browser reload.');
    assert.ok(persistedLists.active.some(conversation => conversation.id === historyBranch.id && conversation.parentId === smokeConversation.id),
      'The parent-child relationship survives a browser reload.');
    assert.deepEqual((await readSmokeMessages(smokeConversation.id)).map(message => message.content), [branchHistoryFixture],
      'The restored parent retains its original message history.');
    assert.deepEqual((await readSmokeMessages(historyBranch.id)).map(message => message.content), [branchHistoryFixture],
      'The active child retains its copied message history after parent archive and restore.');

    const archivedViewFixtures = persistedLists.active;
    assert.ok(archivedViewFixtures.length > 0, 'The empty archived-view test has active conversation fixtures.');
    for (const conversation of archivedViewFixtures) {
      const response = await fetch(`${apiOrigin}${activeConversationPath}/${conversation.id}/archive`, { method: 'POST', headers: smokeAuth });
      assert.equal(response.status, 200, 'The isolated archived-view fixture is archived.');
    }
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitSelector('#api-token');
    await type('#api-token', token);
    await click('.unlock-card .primary-button');
    await waitSelector('.sidebar');
      await ensureChatWorkspace();
    await waitFor(async () => await evaluate(`document.querySelector('.conversation-list')?.getAttribute('aria-label') === 'Active conversations' && !document.querySelector('.conversation-item')`),
      'empty active conversation list');
    await selectConversationView('archived');
    await waitFor(async () => await evaluate(`document.querySelector('.conversation-list')?.getAttribute('aria-label') === 'Archived conversations' && document.querySelectorAll('.conversation-item').length === ${archivedViewFixtures.length}`),
      'archived-only list with no active chats');
    assert.equal(await evaluate('document.querySelector("#model-select")?.disabled'), false,
      'A model is available so the archived-only composer guard is meaningfully exercised.');
    assert.equal(await evaluate('document.querySelector("#message-draft")?.disabled'), true,
      'The composer is disabled when the archived-only view has no active chat.');
    assert.equal(await evaluate('document.querySelector(".send-button")?.disabled'), true,
      'The send action is disabled when an empty archived-only view would otherwise auto-create a chat.');
    assert.equal(await evaluate('document.querySelector(".archived-chat-notice[role=status]")?.textContent.includes("read-only")'), true,
      'The archived-only view explains why its selected conversation cannot be continued.');
    const activeBeforeBlockedSubmit = (await readConversationLists()).active;
    assert.equal(activeBeforeBlockedSubmit.length, 0);
    await evaluate('document.querySelector(".composer")?.requestSubmit()');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal((await readConversationLists()).active.length, 0,
      'Submitting the composer from an empty archived-only view does not create a hidden active conversation.');
    for (const conversation of archivedViewFixtures) {
      const response = await fetch(`${apiOrigin}${activeConversationPath}/${conversation.id}/restore`, { method: 'POST', headers: smokeAuth });
      assert.equal(response.status, 200, 'The archived-view fixture is restored after the guard assertion.');
    }
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitSelector('#api-token');
    await type('#api-token', token);
    await click('.unlock-card .primary-button');
    await waitSelector('.sidebar');
      await ensureChatWorkspace();
    await waitFor(async () => await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"] .nav-text')) && document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"] .nav-text').textContent === ${JSON.stringify(lifecycleTitle)}`),
      'restored active conversation after archived-only composer test');
    console.log('Conversation lifecycle CDP flow passed: accessible rename, active/archive list and search filters, parent-child isolation, focus/status announcements, restore, and reload persistence.');

    async function seedConversationMessage(conversationId, role, content) {
      const response = await fetch(`${apiOrigin}${activeConversationPath}/${conversationId}/messages`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ role, content })
      });
      assert.equal(response.status, 201, `The ${role} fixture message is stored.`);
      return response.json();
    }
    async function createUiConversation(title, marker) {
      await click('.chats-heading button');
      await waitSelector('#conversation-title');
      await type('#conversation-title', title);
      await click('form:has(#conversation-title) button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(title)}`), `create ${title}`);
      const lists = await readConversationLists();
      const conversation = lists.active.find(item => item.title === title);
      assert.ok(conversation, `The ${title} fixture is in Active.`);
      if (marker) {
        await seedConversationMessage(conversation.id, 'user', marker);
        await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.message.user .message-text')).some(message => message.textContent.includes(${JSON.stringify(marker)}))`), `${title} message renders`);
      }
      return conversation;
    }
    async function moveFixtureToTrash(conversation, title) {
      const action = await focusConversationActionByKeyboard(conversation.id, title, 'Move to Trash…');
      assert.equal(await accessibleName(action), 'Move to Trash…');
      await press('Enter', 'Enter', 13);
      const confirmation = `${conversationRow(conversation.id)} .conversation-confirmation`;
      await waitSelector(confirmation);
      const copy = await evaluate(`document.querySelector(${JSON.stringify(confirmation)})?.textContent`);
      assert.ok(copy.includes('Independent branches and copies remain and must be deleted separately.'), 'Trash confirmation explains that independent branch copies remain.');
      await waitFor(async () => await evaluate(`document.activeElement?.getAttribute('data-conversation-action') === 'Confirm move to Trash'`),
        'move-to-Trash confirmation focus');
      const pause = await pauseApiRequest(`${apiOrigin}${activeConversationPath}/${conversation.id}`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => pause.requestIds.length === 1, 'paused move-to-Trash request');
      const pending = JSON.parse(await evaluate(`JSON.stringify({
        busy: document.querySelector(${JSON.stringify(`${conversationRow(conversation.id)} .conversation-action-panel`)})?.getAttribute('aria-busy'),
        confirmDisabled: document.querySelector(${JSON.stringify(`${conversationRow(conversation.id)} [data-conversation-action="Confirm move to Trash"]`)})?.disabled,
        viewDisabled: document.querySelector('#conversation-view')?.disabled,
        status: document.querySelector(${JSON.stringify(`${conversationRow(conversation.id)} [role="status"]`)})?.textContent
      })`));
      assert.equal(pending.busy, 'true');
      assert.equal(pending.confirmDisabled, true);
      assert.equal(pending.viewDisabled, true);
      assert.ok(pending.status.includes('Moving to Trash'), 'The pending move is announced.');
      await continueApiRequest(pause);
      await waitFor(async () => await evaluate(`!document.querySelector('.conversation-item[data-conversation-id="${conversation.id}"]') && document.querySelector('.notice[role=status]')?.textContent.includes('Trash')`), 'conversation moves to Trash');
      return pause;
    }

    const temporaryMarker = 'TEMPORARY_ONLY_HISTORY_SENTINEL';
    const temporaryStart = '.temporary-chat-start';
    await evaluate(`document.querySelector(${JSON.stringify(temporaryStart)})?.focus()`);
    assert.equal(await accessibleName(temporaryStart), 'Start temporary chat', 'Temporary chat creation has a visible, accessible name.');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector('#conversation-view')?.value === 'temporary' && document.querySelector('.topbar h1')?.textContent === 'Temporary chat' && Boolean(document.querySelector('.temporary-chat-notice'))`),
      'temporary chat starts from the sidebar');
    const temporaryListsBeforeSeed = await readConversationLists();
    const temporaryConversation = temporaryListsBeforeSeed.temporary.find(item => item.isTemporary && item.title === 'Temporary chat');
    assert.ok(temporaryConversation, 'The explicit UI action creates a temporary conversation.');
    assert.equal(temporaryConversation.parentId, null);
    assert.equal(temporaryConversation.deletedAt, null);
    assert.ok(temporaryConversation.expiresAt, 'The temporary conversation has a server-provided expiry.');
    const temporaryExpiry = Date.parse(temporaryConversation.expiresAt);
    assert.ok(temporaryExpiry > Date.now() + 23 * 60 * 60_000 && temporaryExpiry <= Date.now() + 24 * 60 * 60_000 + 10_000,
      'The temporary expiry is one fixed 24-hour period from creation.');
    assert.equal(await evaluate(`document.querySelector('.conversation-row[data-conversation-row-id="${temporaryConversation.id}"] .conversation-state-badge.temporary')?.textContent.includes('Expires')`), true,
      'The sidebar visibly labels the temporary expiry.');
    assert.equal(await evaluate(`document.querySelector('.temporary-chat-notice')?.textContent.includes('excluded from saved memory') && document.querySelector('.temporary-chat-notice')?.textContent.includes('SQLite journals or retained backups')`), true,
      'The active temporary chat discloses memory exclusion and the local database retention limitation.');
    await seedConversationMessage(temporaryConversation.id, 'user', temporaryMarker);
    await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.message.user .message-text')).some(message => message.textContent.includes(${JSON.stringify(temporaryMarker)}))`), 'temporary message appears in its chat');
    const temporaryLists = await readConversationLists();
    assert.equal(temporaryLists.active.some(item => item.id === temporaryConversation.id), false, 'Temporary chat is excluded from Active history.');
    assert.equal(temporaryLists.archived.some(item => item.id === temporaryConversation.id), false, 'Temporary chat is excluded from Archived history.');
    assert.equal(temporaryLists.trash.some(item => item.id === temporaryConversation.id), false, 'Temporary chat is excluded from Trash.');
    assert.ok(temporaryLists.temporary.some(item => item.id === temporaryConversation.id), 'Temporary chat is available in the Temporary view.');
    const activeTemporarySearch = await (await fetch(`${apiOrigin}${activeConversationPath}/search?${new URLSearchParams({ q: temporaryMarker, view: 'active' })}`, { headers: smokeAuth })).json();
    const temporarySearch = await (await fetch(`${apiOrigin}${activeConversationPath}/search?${new URLSearchParams({ q: temporaryMarker, view: 'temporary' })}`, { headers: smokeAuth })).json();
    assert.equal(activeTemporarySearch.matches.length, 0, 'Normal history search excludes temporary messages.');
    assert.equal(temporarySearch.matches.length, 1, 'Temporary view search can find its own message.');
    const temporaryTaskControls = JSON.parse(await evaluate(`JSON.stringify({
      newTaskDisabled: document.querySelector('#tasks-heading')?.closest('.section-title-row')?.querySelector('button')?.disabled,
      runTaskDisabled: document.querySelector('.tasks-section button.primary-button')?.disabled,
      taskDisclosure: document.querySelector('.tasks-section .temporary-task-guard[role="status"]')?.textContent
    })`));
    assert.equal(temporaryTaskControls.newTaskDisabled, true, 'Temporary chats cannot create durable task records.');
    assert.equal(temporaryTaskControls.runTaskDisabled, true, 'Temporary chats cannot start durable agent runs.');
    assert.ok(temporaryTaskControls.taskDisclosure?.includes('Switch the conversation view to Active'), 'The task area explains why those actions are blocked.');
    const lifecycleSearchDetails = 'aside details:has(#conversation-message-query)';
    await evaluate(`document.querySelector(${JSON.stringify(lifecycleSearchDetails)})?.setAttribute('open', '')`);
    await replace('#conversation-message-query', temporaryMarker);
    await click('form:has(#conversation-message-query) button[type="submit"]');
    await waitFor(async () => await evaluate(`document.querySelector('[aria-label="Message search matches"] li button')?.textContent === 'Temporary chat'`), 'temporary-only search result');
    await selectConversationView('active');
    await waitFor(async () => await evaluate(`!document.querySelector('.conversation-item[data-conversation-id="${temporaryConversation.id}"]')`), 'temporary chat stays out of active UI history');
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${lifecycleSearchDetails} [role="status"]`)})?.textContent.includes('matches for')`), 'active search refresh after view change');
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('[aria-label="Message search matches"] li button')).some(button => button.textContent === 'Temporary chat')`), false,
      'The active search UI does not surface temporary chat.');
    await selectConversationView('temporary');
    await waitFor(async () => await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${temporaryConversation.id}"]'))`), 'return to temporary chat view');
    const temporaryEndAction = await focusConversationActionByKeyboard(temporaryConversation.id, 'Temporary chat', 'End temporary chat…');
    await press('Enter', 'Enter', 13);
    const temporaryConfirm = `${conversationRow(temporaryConversation.id)} .conversation-confirmation`;
    await waitSelector(temporaryConfirm);
    assert.ok((await evaluate(`document.querySelector(${JSON.stringify(temporaryConfirm)})?.textContent`)).includes('cannot be restored'), 'Ending a temporary chat requires an irreversible-action confirmation.');
    await waitFor(async () => await evaluate(`document.activeElement?.getAttribute('data-conversation-action') === 'Confirm end temporary chat'`),
      'temporary end confirmation focus');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`!document.querySelector('.conversation-item[data-conversation-id="${temporaryConversation.id}"]')`), 'temporary chat ends and disappears from its view');
    await waitFor(async () => conversationLifecycleResponses.some(item => item.method === 'DELETE' && item.path.endsWith(`/${temporaryConversation.id}`) && item.status === 204),
      'temporary chat DELETE returns 204');
    assert.ok(temporaryEndAction.includes('End temporary chat'), 'The temporary end action was keyboard selected.');
    assert.equal((await readConversationLists()).temporary.some(item => item.id === temporaryConversation.id), false, 'Ended temporary chat is immediately absent from its view.');

    // Shorten a second isolated temporary conversation's expiry in the smoke database,
    // then let the real UI timer reach the boundary while that conversation is open.
    await click(temporaryStart);
    await waitFor(async () => await evaluate(`document.querySelector('#conversation-view')?.value === 'temporary' && document.querySelector('.topbar h1')?.textContent === 'Temporary chat'`),
      'create temporary expiry-boundary fixture');
    const expiryFixture = (await readConversationLists()).temporary.find(item => item.isTemporary && item.id !== temporaryConversation.id);
    assert.ok(expiryFixture?.expiresAt, 'A distinct temporary expiry-boundary fixture exists.');
    const expiryDatabase = new DatabaseSync(apiEnv.ECHA_DB_PATH);
    try {
      expiryDatabase.exec('PRAGMA busy_timeout = 5000');
      const shortenedExpiry = new Date(Date.now() + 8_000).toISOString();
      const updatedExpiry = expiryDatabase.prepare('UPDATE conversations SET expires_at=? WHERE project_id=? AND id=? AND is_temporary=1 AND deleted_at IS NULL')
        .run(shortenedExpiry, smokeProject.id, expiryFixture.id);
      assert.equal(Number(updatedExpiry.changes), 1, 'The isolated smoke fixture expiry is shortened.');
    } finally { expiryDatabase.close(); }
    await selectConversationView('active');
    await selectConversationView('temporary');
    await waitFor(async () => await evaluate(`document.querySelector('.conversation-item[data-conversation-id="${expiryFixture.id}"]') && document.querySelector('.topbar h1')?.textContent === 'Temporary chat'`),
      'open temporary chat with shortened expiry');
    assert.equal(await evaluate('document.querySelector(".composer textarea")?.disabled'), false,
      'The composer remains available before the expiry boundary.');
    await waitFor(async () => await evaluate(`!document.querySelector('.conversation-item[data-conversation-id="${expiryFixture.id}"]') &&
      document.querySelector('.composer textarea')?.disabled === true && document.querySelector('.send-button')?.disabled === true &&
      document.querySelector('.notice[role="status"]')?.textContent.includes('expired and is now read-only')`),
    'temporary expiry boundary clears the open composer and refreshes its view', 20_000);
    const expiredWrite = await fetch(`${apiOrigin}${activeConversationPath}/${expiryFixture.id}/messages`, {
      method: 'POST',
      headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
      body: JSON.stringify({ role: 'user', content: 'EXPIRED_TEMPORARY_WRITE_MUST_BE_REJECTED' })
    });
    assert.ok(expiredWrite.status === 404 || expiredWrite.status === 409,
      `The server rejects post-expiry writes (observed HTTP ${expiredWrite.status}).`);
    assert.equal((await readConversationLists()).temporary.some(item => item.id === expiryFixture.id), false,
      'Expired temporary chats stay out of the refreshed Temporary view.');
    await selectConversationView('active');

    const trashFixture = await createUiConversation('Trash lifecycle fixture', 'TRASH_LIFECYCLE_MARKER');
    await moveFixtureToTrash(trashFixture, trashFixture.title);
    const movedToTrashLists = await readConversationLists();
    assert.equal(movedToTrashLists.active.some(item => item.id === trashFixture.id), false);
    assert.ok(movedToTrashLists.trash.some(item => item.id === trashFixture.id && item.deletedAt), 'Persistent DELETE moves the selected chat to Trash.');
    await selectConversationView('trash');
    await waitFor(async () => await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${trashFixture.id}"]')) && document.querySelector('.conversation-row[data-conversation-row-id="${trashFixture.id}"] .conversation-state-badge.deleted')?.textContent === 'In Trash'`), 'Trash view shows the deleted chat');
    await focusConversationActionByKeyboard(trashFixture.id, trashFixture.title, 'Restore from Trash');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector('#conversation-view')?.value === 'active' && Boolean(document.querySelector('.conversation-item[data-conversation-id="${trashFixture.id}"]')?.textContent.includes(${JSON.stringify(trashFixture.title)}))`), 'restore moves the chat back to its prior active state');
    const restoredTrashLists = await readConversationLists();
    assert.ok(restoredTrashLists.active.some(item => item.id === trashFixture.id && item.deletedAt === null), 'Undelete restores the conversation to Active.');
    assert.equal(restoredTrashLists.trash.some(item => item.id === trashFixture.id), false, 'Restored chat leaves Trash.');

    const purgeFixture = await createUiConversation('Permanent purge fixture', 'PURGE_LIFECYCLE_MARKER');
    await moveFixtureToTrash(purgeFixture, purgeFixture.title);
    await selectConversationView('trash');
    await waitFor(async () => await evaluate(`Boolean(document.querySelector('.conversation-item[data-conversation-id="${purgeFixture.id}"]'))`), 'purge fixture in Trash');
    await focusConversationActionByKeyboard(purgeFixture.id, purgeFixture.title, 'Delete permanently…');
    await press('Enter', 'Enter', 13);
    const purgeConfirm = `${conversationRow(purgeFixture.id)} .conversation-confirmation`;
    await waitSelector(purgeConfirm);
    const purgeWarning = await evaluate(`document.querySelector(${JSON.stringify(purgeConfirm)})?.textContent`);
    assert.ok(purgeWarning.includes('This cannot be undone') && purgeWarning.includes('Independent branches and copies remain'),
      'Permanent purge requires an accessible confirmation that names the irreversible effect and independent copies.');
    await waitFor(async () => await evaluate(`document.activeElement?.getAttribute('data-conversation-action') === 'Confirm permanent deletion'`),
      'permanent purge confirmation focus');
    const purgePath = `${activeConversationPath}/${purgeFixture.id}/permanent`;
    const purgePause = await pauseApiRequest(`${apiOrigin}${purgePath}`);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => purgePause.requestIds.length === 1, 'paused permanent purge request');
    await continueApiRequest(purgePause);
    await waitFor(async () => await evaluate(`!document.querySelector('.conversation-item[data-conversation-id="${purgeFixture.id}"]')`), 'permanently purged chat leaves Trash');
    await waitFor(async () => conversationLifecycleResponses.some(item => item.method === 'DELETE' && item.path.endsWith(`/${purgeFixture.id}/permanent`) && item.status === 204),
      'permanent purge returns 204');
    assert.equal((await readConversationLists()).trash.some(item => item.id === purgeFixture.id), false, 'Permanently purged chat is absent from Trash.');
    const purgedMessages = await fetch(`${apiOrigin}${activeConversationPath}/${purgeFixture.id}/messages`, { headers: smokeAuth });
    assert.equal(purgedMessages.status, 404, 'Permanent purge removes the selected chat history endpoint.');
    await selectConversationView('active');
    console.log('Conversation lifecycle CDP flow passed: four views, temporary expiry boundary/exclusion, task guard, trash/restore, confirmed permanent purge, keyboard focus and independent branch disclosure.');

    if (production) {
      const markdownConversationTitle = 'Markdown code controls fixture';
      await click('.chats-heading button');
      await waitSelector('#conversation-title');
      await type('#conversation-title', markdownConversationTitle);
      await click('form:has(#conversation-title) button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(markdownConversationTitle)}`), 'Markdown fixture conversation creation');
      const markdownConversationListResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations`, { headers: smokeAuth });
      assert.equal(markdownConversationListResponse.status, 200);
      const markdownConversation = (await markdownConversationListResponse.json()).conversations
        .find(conversation => conversation.title === markdownConversationTitle);
      assert.ok(markdownConversation, 'The separate Markdown controls conversation is created.');
      const exactCodeSource = 'const copiedValue = "clipboard fixture";\nconsole.log(copiedValue);';
      const longCodeSource = Array.from({ length: 30 }, (_, index) => `// expansion fixture line ${index + 1}`).join('\n');
      const markdownFixture = [
        'Copy this code block.',
        '',
        '```js',
        exactCodeSource,
        '```',
        '',
        'Expand this long code block.',
        '',
        '```text',
        longCodeSource,
        '```',
        '',
        'Inline equation: $e^{i\\pi} + 1 = 0$.',
        '',
        '$$',
        '\\int_0^1 x^2\\,dx = \\frac{1}{3}',
        '$$',
        '',
        'Untrusted equation: $\\href{https://evil.example/track}{click}$.',
        '',
        '$\\htmlClass{echa-cdp-attack}{x}$'
      ].join('\n');
      const markdownMessageResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations/${markdownConversation.id}/messages`, {
        method: 'POST',
        headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ role: 'assistant', content: markdownFixture })
      });
      assert.equal(markdownMessageResponse.status, 201, 'The isolated Markdown fixture message is saved without inference.');
      await evaluate(`document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(lifecycleTitle)}`), 'existing conversation before reopening Markdown fixture');
      await evaluate(`document.querySelector('.conversation-item[data-conversation-id="${markdownConversation.id}"]')?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(markdownConversationTitle)}`), 'Markdown fixture conversation');

      const copySelector = '.message.assistant button[aria-label="Copy js code"]';
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(copySelector)}))`), 'fenced code copy button');
      const highlightedJavaScriptSelector = '.message.assistant section[aria-label="js code block"] pre code';
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(`${highlightedJavaScriptSelector} [data-syntax-token]`)}))`),
        'lazy Shiki tokens for a saved JavaScript block', 15000).catch(async error => {
          const dom = await evaluate(`JSON.stringify((() => { const code = document.querySelector(${JSON.stringify(highlightedJavaScriptSelector)});
            const block = document.querySelector('.message.assistant section[aria-label="js code block"]');
            return { code: code?.textContent, markup: code?.innerHTML?.slice(0, 240), status: block?.getAttribute('data-syntax-status'),
              failure: block?.getAttribute('data-syntax-failure'), resources: performance.getEntriesByType('resource')
              .map(entry => entry.name).filter(name => name.includes('javascript') || name.includes('wasm') || name.includes('core-')).slice(-10) };
          })())`);
          throw new Error(`${error.message}; runtime=${runtimeIssueDetails.join(' | ') || 'none'}; failed-assets=${failedBrowserAssets.join(' | ') || 'none'}; dom=${dom}`);
        });
      const syntaxResult = JSON.parse(await evaluate(`JSON.stringify((() => {
        const javascript = document.querySelector(${JSON.stringify(highlightedJavaScriptSelector)});
        const plainText = document.querySelector('.message.assistant section[aria-label="text code block"] pre code');
        return { javascriptText: javascript?.textContent, javascriptTokens: javascript?.querySelectorAll('[data-syntax-token]').length,
          javascriptColors: Array.from(javascript?.querySelectorAll('[data-syntax-token]') ?? []).some(token => Boolean(token.style.color)),
          plainText: plainText?.textContent, plainTokens: plainText?.querySelectorAll('[data-syntax-token]').length ?? 0 };
      })())`));
      assert.equal(syntaxResult.javascriptText, `${exactCodeSource}\n`, 'React token spans preserve the rendered JavaScript text, including Markdown’s code-line terminator.');
      assert.ok(syntaxResult.javascriptTokens > 0, 'Saved JavaScript is represented by token spans.');
      assert.equal(syntaxResult.javascriptColors, true, 'The saved JavaScript token spans use theme colors.');
      assert.equal(syntaxResult.plainText, `${longCodeSource}\n`, 'Unsupported prose code preserves its complete text, including Markdown’s code-line terminator.');
      assert.equal(syntaxResult.plainTokens, 0, 'Unknown or prose languages remain plain text.');

      await waitFor(async () => await evaluate(`document.querySelectorAll('.message.assistant .katex-mathml math').length === 4`), 'saved inline, display, and untrusted MathML').catch(async error => {
        const diagnostic = await evaluate(`JSON.stringify({messages:Array.from(document.querySelectorAll('.message.assistant .message-text')).map(node => node.textContent?.slice(0,1000)),
          mathml:document.querySelectorAll('.message.assistant .katex-mathml math').length,
          katex:document.querySelectorAll('.message.assistant .katex').length,
          display:document.querySelectorAll('.message.assistant .katex-display').length,
          markdown:document.querySelector('.message.assistant .echa-markdown')?.innerHTML.slice(-1800),
          assets:performance.getEntriesByType('resource').map(entry => entry.name).filter(name => name.includes('markdown') || name.includes('.css')).slice(-8),
          errors:${JSON.stringify(runtimeIssueDetails.slice(-8))}})`);
        throw new Error(`${error.message}; DOM=${diagnostic}`);
      });
      const mathResult = JSON.parse(await evaluate(`JSON.stringify((() => {
        const display = document.querySelector('.message.assistant .katex-display');
        const visibleMath = Array.from(document.querySelectorAll('.message.assistant .katex-html'));
        const mathml = Array.from(document.querySelectorAll('.message.assistant .katex-mathml math'));
        const activeLink = Array.from(document.querySelectorAll('.message.assistant .echa-markdown a'))
          .some(link => link.href.startsWith('https://evil.example/'));
        const activeImage = Array.from(document.querySelectorAll('.message.assistant .echa-markdown img'))
          .some(image => image.src.startsWith('https://evil.example/'));
        const injectedClass = Array.from(document.querySelectorAll('.message.assistant .echa-markdown *'))
          .some(node => node.classList.contains('echa-cdp-attack'));
        return {displayRole: display?.getAttribute('role'), displayName: display?.getAttribute('aria-label'), displayTabIndex: display?.getAttribute('tabindex'),
          overflowX: display ? getComputedStyle(display).overflowX : null,
          mathmlCount: mathml.length, htmlHidden: visibleMath.every(node => node.getAttribute('aria-hidden') === 'true'),
          activeLink, activeImage, injectedClass};
      })())`));
      assert.equal(mathResult.mathmlCount, 4, 'The saved response contains inline, display, and safely rejected untrusted MathML.');
      assert.equal(mathResult.htmlHidden, true, 'The visual KaTeX layer is hidden from assistive technology while semantic MathML remains available.');
      assert.equal(mathResult.displayRole, 'group', 'The horizontally scrollable equation has a non-landmark group role.');
      assert.equal(mathResult.displayName, 'Displayed equation', 'The focusable display equation has an accessible name.');
      assert.equal(mathResult.displayTabIndex, '0', 'The display equation can receive keyboard focus.');
      assert.equal(mathResult.overflowX, 'auto', 'Wide equations can be scrolled horizontally without widening the message.');
      assert.equal(mathResult.activeLink, false, 'Untrusted KaTeX link commands do not become navigable links.');
      assert.equal(mathResult.activeImage, false, 'Untrusted KaTeX image commands do not load remote images.');
      assert.equal(mathResult.injectedClass, false, 'Untrusted KaTeX HTML class commands do not inject DOM classes.');
      await evaluate(`document.querySelector('.message.assistant .katex-display')?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector('.message.assistant .katex-display')`), true,
        'The display equation accepts keyboard focus in the real browser.');
      console.log('Saved math CDP flow passed: MathML, display-equation keyboard focus and horizontal scrolling, with untrusted KaTeX links, images and HTML extensions blocked.');
      const codexStatusButton = 'section[aria-labelledby="codex-app-server-heading"] button';
      const messagesBeforeCodexProbe = await evaluate(`document.querySelectorAll('article.message').length`);
      await click(codexStatusButton);
      await waitFor(async () => await evaluate(`Boolean(document.querySelector('section[aria-labelledby="codex-app-server-heading"] [role="status"]'))`), 'Codex App Server status');
      const codexStatus = await evaluate(`document.querySelector('section[aria-labelledby="codex-app-server-heading"] [role="status"]')?.textContent ?? ''`);
      assert.match(String(codexStatus), /Connected over stdio/);
      assert.match(String(codexStatus), /Inference was not started/);
      assert.equal(await evaluate(`document.querySelectorAll('article.message').length`), messagesBeforeCodexProbe,
        'The connection probe does not create a chat message or run a task.');
      console.log('Codex App Server UI CDP flow passed: authenticated local stdio probe reports readiness without starting inference or changing the conversation.');
      await evaluate(`document.querySelector(${JSON.stringify(copySelector)})?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(copySelector)})`), true,
        'The code copy action is keyboard focusable.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.message.assistant [role="status"]')).some(node => node.textContent.includes('Code copied to clipboard.'))`), 'clipboard copy status');
      const clipboardText = await evaluateAsync('navigator.clipboard.readText()');
      const windowsClipboardSource = `${exactCodeSource.replace(/\n/g, '\r\n')}\r\n`;
      assert.equal(clipboardText, windowsClipboardSource, 'The browser clipboard contains the exact fenced source text with native Windows line endings.');

      const expandSelector = '.message.assistant button[aria-expanded]';
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(expandSelector)}))`), 'long code expansion control');
      const initialExpansion = JSON.parse(await evaluate(`JSON.stringify((() => {
        const button = document.querySelector(${JSON.stringify(expandSelector)});
        const contentId = button?.getAttribute('aria-controls');
        const content = contentId ? document.getElementById(contentId) : null;
        return { expanded: button?.getAttribute('aria-expanded'), contentTag: content?.tagName, height: content?.clientHeight, fullHeight: content?.scrollHeight };
      })())`));
      assert.equal(initialExpansion.expanded, 'false', 'Long code starts collapsed.');
      assert.equal(initialExpansion.contentTag, 'PRE', 'The expansion control references its code content region.');
      assert.ok(initialExpansion.fullHeight > initialExpansion.height, 'The collapsed code region is visibly clipped.');
      await evaluate(`document.querySelector(${JSON.stringify(expandSelector)})?.focus()`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(expandSelector)})?.getAttribute('aria-expanded') === 'true'`), 'long code expanded state');
      assert.equal(await evaluate(`Boolean(document.getElementById(document.querySelector(${JSON.stringify(expandSelector)})?.getAttribute('aria-controls')))`), true,
        'The expanded control retains its matching content target.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(expandSelector)})?.getAttribute('aria-expanded') === 'false'`), 'long code collapsed state');
      console.log('Markdown code controls CDP flow passed: keyboard copy matches the fenced source in the real clipboard; long-block expansion toggles and controls its content region.');
      if (process.argv.includes('--streaming-markdown-only')) {
        const streamConversationTitle = 'Progressive Markdown stream fixture';
        await evaluate(`(() => {
          const nativeFetch = window.fetch.bind(window);
          const streamFrames = [
            JSON.stringify({ choices: [{ delta: { content: '# Progressive answer' } }] }),
            JSON.stringify({ choices: [{ delta: { content: '\\n\\nThe **safe** renderer updates as the response grows.' } }] }),
            JSON.stringify({ choices: [{ delta: { content: '\\n\\n- first item\\n- second item' } }] }),
            JSON.stringify({ choices: [{ delta: { content: '\\n\\n<script>alert(1)</script> [unsafe](javascript:alert(1))' } }] }),
            JSON.stringify({ choices: [{ delta: { content: '\\n\\n~~~ts\\nconst streamMarker = true;' } }] }),
            JSON.stringify({ choices: [{ delta: { content: '\\n~~~' } }] }),
            '[DONE]'
          ];
          window.__echaStreamingAdapter = { requestBody: null, complete: false };
          window.__echaNativeFetch = nativeFetch;
          window.fetch = async (input, init = {}) => {
            const requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            const pathname = new URL(requestUrl, location.href).pathname;
            if (pathname === '/v1/models') {
              return Response.json({ providers: [{ providerId: 'echa-stream-test', status: 'available',
                models: [{ id: 'local-markdown-fixture', providerId: 'echa-stream-test', kind: 'local' }] }] });
            }
            if (pathname === '/v1/chat/stream') {
              window.__echaStreamingAdapter.requestBody = JSON.parse(String(init.body));
              const encoder = new TextEncoder();
              let index = 0;
              let timer;
              return new Response(new ReadableStream({
                start(controller) {
                  const push = () => {
                    if (init.signal?.aborted) { controller.error(new DOMException('Aborted', 'AbortError')); return; }
                    if (index >= streamFrames.length) {
                      window.__echaStreamingAdapter.complete = true;
                      controller.close();
                      return;
                    }
                    controller.enqueue(encoder.encode('data: ' + streamFrames[index] + '\\n\\n'));
                    if (streamFrames[index] === '[DONE]') window.__echaStreamingAdapter.complete = true;
                    index += 1;
                    timer = setTimeout(push, index === 1 ? 800 : 450);
                  };
                  timer = setTimeout(push, 120);
                },
                cancel() { if (timer) clearTimeout(timer); }
              }), { headers: { 'content-type': 'text/event-stream' } });
            }
            return nativeFetch(input, init);
          };
          return true;
        })()`);
        await click('section[aria-labelledby="model-heading"] button');
        await waitFor(async () => await evaluate(`Array.from(document.querySelector('#model-select')?.options ?? []).some(option => option.textContent.includes('local-markdown-fixture'))`),
          'deterministic streaming adapter model');
        await click('.chats-heading button');
        await waitSelector('#conversation-title');
        await type('#conversation-title', streamConversationTitle);
        await click('form:has(#conversation-title) button[type="submit"]');
        await waitFor(async () => await evaluate(`document.querySelector('.topbar h1')?.textContent === ${JSON.stringify(streamConversationTitle)}`),
          'progressive Markdown conversation');
        const streamConversationResponse = await fetch(`${apiOrigin}/v1/projects/${smokeProject.id}/conversations`, { headers: smokeAuth });
        assert.equal(streamConversationResponse.status, 200);
        const streamConversation = (await streamConversationResponse.json()).conversations.find(conversation => conversation.title === streamConversationTitle);
        assert.ok(streamConversation);
        await type('#message-draft', 'Return a short Markdown answer.');
        await click('.send-button');
        await waitFor(async () => await evaluate(`document.querySelector('.message.assistant.streaming .echa-markdown h1')?.textContent === 'Progressive answer'`),
          'first progressive Markdown heading', 10000);
        assert.equal(await evaluate(`Boolean(document.querySelector('.message.assistant.streaming .echa-markdown strong'))`), false,
          'The first Markdown prefix appears before the later formatting delta.');
        assert.equal(await evaluate(`document.querySelector('.message.assistant.streaming .message-text')?.getAttribute('aria-live')`), 'off',
          'Rapid Markdown body changes are not announced as a live region.');
        assert.equal(await evaluate(`document.querySelector('.message.assistant.streaming [role="status"]')?.textContent`), 'ECHA is streaming a response.');
        await waitFor(async () => await evaluate(`Boolean(document.querySelector('.message.assistant.streaming .echa-markdown strong'))`),
          'progressive Markdown emphasis', 10000);
        await waitFor(async () => await evaluate(`document.querySelectorAll('.message.assistant.streaming .echa-markdown li').length === 2`),
          'progressive Markdown list', 10000);
        await waitFor(async () => await evaluate(`document.querySelector('.message.assistant.streaming pre code')?.textContent.includes('streamMarker')`),
          'plain-text code while the response is streaming', 10000);
        assert.equal(await evaluate(`document.querySelectorAll('.message.assistant.streaming [data-syntax-token]').length`), 0,
          'Partial streamed code stays plain text and does not invoke syntax highlighting.');
        await waitFor(async () => await evaluate(`window.__echaStreamingAdapter?.complete === true`), 'test stream completion', 10000);
        await waitFor(async () => await evaluate(`Boolean(document.querySelector('.message.assistant:not(.streaming) .echa-markdown h1'))`),
          'persisted sanitized Markdown response');
        await waitFor(async () => await evaluate(`Boolean(document.querySelector('.message.assistant:not(.streaming) [data-syntax-token]'))`),
          'lazy Shiki tokens after the response is persisted', 15000);
        assert.equal(await evaluate(`document.querySelectorAll('.message.assistant:not(.streaming) section[aria-label="ts code block"] pre code [data-syntax-token]').length > 0`), true,
          'The completed response is syntax highlighted after streaming ends.');
        assert.equal(await evaluate(`Boolean(document.querySelector('.message.assistant:not(.streaming) .echa-markdown script, .message.assistant:not(.streaming) .echa-markdown img'))`), false,
          'Untrusted HTML and remote-image markup never become active DOM.');
        assert.equal(await evaluate(`Array.from(document.querySelectorAll('.message.assistant:not(.streaming) .echa-markdown a')).some(link => link.href.startsWith('javascript:'))`), false,
          'Unsafe Markdown link schemes are not navigable.');
        const adapterResult = await evaluate(`JSON.stringify({model:window.__echaStreamingAdapter?.requestBody?.model,
          providerId:window.__echaStreamingAdapter?.requestBody?.providerId,projectId:window.__echaStreamingAdapter?.requestBody?.projectId,
          conversationId:window.__echaStreamingAdapter?.requestBody?.conversationId})`);
        assert.deepEqual(JSON.parse(adapterResult), { model: 'local-markdown-fixture', providerId: 'echa-stream-test',
          projectId: smokeProject.id, conversationId: streamConversation.id }, 'The deterministic adapter receives the exact local model and project/conversation scope.');
        const savedStreamMessages = await readSmokeMessages(streamConversation.id);
        assert.equal(savedStreamMessages.at(-1)?.role, 'assistant');
        assert.match(savedStreamMessages.at(-1)?.content ?? '', /^# Progressive answer/);
        await evaluate('window.fetch = window.__echaNativeFetch; delete window.__echaNativeFetch; delete window.__echaStreamingAdapter');
        console.log('Progressive Markdown CDP flow passed with an explicitly test-only local SSE adapter; this verifies UI/parser integration, not production inference.');
        return;
      }
      if (process.argv.includes('--markdown-only')) return;
    }

    const terminalSection = 'section[aria-label="Git object inspection session"]';
    await click(`${terminalSection} button.text-button`);
    await waitFor(async () => String(await evaluate('document.querySelector(".terminal-history-item")?.textContent')).includes('git-object-check'), 'terminal session history');
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitSelector('#api-token');
    await type('#api-token', token);
    await click('.unlock-card .primary-button');
    await waitSelector('.sidebar');
      await ensureChatWorkspace();
    await waitFor(async () => String(await evaluate('document.querySelector(".terminal-history-item")?.textContent')).includes('git-object-check · running'), 'restored terminal session history');
    const terminalHelpSelector = `${terminalSection} .help-text`;
    const terminalOutputSelector = `${terminalSection} pre`;
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(terminalHelpSelector)})?.textContent.includes('saved locally')`), true);
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await stopOwnedProcess(apiProcess);
    const { Store } = await import('../../dist/storage.js');
    const { recoverDatabase } = await import('../../dist/database-recovery.js');
    const fixtureStore = new Store(apiEnv.ECHA_DB_PATH);
    let interruptedTask;
    let interruptedEffect;
    try {
      const [project] = fixtureStore.listProjects();
      assert.ok(project);
      interruptedTask = fixtureStore.createTask(project.id, 'Interrupted restore fixture');
      fixtureStore.transitionTask(project.id, interruptedTask.id, interruptedTask.revision, 'running');
      interruptedEffect = fixtureStore.claimToolEffect(project.id, interruptedTask.id, 'fixture.action', 'fixture-hash', 'restore-smoke');
    } finally { fixtureStore.close(); }
    const snapshot = await recoverDatabase(apiEnv.ECHA_DB_PATH, join(temp, 'backup'));
    apiEnv.ECHA_DB_PATH = await recoverDatabase(snapshot, join(temp, 'restored'));
    apiProcess = start(process.execPath, ['dist/main.js'], rootDir, apiEnv);
    const { DATABASE_SCHEMA_VERSION } = await import('../../dist/schema-version.js');
    await waitFor(async () => {
      const response = await fetch(`${apiOrigin}/health`);
      if (!response.ok) return null;
      const health = await response.json();
      return health.schemaVersion === DATABASE_SCHEMA_VERSION ? health : null;
    }, 'restarted ECHA API');
    const restoredProjectUrl = `${apiOrigin}/v1/projects/${interruptedTask.projectId}`;
    const auth = { headers: { authorization: `Bearer ${token}` } };
    assert.equal((await fetch(`${apiOrigin}/v1/openapi.json`)).status, 401);
    const contractResponse = await fetch(`${apiOrigin}/v1/openapi.json`, auth);
    assert.equal(contractResponse.status, 200);
    const contract = await contractResponse.json();
    assert.equal(contract.paths['/v1/projects/{projectId}/events/stream'].get.operationId, 'streamProjectEvents');
    const restoredTasks = await (await fetch(`${restoredProjectUrl}/tasks`, auth)).json();
    assert.equal(restoredTasks.tasks.find(task => task.id === interruptedTask.id)?.state, 'blocked');
    const restoredEvents = await (await fetch(`${restoredProjectUrl}/events`, auth)).json();
    const effectEvents = restoredEvents.events.filter(event => event.type === 'tool.uncertain' && event.payload.id === interruptedEffect.id);
    assert.equal(effectEvents.length, 1);
    const [uncertainEvent] = effectEvents;
    const reconnect = await fetch(`${restoredProjectUrl}/events/stream`, {
      headers: { ...auth.headers, 'Last-Event-ID': String(uncertainEvent.sequence - 1) },
      signal: AbortSignal.timeout(5000)
    });
    assert.equal(reconnect.status, 200);
    const reader = reconnect.body.getReader();
    try {
      const decoder = new TextDecoder();
      let frames = '';
      while (!/\r?\n\r?\n/.test(frames)) {
        const { done, value } = await reader.read();
        assert.equal(done, false, 'Expected a replayed event frame');
        frames += decoder.decode(value, { stream: true });
      }
      const [firstFrame] = frames.split(/\r?\n\r?\n/);
      assert.ok(firstFrame.split(/\r?\n/).includes(`id: ${uncertainEvent.sequence}`));
      assert.ok(firstFrame.includes('event: tool.uncertain'));
    } finally { await reader.cancel(); }
    console.log('Restored API startup blocked the interrupted task and recorded its uncertain effect once.');
    await cdp.send('Page.navigate', { url: webOrigin });
    await waitSelector('#api-token');
    await type('#api-token', token);
    await click('.unlock-card .primary-button');
    await waitSelector('.sidebar');
      await ensureChatWorkspace();
    await waitFor(async () => String(await evaluate('document.querySelector(".terminal-history-item")?.textContent')).includes('git-object-check · interrupted'), 'interrupted terminal history after service restart');
    assert.equal(await evaluate('document.querySelectorAll(".terminal-history-item").length'), 1, 'Restart must not create a duplicate terminal command.');
    await click('.terminal-history-item');
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(terminalOutputSelector)})?.textContent.includes('not replayed')`), 'restored interrupted terminal output selected');
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(`${terminalSection} button.danger`)})?.disabled`), true);
    const restoredEffectPanel = `.tasks-section .task-card[data-task-id="${interruptedTask.id}"] details.task-effects`;
    const restoredEffectSummary = `${restoredEffectPanel} summary`;
    await evaluate(`document.querySelector(${JSON.stringify(restoredEffectSummary)})?.focus()`);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(restoredEffectPanel)})?.open === true`), 'keyboard-open restored effects panel');
    try {
      await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(restoredEffectPanel)})?.textContent.includes('fixture.action · uncertain')`), 'restored uncertain effect shown in task workspace');
    } catch (error) {
      const diagnostics = await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('.tasks-section .task-card')).map(card => ({
        taskId: card.getAttribute('data-task-id'), objective: card.querySelector(':scope > p')?.textContent,
        state: card.querySelector('.task-state')?.textContent, effectsOpen: card.querySelector('details.task-effects')?.open,
        effectText: card.querySelector('details.task-effects')?.textContent?.slice(0, 240)
      })))`);
      throw new Error(`${error instanceof Error ? error.message : String(error)}; restored task card diagnostics: ${diagnostics}`);
    }
    const effectListResponse = await fetch(`${restoredProjectUrl}/tasks/${interruptedTask.id}/unresolved-effects`, auth);
    assert.equal(effectListResponse.status, 200);
    const effectList = await effectListResponse.json();
    assert.equal(effectList.truncated, false);
    assert.equal(effectList.effects.length, 1);
    const planPanel = '.tasks-section .task-card:has(.task-state.blocked) .task-plan';
    await click(`${planPanel} summary`);
    await waitSelector(`${planPanel} button`);
    await click(`${planPanel} button`);
    await type(`${planPanel} input[id$="-objective"], ${planPanel} textarea[id$="-objective"]`, 'Inspect recovered task');
    await type(`${planPanel} input[id$="-acceptance"], ${planPanel} textarea[id$="-acceptance"]`, 'Confirm the effect status');
    const specialistSelect = `${planPanel} select[id$="-specialist"]`;
    await waitSelector(specialistSelect);
    assert.equal(await accessibleName(specialistSelect), 'Specialist role', 'The specialist selector has an accessible label.');
    await evaluate(`document.querySelector(${JSON.stringify(specialistSelect)})?.focus()`);
    await press('ArrowDown', 'ArrowDown', 40);
    await press('ArrowDown', 'ArrowDown', 40);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(specialistSelect)})?.value === 'research'`),
      'Research specialist selection');
    const modelBudgetInput = `${planPanel} input[id$="-model-calls"]`;
    const toolBudgetInput = `${planPanel} input[id$="-tool-calls"]`;
    const timeBudgetInput = `${planPanel} input[id$="-timeout"]`;
    await waitSelector(modelBudgetInput);
    assert.equal(await accessibleName(modelBudgetInput), 'Maximum model calls');
    assert.equal(await accessibleName(toolBudgetInput), 'Maximum tool calls');
    assert.equal(await accessibleName(timeBudgetInput), 'Time limit (seconds)');
    const budgetHelpContrast = await renderedContrast(`${planPanel} .task-plan-budget-help`);
    assert.ok(budgetHelpContrast.ratio >= 4.5,
      `Budget helper text must meet WCAG AA 4.5:1 contrast; measured ${budgetHelpContrast.ratio.toFixed(2)}:1 ` +
      `(${JSON.stringify(budgetHelpContrast.foreground)} over ${JSON.stringify(budgetHelpContrast.background)}).`);
    console.log(`Budget helper rendered contrast passed: ${budgetHelpContrast.ratio.toFixed(2)}:1 ` +
      `(${JSON.stringify(budgetHelpContrast.foreground)} over ${JSON.stringify(budgetHelpContrast.background)}).`);
    await type(modelBudgetInput, '3');
    await type(toolBudgetInput, '8');
    await type(timeBudgetInput, '12');
    const milestoneInput = `${planPanel} .task-plan-step label:has(input[type="checkbox"]) input`;
    await waitSelector(milestoneInput);
    assert.equal(await accessibleName(milestoneInput), 'Mark step as a milestone');
    await evaluate(`document.querySelector(${JSON.stringify(milestoneInput)})?.focus()`);
    await press(' ', 'Space', 32);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(milestoneInput)})?.checked === true`), 'keyboard milestone selection');
    await evaluate(`document.querySelector(${JSON.stringify(planPanel)})?.scrollIntoView({block:'center'})`);
    await screenshot(join(evidenceDir, production ? 'production-plan-budget-cdp.png' : 'plan-budget-cdp.png'));
    await click(`${planPanel} button[type="submit"]`);
    await waitFor(async () => {
      const response = await fetch(`${restoredProjectUrl}/tasks/${interruptedTask.id}/plan`, auth);
      return (await response.json()).plan?.steps?.[0]?.objective === 'Inspect recovered task';
    }, 'task plan saved through workspace');
    const browserPlan = await (await fetch(`${restoredProjectUrl}/tasks/${interruptedTask.id}/plan`, auth)).json();
    assert.deepEqual(browserPlan.plan.steps[0].budget, { maxModelCalls: 3, maxToolCalls: 8, timeoutMs: 12_000 },
      'Accessible budget controls must persist the exact execution limits through the production UI.');
    assert.equal(browserPlan.plan.steps[0].specialist, 'research',
      'The selected specialist role must persist through the authenticated plan API.');
    assert.equal(browserPlan.plan.steps[0].milestone, true);
    assert.deepEqual(browserPlan.milestones, [{ stepId: browserPlan.plan.steps[0].id, state: 'ready', evidence: null }]);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(planPanel)})?.textContent.includes('0 of 1 milestones reported complete.')`),
      'saved milestone progress');
    console.log('Task plan browser flow saved an accessible Research role and model, tool, and time limits.');
    const assignmentsPath = `/tasks/${interruptedTask.id}/assignments`;
    const assignmentsPanel = `.tasks-section .task-card[data-task-id="${interruptedTask.id}"] .agent-assignments`;
    const assignmentDisclosure = `${assignmentsPanel} details`;
    const assignmentsSummary = `${assignmentsPanel} summary`;
    await click(assignmentsSummary);
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(assignmentsSummary)})`), true,
      'The assignment disclosure can receive keyboard focus after activation.');
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(assignmentDisclosure)})?.open === true`),
      'open specialist assignments panel');
    const assignmentRole = `${assignmentsPanel} select`;
    const assignmentObjective = `${assignmentsPanel} textarea[id$="-objective"]`;
    const assignmentAcceptance = `${assignmentsPanel} textarea[id$="-acceptance"]`;
    const assignmentBudgetHelp = `${assignmentsPanel} .agent-assignment-budget .help-text`;
    await waitSelector(assignmentRole);
    assert.equal(await accessibleName(assignmentRole), 'Specialist role', 'The assignment specialist selector has a programmatic label.');
    assert.equal(await accessibleName(assignmentObjective), 'Objective', 'The assignment objective field has a programmatic label.');
    assert.equal(await accessibleName(assignmentAcceptance), 'Acceptance criteria', 'The assignment acceptance field has a programmatic label.');
    const assignmentHelpContrast = await renderedContrast(assignmentBudgetHelp);
    assert.ok(assignmentHelpContrast.ratio >= 4.5,
      `Assignment budget help must meet WCAG AA 4.5:1 contrast; measured ${assignmentHelpContrast.ratio.toFixed(2)}:1.`);
    const assignmentWork = 'Review the recovered task and summarize its unresolved action';
    await type(assignmentObjective, assignmentWork);
    await type(assignmentAcceptance, 'Return a short evidence-based summary and state any missing source.');
    await click(`${assignmentsPanel} button[type="submit"]`);
    const assignment = await waitFor(async () => {
      const response = await fetch(`${restoredProjectUrl}${assignmentsPath}`, auth);
      if (!response.ok) return null;
      const result = await response.json();
      return result.assignments?.find(item => item.objective === assignmentWork) ?? null;
    }, 'durable specialist assignment created through the app interface');
    assert.equal(assignment.specialist, 'research');
    assert.deepEqual(assignment.budget, { maxModelCalls: 4, maxToolCalls: 16, timeoutMs: 60_000 });
    const childPlan = await (await fetch(`${restoredProjectUrl}/tasks/${assignment.childTaskId}/plan`, auth)).json();
    assert.equal(childPlan.plan.steps[0].specialist, 'research');
    assert.deepEqual(childPlan.plan.steps[0].budget, assignment.budget,
      'The assignment limits are enforced in the child task plan, not only shown in the interface.');
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(assignmentsPanel)})?.textContent.includes('Specialist task created and queued.')`),
      'accessible specialist assignment success status');
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(assignmentsPanel)})?.textContent.includes('Review the recovered task and summarize its unresolved action')`),
      'child task rendered from persisted assignment data');
    assert.equal((await fetch(`${restoredProjectUrl}${assignmentsPath}`, auth)).status, 200,
      'The assignment collection remains available after creation.');
    console.log(`Specialist assignment CDP flow passed: keyboard disclosure, labelled role/objective/acceptance controls, ${assignmentHelpContrast.ratio.toFixed(2)}:1 budget-help contrast, durable child task and enforced limits.`);
    assert.deepEqual(Object.keys(effectList.effects[0]).sort(), ['createdAt', 'disposition', 'id', 'state', 'toolId', 'updatedAt']);
    await evaluate(`document.querySelector(${JSON.stringify(`${restoredEffectPanel} select`)}).value = 'inconclusive'`);
    await click(`${restoredEffectPanel} button[type="submit"]`);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(restoredEffectPanel)})?.textContent.includes('Review: Inconclusive')`), 'effect review recorded without replay');
    const pluginsSection = 'section[aria-labelledby="plugins-heading"]';
    await waitSelector(pluginsSection);
    await evaluate(`document.querySelector(${JSON.stringify(pluginsSection)})?.scrollIntoView({block:'center'})`);
    await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(`${pluginsSection} button.primary-button`)}))`), 'plugin catalog install action');
    await click(`${pluginsSection} button.primary-button`);
    const pluginCard = `${pluginsSection} .task-card:has(.task-card-top strong)`;
    const pluginScopePanel = `${pluginCard} .plugin-scope-confirmation`;
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${pluginCard} .task-card-top`)})?.textContent.includes('Local research tools sample') && document.querySelector(${JSON.stringify(`${pluginCard} .task-state`)})?.textContent === 'disabled'`), 'installed plugin starts disabled');
    await click(`${pluginCard} button.text-button`);
    await waitSelector(pluginScopePanel);
    const pluginCheckboxes = `${pluginScopePanel} input[type="checkbox"]`;
    const initialPluginScopeStates = JSON.parse(await evaluate(`JSON.stringify(Array.from(document.querySelectorAll(${JSON.stringify(pluginCheckboxes)})).map(input => input.checked))`));
    assert.deepEqual(initialPluginScopeStates, [false, false], 'Plugin scopes must be unchecked until the user explicitly selects them.');
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(pluginCard)}).querySelector('.task-state')?.textContent`), 'disabled');
    await evaluate(`document.querySelector(${JSON.stringify(pluginScopePanel)})?.scrollIntoView({block:'center'})`);
    await screenshot(join(evidenceDir, production ? 'production-plugin-scope-confirmation-cdp.png' : 'plugin-scope-confirmation-cdp.png'));

    const enableCountBeforeCancel = pluginEnableRequests.length;
    await click(`${pluginScopePanel} .knowledge-actions button:first-child`);
    await waitFor(async () => await evaluate(`!document.querySelector(${JSON.stringify(pluginScopePanel)}) && document.querySelector(${JSON.stringify(`${pluginCard} .task-state`)})?.textContent === 'disabled'`), 'plugin consent cancel');
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(pluginEnableRequests.length, enableCountBeforeCancel, 'Cancel must not send an enable request.');

    await click(`${pluginCard} button.text-button`);
    await waitSelector(pluginScopePanel);
    const mcpScopeCheckbox = `${pluginScopePanel} input[type="checkbox"][id$="mcp.read"]`;
    const skillsScopeCheckbox = `${pluginScopePanel} input[type="checkbox"][id$="skills.read"]`;
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(mcpScopeCheckbox)})?.checked`), false, 'A reopened consent panel must not restore implicit grants.');
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(skillsScopeCheckbox)})?.checked`), false, 'A reopened consent panel must default to no scope.');
    await click(skillsScopeCheckbox);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(skillsScopeCheckbox)})?.checked`), true);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(mcpScopeCheckbox)})?.checked`), false);
    const enableCountBeforeGrant = pluginEnableRequests.length;
    await click(`${pluginScopePanel} .knowledge-actions button:nth-child(2)`);
    await waitFor(async () => pluginEnableRequests.length > enableCountBeforeGrant, 'plugin scope enable request');
    const enableRequest = pluginEnableRequests[enableCountBeforeGrant];
    const enableBody = enableRequest?.postData || (enableRequest?.requestId
      ? (await cdp.send('Network.getRequestPostData', { requestId: enableRequest.requestId })).postData
      : undefined);
    assert.equal(enableRequest?.method, 'POST');
    assert.deepEqual(JSON.parse(enableBody ?? 'null'), { permissions: ['skills.read'] }, 'The request must contain only the one selected permission ID.');
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${pluginCard} .task-state`)})?.textContent === 'enabled'`), 'plugin enabled with the selected permission');
    assert.equal(await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(`${pluginCard} p.help-text`)})).some(node => node.textContent.includes('granted: skills.read'))`), true,
      'The plugin UI should show exactly the granted permission after enabling.');
    assert.equal(await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(`${pluginCard} p.help-text`)})).some(node => node.textContent.includes('Grant mcp.read to call'))`), true,
      'Unselected MCP access should remain unavailable.');
    await evaluate(`document.querySelector(${JSON.stringify(pluginCard)})?.scrollIntoView({block:'center'})`);
    await screenshot(join(evidenceDir, production ? 'production-plugin-scope-enabled-cdp.png' : 'plugin-scope-enabled-cdp.png'));
    console.log('Plugin scope CDP flow passed: default-unchecked consent, cancel with no enable request, then exact single-scope grant and enabled state.');

    const settingsPanel = `${pluginCard} details`;
    await click(`${settingsPanel} summary`);
    await waitSelector(`${settingsPanel} input[name="maxSources"]`);
    await evaluate(`document.querySelector(${JSON.stringify(`${settingsPanel} input[name="maxSources"]`)}).value = '12'`);
    await click(`${settingsPanel} input[name="includeSnippets"]`);
    await click(`${settingsPanel} button[type="submit"]`);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${settingsPanel} form [role="status"]`)})?.textContent === 'Settings saved.'`), 'plugin configuration saved');
    const settingsUrl = new URL(enableRequest.url, apiOrigin);
    assert.equal(settingsUrl.origin, webOrigin);
    settingsUrl.pathname = settingsUrl.pathname.replace(/\/enable$/, '/configuration');
    const savedSettings = await fetch(new URL(settingsUrl.pathname, apiOrigin), {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(savedSettings.status, 200);
    assert.deepEqual((await savedSettings.json()).configuration, { maxSources: 12, includeSnippets: true });
    await click(`${settingsPanel} summary`);
    await waitFor(async () => await evaluate(`!document.querySelector(${JSON.stringify(`${settingsPanel} form`)})`), 'plugin settings closed');
    await click(`${settingsPanel} summary`);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${settingsPanel} input[name="maxSources"]`)})?.value === '12' && document.querySelector(${JSON.stringify(`${settingsPanel} input[name="includeSnippets"]`)})?.checked`), 'plugin settings reopened with saved values');
    await click(`${settingsPanel} summary`);
    console.log('Plugin settings CDP flow passed: configured source limit and excerpts, saved, and reopened with persisted values.');
    await click(`${pluginCard} .inline-form button`);
    await waitFor(async () => await evaluate(`(() => {
      const guidance = document.querySelector('[aria-label="Declared plugin skill instructions"]')?.textContent;
      return guidance?.includes('at most 12 sources') && guidance.includes('Include short supporting source excerpts');
    })()`), 'declared skill reflects saved project configuration');
    await waitSelector('#task-plugin-skill');
    assert.deepEqual(await evaluate('Array.from(document.querySelector("#task-plugin-skill").options, option => option.textContent)'),
      ['None', 'Local research tools sample · research-brief']);
    if (process.argv.includes('--live-inference')) {
      await click('.tasks-section .section-title-row button');
      await waitSelector('#task-objective');
      await type('#task-objective', 'Run two ordered arithmetic checks. For each current step call task_recordCompletion with the requested result.');
      await click('form:has(#task-objective) button[type="submit"]');
      await waitFor(async () => await evaluate('Array.from(document.querySelectorAll(".tasks-section .task-state")).some(node => node.textContent === "queued")'), 'plugin task queued');
      const taskUrl = new URL(settingsUrl.pathname.replace(/\/plugins\/.*$/, '/tasks'), apiOrigin);
      const plannedTask = await waitFor(async () => {
        const response = await fetch(taskUrl, { headers: { authorization: `Bearer ${token}` } });
        return (await response.json()).tasks?.find(item => item.objective.startsWith('Run two ordered arithmetic checks.')) ?? null;
      }, 'queued plugin task for plan');
      const plannedTaskPlanUrl = new URL(`${taskUrl.pathname}/${plannedTask.id}/plan`, apiOrigin);
      const savedPlan = await fetch(plannedTaskPlanUrl, {
        method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ revision: 0, steps: [
          { id: 'first-check', objective: 'Compute 1 + 1 and call task_recordCompletion with evidence "2".',
            acceptance: 'Report 2 through task_recordCompletion.', dependsOn: [] },
          { id: 'second-check', objective: 'Compute 1 + 2 and call task_recordCompletion with evidence "3".',
            acceptance: 'Report 3 through task_recordCompletion; final verification remains separate.', dependsOn: ['first-check'] }
        ] })
      });
      assert.equal(savedPlan.status, 200, 'Planned live task must save its revision before execution.');
      await click('.tasks-section button.primary-button:not([disabled])');
      const result = await waitFor(async () => {
        const response = await fetch(taskUrl, { headers: { authorization: `Bearer ${token}` } });
        const task = (await response.json()).tasks?.find(item => item.id === plannedTask.id);
        return task && !['queued', 'running'].includes(task.state) ? task : null;
      }, 'live plugin task outcome', 120000).catch(async error => {
        const [taskResponse, planResponse, eventsResponse] = await Promise.all([
          fetch(taskUrl, { headers: { authorization: `Bearer ${token}` } }),
          fetch(plannedTaskPlanUrl, { headers: { authorization: `Bearer ${token}` } }),
          fetch(new URL(taskUrl.pathname.replace(/\/tasks$/, '/events'), apiOrigin), { headers: { authorization: `Bearer ${token}` } })
        ]);
        const [tasks, plan, projectEvents] = await Promise.all([taskResponse.json(), planResponse.json(), eventsResponse.json()]);
        const task = tasks.tasks?.find(item => item.id === plannedTask.id);
        const recentEvents = projectEvents.events?.filter(event => event.payload?.taskId === plannedTask.id).slice(-12)
          .map(event => ({ type: event.type, stepId: event.payload?.stepId, state: event.payload?.state, code: event.payload?.code }));
        throw new Error(`${error.message}; taskState=${task?.state ?? 'missing'}; planReadiness=${JSON.stringify(plan.readiness)}; events=${JSON.stringify(recentEvents)}`);
      });
      const planOutcomeResponse = await fetch(plannedTaskPlanUrl, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(planOutcomeResponse.status, 200);
      const planOutcome = await planOutcomeResponse.json();
      assert.equal(planOutcome.readiness?.['first-check'], 'completed', `The first real planned step should persist model-reported progress (task: ${result.state}).`);
      assert.equal(planOutcome.readiness?.['second-check'], 'completed', `The dependent real planned step should persist model-reported progress (task: ${result.state}).`);
      const projectEventsUrl = new URL(taskUrl.pathname.replace(/\/tasks$/, '/events'), apiOrigin);
      const planEvents = (await (await fetch(projectEventsUrl, { headers: { authorization: `Bearer ${token}` } })).json()).events
        .filter(event => event.payload?.taskId === plannedTask.id && /^task\.plan-step-(started|finished)$/.test(event.type));
      assert.deepEqual(planEvents.map(event => `${event.type}:${event.payload.stepId}`), [
        'task.plan-step-started:first-check', 'task.plan-step-finished:first-check',
        'task.plan-step-started:second-check', 'task.plan-step-finished:second-check'
      ], 'The dependent step must start only after the first step reports completion.');
      assert.match(result.evidence ?? '', /\b3\b/, `Ollama task should report the final arithmetic step (${result.state}).`);
      assert.equal(result.state, 'verifying');
      console.log('Live Ollama two-step planned task completed in dependency order and remained in final verification.');
    }

    await evaluate(`document.querySelector(${JSON.stringify(terminalSection)})?.scrollIntoView({block:'center'})`);
    await screenshot(join(evidenceDir, production ? 'production-desktop-cdp.png' : 'desktop-cdp.png'));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 1, mobile: true });
    await waitSelector('.mobile-nav');
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".mobile-nav")).display'), 'grid');
    await screenshot(join(evidenceDir, production ? 'production-mobile-cdp.png' : 'mobile-cdp.png'));
    await click('.mobile-nav button:first-child');
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".sidebar")).display'), 'flex');
    if (process.argv.includes('--live-inference')) {
      await click('.mobile-nav button:nth-child(2)');
      assert.equal(await evaluate('document.querySelector("#model-select")?.disabled'), false, 'No live model available for inference smoke');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitSelector('.memory-capture-toggle input');
      assert.equal(await evaluate('document.querySelector(".memory-capture-toggle input")?.checked'), false, 'Automatic memory must be opt-in for each project.');
      await click('.memory-capture-toggle input');
      await waitFor(async () => await evaluate('document.querySelector(".memory-capture-toggle input")?.checked'), 'automatic memory opt-in');
      await type('#message-draft', 'I prefer concise answers.');
      await click('.send-button');
      await waitFor(async () => {
        const reply = await evaluate('document.querySelector(".message.assistant:not(.streaming) .message-text")?.textContent');
        return typeof reply === 'string' && reply.trim().length > 0 ? reply : null;
      }, 'live model reply', 120000);
      await waitFor(async () => await evaluate('Array.from(document.querySelectorAll("section[aria-labelledby=memory-heading] .task-card p:first-child")).some(item => item.textContent === "concise answers")'), 'automatic project-memory capture');
      assert.equal(await evaluate('document.querySelector(".memory-capture-toggle input")?.checked'), true);
      await screenshot(join(evidenceDir, 'live-inference-cdp.png'));
      console.log('Live inference and opt-in project-memory capture passed through the browser UI; assistant message and memory provenance were persisted.');
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    const documentSection = 'section[aria-labelledby="document-parser-heading"]';
    const documentFixture = join(temp, 'document-fixture.md');
    writeFileSync(documentFixture, '# Local extraction proof\nThe ECHA parser returns source-grounded chunks.\n');
    await waitSelector(documentSection);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(`${documentSection} .document-empty`)})?.textContent.includes('No file selected')`), true,
      'The empty parser state should explain what to do.');
    assert.equal(await accessibleName('#document-file'), 'Choose a supported file', 'The file input must expose its visible label in the accessibility tree.');
    assert.equal(await evaluate(`document.querySelector('#document-file')?.getAttribute('aria-describedby')?.includes('document-file-help')`), true,
      'The input must expose format and size instructions.');
    await setFile('#document-file', documentFixture);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${documentSection} .document-file-meta`)})?.textContent.includes('document-fixture.md')`), 'document file selection');
    await evaluate(`document.querySelector('#document-file')?.focus()`);
    await press('Tab', 'Tab', 9);
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(`${documentSection} .document-actions button[type="submit"]`)})`), true,
      'Keyboard focus should move from the file input to Extract chunks.');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(`${documentSection} .document-output`)})?.textContent.includes('source-grounded chunks'))`), 'document extraction through Node API');
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(`${documentSection} .document-chunk-text`)})?.textContent.includes('source-grounded chunks')`), true);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(`${documentSection} .document-references li`)})).some(item => item.textContent.includes('Local extraction proof') && item.textContent.includes('line 1'))`), true,
      'Extracted Markdown should retain section and line source references.');
    await evaluate(`document.querySelector(${JSON.stringify(documentSection)})?.scrollIntoView({block:'center'})`);
    await screenshot(join(evidenceDir, production ? 'production-document-parser-cdp.png' : 'document-parser-cdp.png'));
    await click(`${documentSection} .document-actions button[type="button"]`);
    await waitFor(async () => await evaluate(`!document.querySelector(${JSON.stringify(`${documentSection} .document-output`)}) && document.querySelector(${JSON.stringify(`${documentSection} .document-empty`)})?.textContent.includes('No file selected')`), 'document preview clearing');
    const officeFixture = join(temp, 'document-fixture.docx');
    const officeXml = '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Office parsing works through the accessible UI.</w:t></w:r></w:p></w:body></w:document>';
    writeFileSync(officeFixture, zipSync({ 'word/document.xml': strToU8(officeXml) }));
    await setFile('#document-file', officeFixture);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${documentSection} .document-file-meta`)})?.textContent.includes('document-fixture.docx')`), 'Office document selection');
    await click(`${documentSection} .document-actions button[type="submit"]`);
    await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(`${documentSection} .document-output`)})?.textContent.includes('Office parsing works through the accessible UI.'))`), 'DOCX extraction through the UI and Node API');
    assert.equal(await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(`${documentSection} .document-references li`)})).some(item => item.textContent.includes('Paragraph 1'))`), true,
      'DOCX extraction should retain its paragraph reference.');
    await click(`${documentSection} .document-chat-action button`);
    assert.equal(await evaluate(`document.querySelector('#message-draft')?.value.includes('Office parsing works through the accessible UI.')`), true,
      'Opt-in document context should be added to the editable chat draft.');
    assert.equal(await evaluate(`document.querySelector('#message-draft')?.value.includes('Paragraph 1')`), true,
      'Chat context should preserve document source references.');
    assert.equal(await evaluate(`document.querySelector('#message-draft')?.value.length <= 100000`), true,
      'Document context must remain within the chat message limit.');
    if (process.argv.includes('--live-inference')) {
      const attachedDraft = await evaluate(`document.querySelector('#message-draft')?.value ?? ''`);
      await replace('#message-draft', `${attachedDraft}\n\nQuestion: What statement does this document make?`);
      const priorAssistantCount = await evaluate(`document.querySelectorAll('.message.assistant:not(.streaming)').length`);
      await click('.send-button');
      await waitFor(async () => await evaluate(`document.querySelectorAll('.message.assistant:not(.streaming)').length > ${priorAssistantCount}`),
        'live model reply using extracted DOCX text', 45_000).catch(async error => {
          const details = await evaluate(`JSON.stringify({assistantCount:document.querySelectorAll('.message.assistant:not(.streaming)').length,streaming:document.querySelector('.message.assistant.streaming .message-text')?.textContent,alert:document.querySelector('[role=alert]')?.textContent,notice:document.querySelector('.notice.banner')?.textContent,busy:Boolean(document.querySelector('.stop-button')),user:document.querySelector('.message.user:last-of-type .message-text')?.textContent?.slice(0,800)})`);
          throw new Error(`${error.message}; chat state=${details}`);
        });
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.message.user .message-text')).some(message => message.textContent.includes('Office parsing works through the accessible UI.') && message.textContent.includes('Paragraph 1'))`), true,
        'The sent user message should retain extracted document text and its source label.');
      assert.ok(String(await evaluate(`document.querySelector('.message.assistant:not(.streaming):last-of-type .message-text')?.textContent ?? ''`)).trim().length > 0,
        'The selected provider should produce a reply to the document-backed chat request.');
    } else {
      await replace('#message-draft', '');
    }
    await click(`${documentSection} .document-actions button[type="button"]`);
    await waitFor(async () => await evaluate(`!document.querySelector(${JSON.stringify(`${documentSection} .document-output`)})`), 'Office document preview clearing');
    const oversizedDocument = join(temp, 'oversized-document.md');
    writeFileSync(oversizedDocument, Buffer.alloc(2_000_001, 0x61));
    await setFile('#document-file', oversizedDocument);
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(`${documentSection} #document-file-error`)})?.textContent.includes('Choose a smaller file')`), 'oversized document rejection');
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(`${documentSection} .document-actions button[type="submit"]`)})?.disabled`), true,
      'Oversized files must not be sent to the API.');
    await click(`${documentSection} .document-actions button[type="button"]`);
    await waitFor(async () => await evaluate(`!document.querySelector(${JSON.stringify(`${documentSection} #document-file-error`)}) && document.querySelector(${JSON.stringify(`${documentSection} .document-empty`)})?.textContent.includes('No file selected')`), 'document error clearing');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 1, mobile: true });
    await click('.mobile-nav button:nth-child(5)');
    await evaluate(`document.querySelector(${JSON.stringify(documentSection)})?.scrollIntoView({block:'center'})`);
    assert.equal(await evaluate(`(()=>{const section=document.querySelector(${JSON.stringify(documentSection)}).getBoundingClientRect();const input=document.querySelector('#document-file').getBoundingClientRect();const button=document.querySelector(${JSON.stringify(`${documentSection} .document-actions button[type="submit"]`)}).getBoundingClientRect();return section.left>=0&&section.right<=innerWidth+1&&input.left>=0&&input.right<=innerWidth+1&&button.left>=0&&button.right<=innerWidth+1})()`), true,
      'Document controls must remain inside a mobile viewport.');
    await screenshot(join(evidenceDir, production ? 'production-document-parser-mobile-cdp.png' : 'document-parser-mobile-cdp.png'));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    console.log('Document parser CDP flow passed: accessible file input, keyboard extraction, source references, clear, oversized-file rejection, and mobile layout.');
    await waitSelector('#workspace-root');
    await replace('#workspace-root', smokeWorkspace);
    await waitFor(async () => !(await evaluate('document.querySelector(".knowledge-panel .knowledge-actions .primary-button")?.disabled')), 'workspace root form update');
    await press('Tab', 'Tab', 9);
    assert.equal(await evaluate('document.activeElement === document.querySelector(".knowledge-panel .knowledge-actions .primary-button")'), true,
      'Keyboard focus should move from the workspace input to Index or refresh folder.');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes('1 files indexed') && !document.querySelector('.knowledge-panel .knowledge-actions .primary-button')?.disabled && document.querySelector('.notice.banner')?.textContent.includes('1 added')`), 'knowledge indexing').catch(async error => {
      const details = await evaluate('JSON.stringify({root:document.querySelector("#workspace-root")?.value,buttonDisabled:document.querySelector(".knowledge-panel .knowledge-actions .primary-button")?.disabled,status:document.querySelector(".knowledge-panel > p[aria-live=polite]")?.textContent,alert:document.querySelector("[role=alert]")?.textContent,notice:document.querySelector(".notice.banner")?.textContent,focus:document.activeElement?.outerHTML?.slice(0,160)})');
      throw new Error(`${error.message}: ${details}`);
    });
    assert.equal(await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes(${JSON.stringify(smokeWorkspaceName)})`), true);

    await replace('#knowledge-query', beforeMarker);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`Array.from(document.querySelectorAll('.knowledge-results .knowledge-result strong')).some(node => node.textContent === 'knowledge-fixture.md')`), 'knowledge search');
    assert.equal(await evaluate(`document.querySelector('.knowledge-results .knowledge-result')?.textContent.includes(${JSON.stringify(beforeMarker)})`), true,
      'Indexed result should display its matching source excerpt.');

    writeFileSync(knowledgeFile, `The smoke fixture now contains ${afterMarker} after an approved file change.\n`);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate('document.querySelector(".knowledge-panel [role=status]")?.textContent.includes("1 changed or unavailable")'), 'stale knowledge result withholding');
    assert.equal(await evaluate('document.querySelectorAll(".knowledge-results .knowledge-result").length'), 0,
      'Changed source content must be withheld until the index is refreshed.');

    await press('Tab', 'Tab', 9, 8);
    await press('Tab', 'Tab', 9, 8);
    assert.equal(await evaluate('document.activeElement === document.querySelector(".knowledge-panel .knowledge-actions .primary-button")'), true,
      'Keyboard focus should return to Index or refresh folder.');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes('1 files indexed') && !document.querySelector('.knowledge-panel .knowledge-actions .primary-button')?.disabled && document.querySelector('.notice.banner')?.textContent.includes('1 updated')`), 'knowledge refresh');
    await replace('#knowledge-query', afterMarker);
    await click('.knowledge-search button[type="submit"]');
    await waitFor(async () => await evaluate(`document.querySelector('.knowledge-results .knowledge-result')?.textContent.includes(${JSON.stringify(afterMarker)})`), 'refreshed knowledge search').catch(async error => {
      const projectResponse = await fetch(`${apiOrigin}/v1/projects`, { headers: { authorization: `Bearer ${token}` } });
      const projectId = (await projectResponse.json()).projects?.[0]?.id;
      const directSearch = projectId ? await fetch(`${apiOrigin}/v1/projects/${projectId}/knowledge/search?q=${encodeURIComponent(afterMarker)}`, { headers: { authorization: `Bearer ${token}` } }) : null;
      const directBody = directSearch ? await directSearch.json() : null;
      const details = await evaluate('JSON.stringify({query:document.querySelector("#knowledge-query")?.value,status:document.querySelector(".knowledge-panel > p[aria-live=polite]")?.textContent,stale:document.querySelector(".knowledge-panel [role=status]")?.textContent,result:document.querySelector(".knowledge-result")?.textContent,notice:document.querySelector(".notice.banner")?.textContent,alert:document.querySelector("[role=alert]")?.textContent})');
      throw new Error(`${error.message}: ${details}; directApi=${JSON.stringify(directBody)}`);
    });

    if (citationTest) {
      const citationChatResponse = await fetch(`${apiOrigin}/v1/chat`, {
        method: 'POST', headers: { ...smokeAuth, 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: `smoke fixture now contains ${afterMarker}` }],
          privacy: 'local-only', model: 'echa-citation-test-model', providerId: 'ollama',
          projectId: smokeProject.id, conversationId: smokeConversation.id
        })
      });
      assert.equal(citationChatResponse.status, 200, 'The real scoped chat endpoint returns the test provider completion.');
      const citationChat = await citationChatResponse.json();
      const citationContent = citationChat.choices?.[0]?.message?.content;
      assert.equal(citationContent, `The indexed fixture states ${afterMarker}.`, 'The backend strips the provider citation marker from visible assistant text.');
      assert.equal(typeof citationChat.citationReceipt, 'string', 'A server-issued receipt binds the verified citation to this conversation and answer.');
      assert.equal(citationChat.citations?.length, 1, 'The project retrieval context resolves the fixture label to one verified source.');
      assert.deepEqual(Object.keys(citationChat.citations[0]).sort(), ['endLine', 'sha256', 'sourceId', 'startLine'],
        'The chat response exposes only the minimal source reference and no model-supplied path or URL.');
      const citationMessageResponse = await fetch(`${restoredProjectUrl}/conversations/${smokeConversation.id}/messages`, {
        method: 'POST',
        headers: { ...smokeAuth, 'content-type': 'application/json', 'idempotency-key': randomBytes(16).toString('hex') },
        body: JSON.stringify({ role: 'assistant', content: citationContent, citationReceipt: citationChat.citationReceipt })
      });
      assert.equal(citationMessageResponse.status, 201, 'The message API consumes the one-time citation receipt instead of client-supplied source records.');
      const savedCitationMessage = await citationMessageResponse.json();
      assert.deepEqual(savedCitationMessage.citations, citationChat.citations, 'Verified references are stored with the assistant message.');

      await cdp.send('Page.reload', { ignoreCache: true });
      await waitSelector('#api-token');
      await type('#api-token', token);
      await click('.unlock-card .primary-button');
      await waitFor(async () => await evaluate(`(() => {
        const item = document.querySelector('.conversation-item[data-conversation-id="${smokeConversation.id}"]');
        if (!item) return false;
        item.click();
        return true;
      })()`), 'reopen the citation conversation');
      const citationButton = 'article.message.assistant button[data-message-citation="1"]';
      await waitFor(async () => await evaluate(`Boolean(document.querySelector(${JSON.stringify(citationButton)}))`), 'persisted assistant citation button');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(citationButton)})?.getAttribute('aria-label')`),
        `Open cited source 1, lines ${citationChat.citations[0].startLine} to ${citationChat.citations[0].endLine}`,
        'The citation control exposes its source number and line range to assistive technology.');
      assert.equal(await evaluate(`document.querySelector('.message.assistant .message-citations')?.previousElementSibling?.classList.contains('message-text')`), true,
        'Citation navigation is rendered after the Markdown message container.');
      assert.equal(await evaluate(`Boolean(document.querySelector('.message.assistant .message-text')?.textContent.includes('[[ECHA-CITATION:'))`), false,
        'Provider citation markers never appear as visible Markdown text.');

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 1, mobile: true });
      await evaluate(`document.querySelector(${JSON.stringify(citationButton)})?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(citationButton)})`), true,
        'The cited source control is keyboard focusable.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-source-preview pre')?.textContent.includes(${JSON.stringify(afterMarker)})`),
        'verified citation preview');
      assert.equal(await evaluate(`document.querySelector('.mobile-nav button:nth-child(3)')?.classList.contains('active')`), true,
        'Opening a citation switches the mobile workspace to Activity.');
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(citationButton)})?.getAttribute('aria-expanded')`), 'true');
      await screenshot(join(evidenceDir, production ? 'production-citation-source-cdp.png' : 'citation-source-cdp.png'));
      await evaluate(`document.querySelector('.knowledge-source-preview button')?.focus()`);
      assert.equal(await evaluate(`document.activeElement === document.querySelector('.knowledge-source-preview button')`), true,
        'The source preview close button is keyboard focusable.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`!document.querySelector('.knowledge-source-preview')`), 'citation source close');
      await waitFor(async () => await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(citationButton)})`),
        'citation trigger focus restoration');
      assert.equal(await evaluate(`document.querySelector('.mobile-nav button:nth-child(2)')?.classList.contains('active')`), true,
        'Closing the citation preview restores the original mobile panel.');

      const staleMarker = `echaindexstale${randomBytes(6).toString('hex')}`;
      writeFileSync(knowledgeFile, `The smoke fixture changed after citation: ${staleMarker}.\n`);
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-source-error [role="alert"]')?.textContent.includes('changed or was removed')`),
        'stale citation withholding');
      assert.equal(await evaluate(`Boolean(document.querySelector('.knowledge-source-preview'))`), false,
        'A changed source hash must not display old indexed text.');
      await evaluate('document.querySelector(".knowledge-source-dismiss")?.focus()');
      assert.equal(await evaluate(`document.activeElement === document.querySelector('.knowledge-source-dismiss')`), true,
        'The stale-source notice exposes a keyboard dismiss action.');
      await press('Enter', 'Enter', 13);
      await waitFor(async () => await evaluate(`!document.querySelector('.knowledge-source-error') && document.activeElement === document.querySelector(${JSON.stringify(citationButton)})`),
        'stale citation notice dismissal and focus restoration');
      writeFileSync(knowledgeFile, `The smoke fixture now contains ${afterMarker} after an approved file change.\n`);

      await click('.mobile-nav button:nth-child(5)');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await replace('#workspace-root', smokeWorkspace);
      await replace('#knowledge-query', afterMarker);
      await click('.knowledge-search button[type="submit"]');
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-results .knowledge-result')?.textContent.includes(${JSON.stringify(afterMarker)})`),
        'restore the current indexed search result');
      console.log('Citation CDP flow passed with the deterministic test provider: real project retrieval, one-time receipt persistence, accessible citation preview, mobile-panel and focus restoration, and stale-source withholding. This test-provider run does not verify production inference.');
    }

    const sourceOpenSelector = '.knowledge-results [data-knowledge-source-open]';
    await evaluate(`document.querySelector(${JSON.stringify(sourceOpenSelector)})?.focus()`);
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(sourceOpenSelector)})`), true,
      'Each indexed source must expose a keyboard-focusable open control.');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector('.knowledge-source-preview')?.textContent.includes(${JSON.stringify(afterMarker)})`), 'verified source preview');
    assert.equal(await evaluate(`document.querySelector('.knowledge-source-preview pre')?.textContent.includes(${JSON.stringify(afterMarker)})`), true,
      'Opening a search result must display the checked source content.');
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(sourceOpenSelector)})?.getAttribute('aria-expanded')`), 'true');
    await press('Tab', 'Tab', 9);
    assert.equal(await evaluate('document.activeElement === document.querySelector(".knowledge-source-preview button")'), true,
      'Keyboard focus must reach the source preview close control.');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate('!document.querySelector(".knowledge-source-preview")'), 'source preview close');
    await waitFor(async () => await evaluate(`document.querySelector(${JSON.stringify(sourceOpenSelector)})?.getAttribute('aria-expanded') === 'false'`),
      'source preview closed state');
    await waitFor(async () => await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(sourceOpenSelector)})`),
      'source preview focus restoration');

    await click('#knowledge-query');
    await press('Tab', 'Tab', 9, 8);
    assert.equal(await evaluate(`document.activeElement === document.querySelector('.knowledge-panel .knowledge-actions button[aria-label="Clear project knowledge index"]')`), true,
      'Keyboard focus should move to Clear index.');
    await press(' ', 'Space', 32);
      await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes('0 files indexed') && document.querySelector('.knowledge-panel .knowledge-actions button[aria-label="Clear project knowledge index"]')?.disabled && document.querySelector('.notice.banner')?.textContent.includes('cleared')`), 'knowledge index clearing');
    assert.equal(await evaluate('document.querySelectorAll(".knowledge-results .knowledge-result").length'), 0);
    assert.equal(readFileSync(knowledgeFile, 'utf8').includes(afterMarker), true, 'Clearing the index must not alter source files.');

    await press('Tab', 'Tab', 9, 8);
    assert.equal(await evaluate('document.activeElement === document.querySelector(".knowledge-panel .knowledge-actions .primary-button")'), true,
      'Keyboard focus should move from Clear index back to Index or refresh folder.');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes('1 files indexed') && !document.querySelector('.knowledge-panel .knowledge-actions .primary-button')?.disabled && document.querySelector('.notice.banner')?.textContent.includes('1 added')`), 'knowledge reindex before deletion check');
    await replace('#knowledge-query', afterMarker);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector('.knowledge-results .knowledge-result')?.textContent.includes(${JSON.stringify(afterMarker)})`), 'knowledge result before deletion');
    unlinkSync(knowledgeFile);
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate('document.querySelector(".knowledge-panel [role=status]")?.textContent.includes("1 changed or unavailable")'), 'deleted source withholding');
    await press('Tab', 'Tab', 9, 8);
    await press('Tab', 'Tab', 9, 8);
    assert.equal(await evaluate('document.activeElement === document.querySelector(".knowledge-panel .knowledge-actions .primary-button")'), true,
      'Keyboard focus should reach refresh after deletion.');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelector('.knowledge-panel > p[aria-live="polite"]')?.textContent.includes('0 files indexed') && !document.querySelector('.knowledge-panel .knowledge-actions .primary-button')?.disabled && document.querySelector('.notice.banner')?.textContent.includes('1 removed')`), 'deleted-file reconciliation');
    assert.equal(await evaluate('document.querySelectorAll(".knowledge-results .knowledge-result").length'), 0);
    console.log('Project knowledge CDP flow passed: keyboard indexing/search, hash-bound source preview/open/close and focus restoration, stale/deleted source withholding, refresh and source preservation.');
    const historyAuth = { ...auth.headers, 'content-type': 'application/json' };
    const history = await fetch(`${restoredProjectUrl}/conversations`, {
      method: 'POST', headers: historyAuth, body: JSON.stringify({ title: 'Pagination fixture' })
    });
    assert.equal(history.status, 201);
    const { id: historyId } = await history.json();
    for (let index = 0; index < 51; index++) {
      const response = await fetch(`${restoredProjectUrl}/conversations/${historyId}/messages`, {
        method: 'POST', headers: historyAuth, body: JSON.stringify({ role: 'assistant', content: `History fixture ${index}` })
      });
      assert.equal(response.status, 201);
    }
    const firstPageResponse = await fetch(`${restoredProjectUrl}/conversations/${historyId}/messages?limit=50`, auth);
    assert.equal(firstPageResponse.status, 200);
    const firstPageBody = await firstPageResponse.json();
    assert.equal(firstPageBody.messages.length, 50);
    assert.ok(firstPageBody.nextBefore);
    const olderPageResponse = await fetch(`${restoredProjectUrl}/conversations/${historyId}/messages?limit=50&before=${encodeURIComponent(firstPageBody.nextBefore)}`, auth);
    assert.equal(olderPageResponse.status, 200);
    const olderPageBody = await olderPageResponse.json();
    assert.equal(olderPageBody.messages.length, 1, 'The fixture must have one message beyond its first 50 rows.');
    assert.equal(olderPageBody.nextBefore, null);
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitSelector('#api-token');
    await type('#api-token', token);
    await click('.unlock-card .primary-button');
    await waitFor(async () => await evaluate(`(() => {
      const item = Array.from(document.querySelectorAll('.conversation-item')).find(button => button.textContent.includes('Pagination fixture'));
      if (!item) return false;
      item.click();
      return true;
    })()`), 'open pagination fixture');
    await waitFor(async () => await evaluate(`(() => {
      const title = document.querySelector('.topbar h1')?.textContent;
      const messages = Array.from(document.querySelectorAll('article.message .message-text'), node => node.textContent ?? '');
      return title === 'Pagination fixture' && messages.length === 50 &&
        messages.some(message => message.includes('History fixture 50')) &&
        messages.every(message => message.includes('History fixture'));
    })()`), 'first bounded history page');
    await waitFor(async () => await evaluate(`(() => {
      const button = document.querySelector('[data-history-older]');
      return Boolean(button && !button.disabled && button.getClientRects().length);
    })()`), 'enabled older-history control');
    await evaluate('document.querySelector("[data-history-older]").focus()');
    await waitFor(async () => await evaluate('document.activeElement === document.querySelector("[data-history-older]")'),
      'keyboard focus on older-history control');
    await press('Enter', 'Enter', 13);
    await waitFor(async () => await evaluate(`document.querySelectorAll('article.message').length === 51`), 'older history page merged', 30000).catch(async error => {
      const details = await evaluate(`JSON.stringify({count:document.querySelectorAll('article.message').length,older:document.querySelector('[data-history-older]')?.outerHTML,
        alerts:Array.from(document.querySelectorAll('[role="alert"]'),node=>node.textContent),focus:document.activeElement?.outerHTML?.slice(0,180)})`);
      throw new Error(`${error.message}: ${details}`);
    });
    console.log('Conversation history CDP flow passed: 50 recent messages, then 51 unique messages after loading older history.');
    await click('details:has(#conversation-message-query) summary');
    await type('#conversation-message-query', 'History fixture 0');
    await click('form:has(#conversation-message-query) button[type="submit"]');
    await waitFor(async () => await evaluate(`document.querySelector('[aria-label="Message search matches"] li')?.textContent.includes('History fixture 0')`), 'project history search result');
    await click('[aria-label="Message search matches"] button');
    assert.equal(await evaluate('document.querySelector(".topbar h1")?.textContent'), 'Pagination fixture');
    assert.deepEqual(runtimeIssues, [], `Browser console reported ${runtimeIssues.join(', ') || 'unexpected runtime issues'}.`);
    console.log('Direct CDP smoke passed: unlock, project, conversation, copied-history branch, task, cancel, terminal history restore, graceful server restart recovery without command replay, automatic-memory opt-in, project knowledge, desktop/mobile layout.');
    console.log(`Screenshots: web/evidence/${production ? 'production-' : ''}desktop-cdp.png, web/evidence/${production ? 'production-' : ''}mobile-cdp.png`);
  } finally { cdp.close(); }
}

try {
  if (process.argv.includes('--remote-numeric-worker-only')) {
    assert.ok(process.argv.includes('--production'), 'Numeric worker smoke requires production assets.');
    const evidence = await verifyRemoteNumericWorker(rootDir, webDir);
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(join(evidenceDir, 'remote-numeric-worker.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log('Remote numeric worker production CDP smoke passed.');
  } else await main();
}
finally {
  releaseLocalInferenceGate();
  await cleanupBackgroundDaemon();
  let browserCleanupConfirmed = true;
  try { await cleanupBrowser(); }
  catch { browserCleanupConfirmed = false; console.error('ECHA_SMOKE_BROWSER_CLEANUP_FAILED: scoped cleanup could not be confirmed; temporary profile retained.'); process.exitCode = 1; }
  for (const child of processes.reverse()) {
    if (!child.killed) child.kill();
  }
  await new Promise(resolve => setTimeout(resolve, 700));
  for (const server of localServers) {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }
  const resolved = resolve(temp);
  if (browserCleanupConfirmed && resolved.startsWith(resolve(tmpdir()) + '\\') && resolved.includes('echa-web-smoke-')) {
    try { rmSync(resolved, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Chrome may still be exiting. */ }
  }
  if (smokeWorkspaceCreated) {
    try {
      const base = realpathSync(workspaceBase);
      const target = realpathSync(smokeWorkspace);
      const targetInfo = lstatSync(smokeWorkspace);
      if (relative(base, target) === smokeWorkspaceName && targetInfo.isDirectory() && !targetInfo.isSymbolicLink())
        rmSync(target, { recursive: true, force: true, maxRetries: 3 });
    } catch { /* Preserve unexpected paths rather than deleting outside the unique fixture. */ }
  }
}
