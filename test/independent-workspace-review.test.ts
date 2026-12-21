import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { reviewWorkspaceEvidence } from '../src/independent-workspace-review.js';
import { Store } from '../src/storage.js';
import { ModelRegistry } from '../src/models.js';
import { Harness } from '../src/harness.js';
import { createApi } from '../src/api.js';
import { validationEvidence } from '../src/workspace-evidence.js';
import { captureWorkspaceSnapshot } from '../src/workspace-snapshot.js';
import { Value } from 'typebox/value';
import { independentWorkspaceReviewSchema } from '../src/workspace-inspection-contracts.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';
import { acceptsWorkspaceReview } from '../src/workspace-review-gate.js';

const addon = loadNativeWorkspaceAddon();

test('native review blocks captured reads before assignment until the binding is initialized', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-initialization-'));
  try {
    writeFileSync(join(root, 'state.ts'), 'export function load(flag: boolean) { let value: number; if (flag) value = 1; return value; }');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.ok(result.findings.some(f => f.path === 'state.ts' && f.rule === 'local-type-mismatch'));
      assert.equal(acceptsWorkspaceReview(result), false);
      writeFileSync(join(root, 'state.ts'), 'export function load(flag: boolean) { let value = 0; if (flag) value = 1; return value; }');
      assert.equal(acceptsWorkspaceReview(await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal)), true);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('native review carries local call and property defects into the acceptance gate', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-local-calls-'));
  try {
    writeFileSync(join(root, 'app.ts'), [
      'const settings: { enabled: boolean } = { enabled: true };',
      'export const missing = settings.missing;',
      'function add(a: number, b: number) { return a + b; }',
      'export const incorrect = add(1);'
    ].join('\n'));
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      for (const line of [2, 4]) assert.ok(result.findings.some(f => f.path === 'app.ts' && f.line === line && f.rule === 'local-type-mismatch'));
      assert.equal(acceptsWorkspaceReview(result), false);
      assert.doesNotMatch(JSON.stringify(result.findings), /settings|enabled|add\(1\)/u);
      writeFileSync(join(root, 'app.ts'), 'export const valid = 1;');
      const fixed = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.equal(acceptsWorkspaceReview(fixed), true);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('native independent reviewer carries control-flow defects through the review gate', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-control-'));
  try {
    writeFileSync(join(root, 'control.ts'), [
      'export function missing(flag: boolean): number { if (flag) return 1; }',
      'export function unreachable() { return 1; const dead = 2; }',
      'export function fallthrough(n: number) { switch (n) { case 1: n++; case 2: break; } }',
    ].join('\n'));
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const review = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      for (const rule of ['incomplete-return-path', 'unreachable-code', 'switch-fallthrough']) {
        assert.ok(review.findings.some(f => f.rule === rule), rule);
      }
      assert.equal(acceptsWorkspaceReview(review), false);
      const acknowledgment = { reviewFingerprint: review.reviewFingerprint, acknowledgments: review.findings.map(f => ({
        path: f.path, line: f.line, rule: f.rule, rationale: 'Reviewed against the intended control flow in the project.'
      })) };
      assert.equal(acceptsWorkspaceReview(review, acknowledgment), true);
      writeFileSync(join(root, 'control.ts'), 'export const valid = 1;');
      const changed = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.equal(acceptsWorkspaceReview(changed, acknowledgment), false);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('independent native review exposes unresolved relative source modules without leaking their names', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-unresolved-'));
  try {
    writeFileSync(join(root, 'entry.ts'), "import { value } from './generated.js';\nexport { value };\n");
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const review = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.ok(review.findings.some(f => f.path === 'entry.ts' && f.line === 1 && f.rule === 'unresolved-relative-module'));
      assert.doesNotMatch(JSON.stringify(review.findings), /generated/u);
      writeFileSync(join(root, 'generated.ts'), 'export const value = 1;\n');
      const resolved = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.equal(resolved.findings.some(f => f.rule === 'unresolved-relative-module'), false);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('native review gates missing JavaScript re-exports and clears after the module is captured', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-js-exports-'));
  try {
    writeFileSync(join(root, 'entry.mjs'), "export { value } from './generated.mjs';\n");
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const review = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.ok(review.findings.some(f => f.path === 'entry.mjs' && f.line === 1 && f.rule === 'unresolved-relative-module'));
      assert.equal(acceptsWorkspaceReview(review), false);
      assert.doesNotMatch(JSON.stringify(review.findings), /generated/u);
      writeFileSync(join(root, 'generated.mjs'), 'export const value = 1;\n');
      const resolved = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.equal(resolved.findings.some(f => f.rule === 'unresolved-relative-module'), false);
      assert.equal(acceptsWorkspaceReview(resolved), true);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('native review gates missing extensionless directory imports until an index is captured', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-extensionless-'));
  try {
    writeFileSync(join(root, 'entry.ts'), "export { value } from './feature';\n");
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const review = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.ok(review.findings.some(f => f.path === 'entry.ts' && f.line === 1 && f.rule === 'unresolved-relative-module'));
      assert.equal(acceptsWorkspaceReview(review), false);
      assert.doesNotMatch(JSON.stringify(review.findings), /feature/u);
      const { mkdirSync } = await import('node:fs');
      mkdirSync(join(root, 'feature'));
      writeFileSync(join(root, 'feature', 'index.ts'), 'export const value = 1;\n');
      const resolved = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.equal(resolved.findings.some(f => f.rule === 'unresolved-relative-module'), false);
      assert.equal(acceptsWorkspaceReview(resolved), true);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('independent native review detects seeded VM execution and refuses acknowledgment of high findings', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-independent-vm-'));
  try {
    writeFileSync(join(root, 'runner.ts'), "import { runInNewContext as run } from 'node:vm';\nexport const result = run('1 + 1');\n");
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const review = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.ok(review.findings.some(f => f.path === 'runner.ts' && f.line === 2 && f.rule === 'dynamic-code' && f.severity === 'high'));
      const { acceptsWorkspaceReview } = await import('../src/workspace-review-gate.js');
      assert.equal(acceptsWorkspaceReview(review, { reviewFingerprint: review.reviewFingerprint, acknowledgments: [{
        path: 'runner.ts', line: 2, rule: 'dynamic-code', rationale: 'This was intentionally seeded for the test.'
      }] }), false);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('independent worker checks captured Node ESM and CommonJS TypeScript defects', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-independent-node-modules-'));
  try {
    writeFileSync(join(root, 'model.mts'), 'export const present = 1;');
    writeFileSync(join(root, 'consumer.mts'), "import { absent } from './model.mjs';\nexport const invalid: string = 42;");
    writeFileSync(join(root, 'broken.cts'), 'const value: number = "wrong";\nconst broken = ;');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.equal(result.truncated, false);
      assert.equal(result.filesReviewed, 3);
      assert.ok(result.findings.some(f => f.path === 'consumer.mts' && f.line === 1 && f.rule === 'local-missing-export'));
      assert.ok(result.findings.some(f => f.path === 'consumer.mts' && f.line === 2 && f.rule === 'local-type-mismatch'));
      assert.ok(result.findings.some(f => f.path === 'broken.cts' && f.line === 1 && f.rule === 'local-type-mismatch'));
      assert.ok(result.findings.some(f => f.path === 'broken.cts' && f.line === 2 && f.rule === 'syntax-error'));
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('independent review reports a broken captured module contract with a navigable source line', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-independent-contract-'));
  try {
    writeFileSync(join(root, 'model.ts'), 'export const actual = 1;');
    writeFileSync(join(root, 'consumer.ts'), "import { missing } from './model.js';\nexport const result = missing;");
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.deepEqual(result.findings, [{ path: 'consumer.ts', line: 1, rule: 'local-missing-export', severity: 'review' }]);
      assert.doesNotMatch(JSON.stringify(result), /import \{ missing \}|export const actual/u);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('independent worker reports seeded syntax and type defects from real workspace files', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-independent-defects-'));
  try {
    writeFileSync(join(root, 'syntax.ts'), 'export const broken = ;');
    writeFileSync(join(root, 'types.ts'), 'export const count: number = "wrong";');
    writeFileSync(join(root, 'state.ts'), "export function handle(state: 'running' | 'paused') {\n  if (state === 'running') {\n    if (state === 'paused') return false;\n  }\n  return true;\n}");
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const result = await reviewWorkspaceEvidence(identity, capability, addon!, [], new AbortController().signal);
      assert.ok(result.findings.some(f => f.path === 'syntax.ts' && f.line === 1 && f.rule === 'syntax-error'));
      assert.ok(result.findings.some(f => f.path === 'types.ts' && f.line === 1 && f.rule === 'local-type-mismatch'));
      assert.ok(result.findings.some(f => f.path === 'state.ts' && f.line === 3 && f.rule === 'local-type-mismatch'));
      assert.doesNotMatch(JSON.stringify(result), /broken =|wrong/u);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('independent review rejects source and test edits during analysis and honors cancellation', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-race-'));
  try {
    writeFileSync(join(root, 'app.ts'), 'export const value = 1;');
    writeFileSync(join(root, 'app.test.js'), 'const value = 1;');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      const tests = await captureWorkspaceSnapshot(identity, capability, addon!, signal, 'node-tests');
      const evidence = { ...validationEvidence('task', { diagnostics: [], filesChecked: 1, sourceFingerprint: tests.fingerprint,
        truncated: false, durationMs: 1, mode: 'bounded-typescript' }), kind: 'test' as const, snapshotFingerprint: tests.fingerprint };
      for (const scenario of ['source', 'test', 'abort'] as const) {
        const controller = new AbortController();
        let listings = 0;
        // Intercept real directory reads at the post-worker traversal boundary.
        const observed = new Proxy(capability, { get(target, property) {
          if (property === 'listDirectory') return async (...args: Parameters<typeof capability.listDirectory>) => {
            listings++;
            if (listings === 3 && scenario === 'source') writeFileSync(join(root, 'app.ts'), 'export const value = 2;');
            if (listings === 4 && scenario === 'test') writeFileSync(join(root, 'app.test.js'), 'const value = 2;');
            if (listings === 3 && scenario === 'abort') controller.abort(new Error('cancel-review'));
            return target.listDirectory(...args);
          };
          const value: unknown = Reflect.get(target, property);
          return typeof value === 'function' ? value.bind(target) : value;
        } });
        await assert.rejects(reviewWorkspaceEvidence(identity, observed, addon!, [evidence], controller.signal),
          scenario === 'abort' ? /cancel-review/u : /WORKSPACE_REVIEW_CHANGED/u);
        writeFileSync(join(root, 'app.ts'), 'export const value = 1;');
        writeFileSync(join(root, 'app.test.js'), 'const value = 1;');
      }
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('independent review checks captured sources and evidence freshness without returning source text', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-independent-review-'));
  try {
    writeFileSync(join(root, 'index.ts'), 'eval(input);');
    writeFileSync(join(root, 'secret.ts'), 'const ' + 'token' + ' = "' + 'gh' + 'p_' + 'A'.repeat(30) + '";');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      const first = await reviewWorkspaceEvidence(identity, capability, addon!, [], signal);
      assert.equal(first.filesReviewed, 1);
      assert.equal(first.filesAvailable, 1);
      assert.equal(first.truncated, false); // Private files are excluded by policy before capture.
      assert.deepEqual(first.findings, [{ path: 'index.ts', line: 1, rule: 'dynamic-code', severity: 'high' }]);
      assert.doesNotMatch(JSON.stringify(first), /eval\(input\)|gh[p]_/u);
      const evidence = validationEvidence('task', { diagnostics: [], filesChecked: 1, sourceFingerprint: first.sourceFingerprint,
        truncated: false, durationMs: 1, mode: 'bounded-typescript' });
      const current = await reviewWorkspaceEvidence(identity, capability, addon!, [evidence], signal);
      assert.equal(current.evidence[0]?.current, true);
      writeFileSync(join(root, 'index.ts'), 'export const value = 1;');
      const changed = await reviewWorkspaceEvidence(identity, capability, addon!, [evidence], signal);
      assert.equal(changed.evidence[0]?.current, false); assert.equal(changed.findings.length, 0);
      const abort = new AbortController(); abort.abort();
      await assert.rejects(reviewWorkspaceEvidence(identity, capability, addon!, [], abort.signal));
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('independent review API requires authentication and a project-bound workspace', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-independent-api-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:'), fixtureAuth = randomBytes(32).toString('hex'), registry = new ModelRegistry([]);
  const app = createApi(store, fixtureAuth, registry, undefined, new Harness(store, registry, root, undefined, undefined, addon!));
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'index.ts'), 'export const value = 1;');
    const project = store.createProject('review'), other = store.createProject('other');
    const task = store.createTask(project.id, 'Review');
    store.transitionTask(project.id, task.id, task.revision, 'running');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    store.setTaskWorkspaceIdentity(project.id, task.id, identity);
    const url = `/v1/projects/${project.id}/tasks/${task.id}/workspace/independent-review`;
    const headers = { authorization: `Bearer ${fixtureAuth}` };
    assert.equal((await app.request(url, { method: 'POST' })).status, 401);
    assert.equal((await app.request(url.replace(project.id, other.id), { method: 'POST', headers })).status, 404);
    assert.equal((await app.request(url + '?path=outside', { method: 'POST', headers })).status, 400);
    const response = await app.request(url, { method: 'POST', headers });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const result = await response.json() as { filesReviewed: number; findings: unknown[] };
    assert.ok(Value.Check(independentWorkspaceReviewSchema, result));
    assert.ok(generateGatewayOpenApi().paths['/v1/projects/{projectId}/tasks/{taskId}/workspace/independent-review'].post);
    assert.equal(result.filesReviewed, 1); assert.deepEqual(result.findings, []);
  } finally {
    app.dispose(); store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
