import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { lintEvidence, testEvidence, validationEvidence } from '../src/workspace-evidence.js';
import { captureWorkspaceSnapshot } from '../src/workspace-snapshot.js';
import { lintWorkspaceSources, validateWorkspaceSources } from '../src/workspace-validation.js';
import { reviewWorkspaceEvidence } from '../src/independent-workspace-review.js';
import { acceptsWorkspaceReview } from '../src/workspace-review-gate.js';

const addon = loadNativeWorkspaceAddon();

test('independent high-severity findings prevent completion with otherwise passing receipts', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-gate-'));
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  const store = new Store(':memory:');
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    // This is a syntactically valid, compiling security defect.
    writeFileSync(join(root, 'app.ts'), 'export function run(input: string) { return eval(input); }\n');
    writeFileSync(join(root, 'app.test.js'), 'import test from "node:test"; test("fixture", () => {});\n');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    const signal = new AbortController().signal;
    try {
      const project = store.createProject('Independent completion');
      const task = store.createTask(project.id, 'Verify a feature');
      const running = store.transitionTask(project.id, task.id, task.revision, 'running');
      store.setTaskWorkspaceIdentity(project.id, task.id, identity);
      const build = validationEvidence(task.id, await validateWorkspaceSources(identity, capability, addon!, signal, true));
      const snapshot = await captureWorkspaceSnapshot(identity, capability, addon!, signal, 'node-tests');
      // Isolate the completion gate from Docker availability. This synthetic test
      // receipt is not evidence of a production test run.
      const tests = testEvidence(task.id, { exitCode: 0, timedOut: false, files: snapshot.count, tests: 1,
        sourceFingerprint: snapshot.fingerprint, snapshotFingerprint: snapshot.fingerprint, truncated: false,
        scope: 'all', selectedPaths: [], complete: true, output: '', durationMs: 1 });
      assert.ok(build.success && build.complete && tests.success && tests.complete);
      store.recordWorkspaceEvidence(project.id, build); store.recordWorkspaceEvidence(project.id, tests);
      const review = await reviewWorkspaceEvidence(identity, capability, addon!, [build, tests], signal);
      assert.ok(review.findings.some(f => f.rule === 'dynamic-code' && f.severity === 'high'));
      assert.ok(review.evidence.every(e => e.current));
      store.transitionTask(project.id, task.id, running.revision, 'verifying');
      const harness = new Harness(store, new ModelRegistry([]), root, undefined, undefined, addon!);
      const result = await harness.verify(project.id, task.id, 'Build and tests passed', [], undefined, undefined, undefined, [build.id, tests.id]);
      assert.equal(result.state, 'blocked', 'A flagged security defect must not pass independent verification.');
    } finally { capability.close?.(); }
  } finally {
    store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test('review acknowledgment requires exact current findings and cannot waive high or incomplete coverage', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-review-ack-'));
  const store = new Store(':memory:');
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'app.ts'), 'export const value = 42;');
    writeFileSync(join(root, 'view.js'), 'export function show(node, text) { node.innerHTML = text; }');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    const signal = new AbortController().signal;
    try {
      const project = store.createProject('Review acknowledgments');
      const task = store.createTask(project.id, 'Review JavaScript');
      const running = store.transitionTask(project.id, task.id, task.revision, 'running');
      store.setTaskWorkspaceIdentity(project.id, task.id, identity);
      const review = await reviewWorkspaceEvidence(identity, capability, addon!, [], signal);
      assert.equal(review.findings[0]?.rule, 'unsafe-html', 'JavaScript is included in independent review.');
      const finding = review.findings[0]!;
      const acknowledgment = { reviewFingerprint: review.reviewFingerprint, acknowledgments: [{ path: finding.path,
        line: finding.line, rule: finding.rule, rationale: 'This is a static, trusted template reviewed by the operator.' }] };
      assert.equal(acceptsWorkspaceReview(review), false);
      assert.equal(acceptsWorkspaceReview(review, acknowledgment), true);
      assert.equal(acceptsWorkspaceReview(review, { ...acknowledgment, reviewFingerprint: '0'.repeat(64) }), false);
      assert.equal(acceptsWorkspaceReview({ ...review, truncated: true }, acknowledgment), false);
      assert.equal(acceptsWorkspaceReview({ ...review, findings: [{ ...finding, severity: 'high' }] }, acknowledgment), false);
      assert.equal(acceptsWorkspaceReview(review, { ...acknowledgment, acknowledgments: [...acknowledgment.acknowledgments, ...acknowledgment.acknowledgments] }), false);
      for (const rationale of [
        'Reviewed static template.\nInjected log entry.',
        'Reviewed static template.\u0085Injected log entry.',
        'Reviewed static template with ' + ['Bearer', 'abcdefghijklmnopqrstuvwxyz.'].join(' ')
      ]) assert.equal(acceptsWorkspaceReview(review, { ...acknowledgment,
        acknowledgments: [{ ...acknowledgment.acknowledgments[0]!, rationale }] }), false);
      const { createHash } = await import('node:crypto');
      const claim = { kind: 'workspace.readText' as const, path: 'app.ts', sha256: createHash('sha256').update('export const value = 42;').digest('hex') };
      store.setTaskWorkspaceCompletionEvidence(project.id, task.id, 'Read source', [claim]);
      store.transitionTask(project.id, task.id, running.revision, 'verifying');
      const harness = new Harness(store, new ModelRegistry([]), root, undefined, undefined, addon!);
      const result = await harness.verify(project.id, task.id, 'Reviewed source and indicator', [claim], undefined, undefined, undefined, undefined, acknowledgment);
      assert.equal(result.state, 'completed');
      const event = store.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type='workspace.review-acknowledged'").get(task.id) as { payload: string };
      const audit = JSON.parse(event.payload) as { reviewFingerprint: string; acknowledgments: Array<{ rationaleSha256: string; rationaleCharacters: number }> };
      assert.equal(audit.reviewFingerprint, review.reviewFingerprint);
      assert.match(audit.acknowledgments[0]!.rationaleSha256, /^[a-f0-9]{64}$/u);
      assert.equal(audit.acknowledgments[0]!.rationaleCharacters, acknowledgment.acknowledgments[0]!.rationale.length);
      assert.equal(event.payload.includes(acknowledgment.acknowledgments[0]!.rationale), false);
    } finally { capability.close?.(); }
  } finally {
    store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test('optional lint evidence must be successful, current and from the same task', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-lint-attest-')), store = new Store(':memory:');
  const previous = process.env.ECHA_WORKSPACE_ROOT;
  try {
    process.env.ECHA_WORKSPACE_ROOT = root;
    writeFileSync(join(root, 'app.ts'), 'export const value: number = 42;');
    writeFileSync(join(root, 'app.test.js'), 'import test from "node:test"; test("fixture", () => {});');
    const identity = (await captureWorkspaceDirectoryIdentity(root))!;
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    const signal = new AbortController().signal;
    try {
      const project = store.createProject('Lint attestation'), task = store.createTask(project.id, 'Verify');
      const running = store.transitionTask(project.id, task.id, 0, 'running');
      store.setTaskWorkspaceIdentity(project.id, task.id, identity);
      const build = validationEvidence(task.id, await validateWorkspaceSources(identity, capability, addon!, signal, true));
      const lint = lintEvidence(task.id, await lintWorkspaceSources(identity, capability, addon!, signal));
      const snapshot = await captureWorkspaceSnapshot(identity, capability, addon!, signal, 'node-tests');
      const tests = testEvidence(task.id, { exitCode: 0, timedOut: false, files: snapshot.count, tests: 1,
        sourceFingerprint: snapshot.fingerprint, snapshotFingerprint: snapshot.fingerprint, truncated: false,
        scope: 'all', selectedPaths: [], complete: true, output: '', durationMs: 1 });
      for (const evidence of [build, lint, tests]) store.recordWorkspaceEvidence(project.id, evidence);
      store.transitionTask(project.id, task.id, running.revision, 'verifying');
      const harness = new Harness(store, new ModelRegistry([]), root, undefined, undefined, addon!);
      const result = await harness.verify(project.id, task.id, 'Reviewed build, lint and synthetic test receipt.', [], undefined,
        undefined, undefined, [build.id, tests.id, lint.id]);
      assert.equal(result.state, 'completed');
      const receipt = store.db.prepare("SELECT payload FROM events WHERE scope_id=? AND type='task.workspace-verification-attested'").get(project.id) as { payload: string };
      assert.equal((JSON.parse(receipt.payload) as { evidenceIds: string[] }).evidenceIds.length, 3);
      const other = store.createTask(project.id, 'Other');
      const otherRunning = store.transitionTask(project.id, other.id, 0, 'running');
      store.setTaskWorkspaceIdentity(project.id, other.id, identity);
      store.transitionTask(project.id, other.id, otherRunning.revision, 'verifying');
      assert.equal((await harness.verify(project.id, other.id, 'Foreign receipts', [], undefined,
        undefined, undefined, [build.id, tests.id, lint.id])).state, 'blocked');
      const staleTask = store.createTask(project.id, 'Stale lint');
      const staleRunning = store.transitionTask(project.id, staleTask.id, 0, 'running');
      store.setTaskWorkspaceIdentity(project.id, staleTask.id, identity);
      const staleLint = lintEvidence(staleTask.id, await lintWorkspaceSources(identity, capability, addon!, signal));
      writeFileSync(join(root, 'app.ts'), 'export const value: number = 43;');
      const newBuild = validationEvidence(staleTask.id, await validateWorkspaceSources(identity, capability, addon!, signal, true));
      const newSnapshot = await captureWorkspaceSnapshot(identity, capability, addon!, signal, 'node-tests');
      const newTests = testEvidence(staleTask.id, { exitCode: 0, timedOut: false, files: newSnapshot.count, tests: 1,
        sourceFingerprint: newSnapshot.fingerprint, snapshotFingerprint: newSnapshot.fingerprint, truncated: false,
        scope: 'all', selectedPaths: [], complete: true, output: '', durationMs: 1 });
      for (const evidence of [newBuild, newTests, staleLint]) store.recordWorkspaceEvidence(project.id, evidence);
      store.transitionTask(project.id, staleTask.id, staleRunning.revision, 'verifying');
      assert.equal((await harness.verify(project.id, staleTask.id, 'Stale lint', [], undefined,
        undefined, undefined, [newBuild.id, newTests.id, staleLint.id])).state, 'blocked');

    } finally { capability.close?.(); }
  } finally {
    store.close();
    if (previous === undefined) delete process.env.ECHA_WORKSPACE_ROOT; else process.env.ECHA_WORKSPACE_ROOT = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
