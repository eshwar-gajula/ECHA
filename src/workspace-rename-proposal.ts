import { createHash } from 'node:crypto';
import { previewWorkspaceRename, validWorkspaceRenamePreview } from './workspace-rename-preview.js';
import { isSecurityReviewPath } from './secure-code-review.js';
import { readWorkspaceFile } from './workspace-browser.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';

type Input = { path: string; symbolPath: string; line: number; column: number; newName: string; expectedSha256: string; sourceFingerprint: string };

export function validRenameProposal(value: unknown): value is Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return Object.keys(input).every(key => ['path', 'symbolPath', 'line', 'column', 'newName', 'expectedSha256', 'sourceFingerprint'].includes(key)) &&
    isSecurityReviewPath(input.path) && !input.path.includes('\\') && typeof input.expectedSha256 === 'string' &&
    /^[a-f0-9]{64}$/u.test(input.expectedSha256) && typeof input.sourceFingerprint === 'string' &&
    /^[a-f0-9]{64}$/u.test(input.sourceFingerprint) && validWorkspaceRenamePreview({
      path: input.symbolPath, line: input.line, column: input.column, newName: input.newName
    });
}

/** Turn a fresh compiler preview into one exact, hash-bound replacement for
 * the normal human-reviewed patch workflow. This function never writes files. */
export async function prepareRenameProposal(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, input: Input, signal: AbortSignal) {
  if (!validRenameProposal(input)) throw new Error('WORKSPACE_RENAME_INVALID');
  const preview = await previewWorkspaceRename(identity, capability, addon, {
    path: input.symbolPath, line: input.line, column: input.column, newName: input.newName
  }, signal);
  if (preview.sourceFingerprint !== input.sourceFingerprint) throw new Error('PATCH_PRECONDITION_FAILED');
  if (preview.diagnostics.introducedErrors > 0) throw new Error('WORKSPACE_RENAME_DIAGNOSTICS');
  const edits = preview.edits.filter(edit => edit.path === input.path);
  if (!edits.length || edits.some(edit => edit.originalSha256 !== input.expectedSha256)) throw new Error('PATCH_PRECONDITION_FAILED');
  const file = await readWorkspaceFile(identity, capability, addon, input.path, signal);
  if (file.sha256 !== input.expectedSha256) throw new Error('PATCH_PRECONDITION_FAILED');
  let content = file.text, previousStart = content.length;
  for (const edit of edits) {
    if (edit.start < 0 || edit.start + edit.length > previousStart || content.slice(edit.start, edit.start + edit.length) !== edit.oldText) {
      throw new Error('PATCH_PRECONDITION_FAILED');
    }
    content = content.slice(0, edit.start) + edit.newText + content.slice(edit.start + edit.length);
    previousStart = edit.start;
  }
  if (Buffer.byteLength(content) > 65_536 || content.includes('\0') || content === file.text) throw new Error('INVALID_PATCH_PROPOSAL');
  return { path: file.path, expectedSha256: file.sha256, content, updatedSha256: createHash('sha256').update(content).digest('hex') };
}
