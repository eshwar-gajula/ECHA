import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateAcceptance, parseRequirementStatuses, readAcceptanceReceipt, verifyAcceptanceEvidence, verifyPhaseEvidence } from '../scripts/check-acceptance.mjs';

const matrix = readFileSync('docs/implementation/TRACEABILITY.md', 'utf8');
const state = JSON.parse(readFileSync('docs/implementation/state.json', 'utf8'));

test('acceptance receipt reads reject empty, oversized and non-file entries', () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-receipt-read-'));
  try {
    const path = join(root, 'receipt.json');
    writeFileSync(path, '{}');
    assert.equal(readAcceptanceReceipt(path).toString(), '{}');
    for (const bytes of [Buffer.alloc(0), Buffer.alloc(1_000_001)]) {
      writeFileSync(path, bytes);
      assert.throws(() => readAcceptanceReceipt(path), /INVALID_ACCEPTANCE_RECEIPT/u);
    }
    assert.throws(() => readAcceptanceReceipt(root), /INVALID_ACCEPTANCE_RECEIPT/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('acceptance receipt reads reject symbolic links', t => {
  const root = mkdtempSync(join(tmpdir(), 'echa-receipt-link-'));
  try {
    writeFileSync(join(root, 'actual.json'), '{}');
    try { symlinkSync(join(root, 'actual.json'), join(root, 'link.json'), 'file'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') { t.skip('File symlinks unavailable'); return; }
      throw error;
    }
    assert.throws(() => readAcceptanceReceipt(join(root, 'link.json')), /INVALID_ACCEPTANCE_RECEIPT/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('acceptance counts every authoritative requirement and cannot approve partial phases', () => {
  const report = evaluateAcceptance(matrix, state);
  assert.equal(parseRequirementStatuses(matrix).size, 104);
  assert.equal(Object.values(report.requirements).reduce((a, b) => a + b, 0), 104);
  const partialState = { ...state, releaseReady: true, phases: { ...state.phases, '0': 'partial' } };
  assert.equal(evaluateAcceptance(matrix, partialState).releaseReady, false);
  assert.ok(report.unverifiedPhases.includes(0) || state.phases['0'] === 'verified');
});

test('acceptance rejects incomplete, duplicate and invalid status records', () => {
  assert.throws(() => parseRequirementStatuses(matrix.replace('| 001 |', '| 999 |')), /INVALID_REQUIREMENT_ID/u);
  assert.throws(() => parseRequirementStatuses(matrix.replace('| 001 |', '| 002 |')), /INVALID_REQUIREMENT_ID/u);
  const invalidStatus = matrix.replace(/^(\| 001 \|[^\r\n]*\| )Partial(?= — | \|)/mu, '$1Unknown');
  assert.notEqual(invalidStatus, matrix);
  assert.throws(() => parseRequirementStatuses(invalidStatus), /INVALID_REQUIREMENT_STATUS/u);
  assert.throws(() => evaluateAcceptance(matrix, { ...state, phases: {} }), /INVALID_PHASE_STATE/u);
});

test('supplemental numeric evidence cannot change the authoritative matrix', () => {
  const supplement = '| 088 | Historical evidence | Partial |\n\n';
  assert.deepEqual(parseRequirementStatuses(supplement + matrix), parseRequirementStatuses(matrix));
  const header = '| ID | Requirement | Source | Current implementation | Evidence | Status |';
  assert.throws(() => parseRequirementStatuses(matrix + '\n' + header), /INVALID_REQUIREMENT_TABLE/u);
});

test('verified requirements need an intact, scoped, successful evidence receipt', () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-acceptance-evidence-'));
  try {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=' + join(root, 'no-hooks'), ...args], { cwd: root, encoding: 'utf8', windowsHide: true,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key))) });
    git('init', '--quiet');
    git('-c', 'user.name=ECHA Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '--allow-empty', '-m', 'fixture');
    const commit = git('rev-parse', 'HEAD').trim();
    const unrelated = git('-c', 'user.name=ECHA Test', '-c', 'user.email=test@example.invalid', 'commit-tree',
      'HEAD^{tree}', '-m', 'unrelated').trim();
    const directory = join(root, 'docs/implementation/evidence');
    mkdirSync(directory, { recursive: true });
    const receipt = { schemaVersion: 1, requirementId: 1, outcome: 'passed', exitCode: 0,
      command: 'pnpm test', sourceCommit: commit, evidenceType: 'automated' };
    const path = 'docs/implementation/evidence/test.json';
    const write = (value: unknown) => {
      const bytes = Buffer.from(JSON.stringify(value));
      writeFileSync(join(root, path), bytes);
      return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
    };
    const reference = write(receipt);
    assert.equal(verifyAcceptanceEvidence(root, 1, reference), true);
    assert.equal(verifyPhaseEvidence(root, 1, reference), false, 'a requirement receipt cannot verify a phase');
    const phaseReference = write({ ...receipt, requirementId: undefined, phaseId: 1 });
    assert.equal(verifyPhaseEvidence(root, 1, phaseReference), true);
    assert.equal(verifyPhaseEvidence(root, 2, phaseReference), false);
    write(receipt);
    writeFileSync(join(root, 'source.ts'), 'export const changed = true;');
    assert.equal(verifyAcceptanceEvidence(root, 1, reference), false, 'untracked source invalidates old evidence');
    git('add', 'source.ts');
    assert.equal(verifyAcceptanceEvidence(root, 1, reference), false, 'staged source invalidates old evidence');
    git('-c', 'user.name=ECHA Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'source change');
    assert.equal(verifyAcceptanceEvidence(root, 1, reference), false, 'later source commits invalidate old evidence');
    writeFileSync(join(root, 'source.ts'), 'export const changed = false;');
    git('add', 'source.ts');
    git('-c', 'user.name=ECHA Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'second source change');
    const currentReceipt = { ...receipt, sourceCommit: git('rev-parse', 'HEAD').trim() };
    assert.equal(verifyAcceptanceEvidence(root, 1, write(currentReceipt)), true);
    write(receipt);
    assert.equal(verifyAcceptanceEvidence(root, 2, reference), false);
    assert.equal(verifyAcceptanceEvidence(root, 1, write({ ...receipt, sourceCommit: 'a'.repeat(40) })), false);
    assert.equal(verifyAcceptanceEvidence(root, 1, write({ ...receipt, sourceCommit: unrelated })), false);
    write(receipt);
    assert.equal(verifyAcceptanceEvidence(root, 1, { ...reference, sha256: '0'.repeat(64) }), false);
    assert.equal(verifyAcceptanceEvidence(root, 1, { ...reference, path: 'docs/implementation/evidence/../../../test.json' }), false);
    assert.equal(verifyAcceptanceEvidence(root, 1, write({ ...receipt, exitCode: 1 })), false);
    const allVerified = matrix.replace(/^(\| \d{3} \|[^\r\n]*\| )Partial(?: — [^|]*)?(?= \|)/gmu, '$1Verified');
    const phaseState = { ...state, releaseReady: true, phases: Object.fromEntries(Array.from({ length: 19 }, (_, i) => [i, 'verified'])) };
    const report = evaluateAcceptance(allVerified, phaseState);
    assert.equal(report.releaseReady, false);
    assert.ok(report.missingEvidence.includes(1));
    const allPhases = evaluateAcceptance(allVerified, phaseState, () => true);
    assert.equal(allPhases.releaseReady, false, 'verified phases also require scoped receipts');
    assert.equal(allPhases.missingPhaseEvidence.length, 19);
    assert.equal(evaluateAcceptance(allVerified, phaseState, () => true, () => true).releaseReady, true);
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
