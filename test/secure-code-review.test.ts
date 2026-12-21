import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSecurityReviewPath, reviewSource } from '../src/secure-code-review.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { Store } from '../src/storage.js';
import { ToolRegistry, registerSecurityReviewTool } from '../src/tools.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { specialistAllowsTool } from '../src/specialists.js';
import { createApi } from '../src/api.js';
import { randomBytes } from 'node:crypto';

test('review rejects unsafe paths and ignores comments and string literals', () => {
  for (const path of ['../file.ts', '/file.ts', 'C:\\file.ts', '.env', 'private/file.ts', 'node_modules/file.ts', 'a/./b.ts', 'a.txt']) {
    assert.equal(isSecurityReviewPath(path), false, path);
  }
  const findings = reviewSource('src/example.tsx', [
    '// eval(userInput)', 'const text = "eval(userInput)";', 'const r = /exec\\(/;',
    'eval(value);', 'const config = { rejectUnauthorized: false };', '<div dangerouslySetInnerHTML={value} />',
    'element.innerHTML = value;', 'exec(command);'
  ].join('\n'));
  assert.deepEqual(findings.map(f => [f.line, f.rule]), [[4, 'dynamic-code'], [5, 'tls-verification-disabled'],
    [6, 'unsafe-html'], [7, 'unsafe-html'], [8, 'shell-execution']]);
  assert.doesNotMatch(JSON.stringify(findings), /userInput|value|command/u);
  assert.throws(() => reviewSource('../file.ts', 'eval(x)'), /INVALID_REVIEW_SOURCE/u);
});

test('review is bounded and specialist permissions remain explicit', () => {
  assert.equal(reviewSource('a.ts', 'eval(x);\n'.repeat(150)).length, 100);
  assert.throws(() => reviewSource('a.ts', 'x'.repeat(65_537)), /INVALID_REVIEW_SOURCE/u);
  assert.equal(specialistAllowsTool('security', 'workspace_securityReview'), true);
  assert.equal(specialistAllowsTool('coding', 'workspace_securityReview'), false);
});

test('review detects seeded TLS, dynamic-code and aliased shell hazards without flagging shell-free launches', () => {
  const findings = reviewSource('src/runner.ts', [
    "import { exec as runCommand, spawn as launch } from 'node:child_process';",
    "import * as child from 'child_process';",
    "const { execSync: runSync, execFile: runFile } = require('node:child_process');",
    "process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';",
    'runCommand(input);', 'runSync(input);', 'child.exec(input);',
    'launch(command, args, { shell: true });',
    "runFile(command, args, { shell: '/bin/sh' });",
    'launch(command, args, { shell: false });',
    'globalThis.Function(input);', 'new globalThis.Function(input);',
    '// process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";'
  ].join('\n'));
  assert.deepEqual(findings.map(f => [f.line, f.rule, f.severity]), [
    [4, 'tls-verification-disabled', 'high'], [5, 'shell-execution', 'review'],
    [6, 'shell-execution', 'review'], [7, 'shell-execution', 'review'],
    [8, 'shell-execution', 'review'], [9, 'shell-execution', 'review'],
    [11, 'dynamic-code', 'high'], [12, 'dynamic-code', 'high']
  ]);
  assert.doesNotMatch(JSON.stringify(findings), /runCommand|NODE_TLS|command|input/u);
});

test('review detects VM execution, indirect eval and HTML sinks without flagging inert text', () => {
  const findings = reviewSource('src/view.tsx', [
    "import * as vm from 'node:vm';",
    "import { runInNewContext as run, Script as ScriptAlias } from 'vm';",
    "const { compileFunction: compile } = require('node:vm');",
    "(0, eval)(input);", "globalThis['eval'](input);", 'vm["runInThisContext"](input);',
    'run(input);', 'new ScriptAlias(input);', 'compile(input);',
    'setTimeout(`run ${input}`, 10);', 'setInterval("code()", 10);',
    'node["outerHTML"] = input;', 'frame.srcdoc = input;', 'node.insertAdjacentHTML("beforeend", input);',
    'document.write(input);', 'frame.setAttribute("srcdoc", input);', '<iframe srcDoc={input} />',
    'setTimeout(() => work(), 10);', 'node.textContent = input;', 'const example = "vm.runInNewContext(input)";',
    '// eval(input); node.innerHTML = input;'
  ].join('\n'));
  assert.deepEqual(findings.map(f => [f.line, f.rule, f.severity]), [
    ...[4, 5, 6, 7, 8, 9, 10, 11].map(line => [line, 'dynamic-code', 'high']),
    ...[12, 13, 14, 15, 16, 17].map(line => [line, 'unsafe-html', 'review'])
  ]);
  assert.doesNotMatch(JSON.stringify(findings), /input|runInNewContext|srcdoc/u);
});

const addon = loadNativeWorkspaceAddon();
test('native review tool enforces project grant, private files and cancellation', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-security-review-'));
  const store = new Store(':memory:');
  try {
    writeFileSync(join(root, 'index.ts'), 'eval(input);');
    const identity = await captureWorkspaceDirectoryIdentity(root);
    assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const project = store.createProject('review');
      const other = store.createProject('other');
      const task = store.createTask(project.id, 'review');
      store.transitionTask(project.id, task.id, task.revision, 'running');
      const registry = new ToolRegistry(store);
      registerSecurityReviewTool(registry, identity, { capability, addon: addon! });
      const grant = { projectId: project.id, scopes: ['security.review'], expiresAt: new Date(Date.now() + 60_000).toISOString() };
      const signal = new AbortController().signal;
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.securityReview', { paths: ['index.ts'] }, 'a', { ...grant, projectId: other.id }, signal), /TOOL_NOT_AUTHORIZED/u);
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.securityReview', { paths: ['../index.ts'] }, 'a', grant, signal), /INVALID_TOOL_INPUT/u);
      const result = await registry.invoke(project.id, task.id, 'workspace.securityReview', { paths: ['index.ts'] }, 'b', grant, signal) as { findings: unknown[] };
      assert.equal(result.findings.length, 1);
      assert.doesNotMatch(JSON.stringify(result), /eval\(input\)/u);
      const abort = new AbortController(); abort.abort();
      await assert.rejects(registry.invoke(project.id, task.id, 'workspace.securityReview', { paths: ['index.ts'] }, 'c', grant, abort.signal));
    } finally { capability.close?.(); }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('harness rejects implicit or cloud security review before claiming work', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('test');
    const task = store.createTask(project.id, 'review');
    const harness = new Harness(store, new ModelRegistry([]));
    await assert.rejects(harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, securityReviewAuthorized: true }, () => {}), /SECURITY_REVIEW_SCOPE_INVALID/u);
    await assert.rejects(harness.runNext(project.id, { privacy: 'cloud-assisted', taskId: task.id, workspaceRoot: '.', securityReviewAuthorized: true }, () => {}), /SECURITY_REVIEW_SCOPE_INVALID/u);
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued');
  } finally { store.close(); }
});

test('run API rejects invalid review authorization and conflicting scopes before execution', async () => {
  const store = new Store(':memory:');
  const token = randomBytes(32).toString('hex');
  const registry = new ModelRegistry([]);
  const app = createApi(store, token, registry, undefined, new Harness(store, registry));
  try {
    const project = store.createProject('review');
    const task = store.createTask(project.id, 'review');
    const url = `/v1/projects/${project.id}/tasks/run-next`;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const base = { privacy: 'local-only', taskId: task.id, workspaceRoot: '.', securityReviewAuthorized: true };
    assert.equal((await app.request(url, { method: 'POST', body: JSON.stringify(base) })).status, 401);
    for (const body of [
      { ...base, securityReviewAuthorized: 'true' }, { ...base, privacy: 'cloud-assisted' },
      { ...base, taskId: undefined }, { ...base, workspaceRoot: undefined }, { ...base, workspaceRoot: '' },
      { ...base, engine: 'codex-app-server' }, { ...base, browserUrl: 'http://127.0.0.1/' }, { ...base, pluginSkill: {} }
    ]) {
      const response = await app.request(url, { method: 'POST', headers, body: JSON.stringify(body) });
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    assert.equal(store.getTask(project.id, task.id)?.state, 'queued');
  } finally { app.dispose(); store.close(); }
});

test('harness confines review tools and requires a later turn to inspect real review evidence', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-surface-'));
  const store = new Store(':memory:');
  const surfaces: string[][] = [];
  const histories: Array<Array<{ role: string; content: string }>> = [];
  const completion = { type: 'function', function: {
    name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Review fixture complete.' })
  } };
  const review = { type: 'function', function: {
    name: 'workspace_securityReview', arguments: JSON.stringify({ paths: ['index.ts'] })
  } };
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' }], (async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url.endsWith('/models')) return Response.json({ data: [{ id: 'model', capabilities: ['chat', 'tools'] }] });
    const payload = await request.json() as { tools: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: string }> };
    const names = payload.tools.map(tool => tool.function.name);
    surfaces.push(names);
    histories.push(payload.messages);
    // First run has no authorization. The authorized run attempts completion before
    // review, then in the same response as review, then after receiving the result.
    const calls = !names.includes('workspace_securityReview') ? [completion]
      : surfaces.length === 2 ? [completion] : surfaces.length === 3 ? [review, completion] : [completion];
    return Response.json({ choices: [{ message: { tool_calls: calls } }] });
  }) as typeof fetch);
  try {
    writeFileSync(join(root, 'index.ts'), 'eval(input);');
    const project = store.createProject('review');
    const harness = new Harness(store, registry, root, undefined, undefined, addon!);
    for (const authorized of [false, true]) {
      const task = store.createTask(project.id, 'Review fixture');
      const result = await harness.runNext(project.id, { privacy: 'local-only', taskId: task.id, workspaceRoot: root,
        securityReviewAuthorized: authorized }, () => {});
      assert.equal(result?.state, 'verifying');
    }
    assert.equal(surfaces.length, 4);
    assert.equal(surfaces[0]!.includes('workspace_securityReview'), false);
    for (const names of surfaces.slice(1)) {
      assert.deepEqual([...names].sort(), ['task_recordCompletion', 'workspace_listFiles', 'workspace_securityReview'].sort());
    }
    const toolMessages = (index: number) => histories[index]!.filter(message => message.role === 'tool').map(message => JSON.parse(message.content) as Record<string, unknown>);
    assert.ok(toolMessages(2).some(message => message.error === 'SECURITY_REVIEW_RESULT_REQUIRED'));
    const reviewed = toolMessages(3).find(message => message.tool === 'workspace.securityReview');
    assert.ok(reviewed);
    assert.deepEqual((reviewed.result as { findings: unknown[] }).findings, [{ path: 'index.ts', line: 1, rule: 'dynamic-code', severity: 'high' }]);
    assert.ok(toolMessages(3).some(message => message.error === 'SECURITY_REVIEW_RESULT_REQUIRED'));
    assert.doesNotMatch(JSON.stringify(reviewed), /eval\(input\)/u);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
