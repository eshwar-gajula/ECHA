import type { PlanAcceptanceCheck, WorkspaceBrowserFile } from '../api';

/** A hash can fill only the unchanged file check that requested it. */
export function planEvidenceHashResult(initial: Extract<PlanAcceptanceCheck, { kind: 'workspace-file-sha256' }>,
  current: PlanAcceptanceCheck | undefined, file: WorkspaceBrowserFile): 'apply' | 'changed' | 'invalid' {
  if (file.path !== initial.path.trim() || !/^[a-f\d]{64}$/u.test(file.sha256)) return 'invalid';
  if (current?.kind !== 'workspace-file-sha256' || current.path.trim() !== initial.path.trim() || current.sha256 !== initial.sha256) return 'changed';
  return 'apply';
}
