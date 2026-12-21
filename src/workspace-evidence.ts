import { createHash, randomUUID } from 'node:crypto';
import type { WorkspaceValidation } from './workspace-validation.js';
import type { IsolatedTestResult } from './workspace-isolated-tests.js';

export type WorkspaceEvidenceKind = 'check' | 'lint' | 'build' | 'test';
export type WorkspaceEvidence = {
  id: string; taskId: string; kind: WorkspaceEvidenceKind; sourceFingerprint: string;
  snapshotFingerprint?: string;
  preparationFingerprint?: string; compilerVersion?: string;
  success: boolean; complete: boolean; files: number; resultFingerprint: string; durationMs: number; createdAt: string;
};

export function lintEvidence(taskId: string, result: WorkspaceValidation): WorkspaceEvidence {
  const evidence = validationEvidence(taskId, result);
  return { ...evidence, kind: 'lint', success: result.filesChecked > 0 && result.diagnostics.length === 0 };
}

/** Retain only bounded metadata. Source text, diagnostics and process output stay out of the journal. */
export function validationEvidence(taskId: string, result: WorkspaceValidation): WorkspaceEvidence {
  const kind = result.build ? 'build' : 'check';
  const summary = [result.diagnostics.map(d => [d.path, d.line, d.column, d.code, d.severity]), result.build ?? null];
  return makeEvidence(taskId, kind, result.sourceFingerprint, result.filesChecked,
    result.filesChecked > 0 && !result.diagnostics.some(d => d.severity === 'error') && (!result.build || result.build.success),
    !result.truncated && !result.build?.truncated, result.durationMs, summary);
}

export function testEvidence(taskId: string, result: IsolatedTestResult): WorkspaceEvidence {
  const success = result.exitCode === 0 && !result.timedOut;
  const evidence = makeEvidence(taskId, 'test', result.sourceFingerprint, result.files, success,
    success && result.scope === 'all' && result.complete && !result.truncated, result.durationMs,
    [result.scope, result.selectedPaths, result.snapshotFingerprint, result.preparationFingerprint, result.compilerVersion, result.exitCode, result.timedOut, result.tests, result.output]);
  return { ...evidence, snapshotFingerprint: result.snapshotFingerprint,
    preparationFingerprint: result.preparationFingerprint, compilerVersion: result.compilerVersion };
}

function makeEvidence(taskId: string, kind: WorkspaceEvidenceKind, sourceFingerprint: string, files: number,
  success: boolean, complete: boolean, durationMs: number, summary: unknown): WorkspaceEvidence {
  return { id: randomUUID(), taskId, kind, sourceFingerprint, success, complete, files, durationMs,
    createdAt: new Date().toISOString(), resultFingerprint: createHash('sha256').update(JSON.stringify(summary)).digest('hex') };
}
