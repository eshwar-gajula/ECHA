import { IsolatedRunnerCleanupError, runIsolatedWorkspaceTests, validIsolatedTestPaths } from './workspace-isolated-tests.js';
import { testEvidence } from './workspace-evidence.js';
import { lintWorkspaceSources, validateWorkspaceSources } from './workspace-validation.js';
import { createHash } from 'node:crypto';
import { open, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Store } from './storage.js';
import { Value } from 'typebox/value';
import { taskCompletionReportSchema, type TaskCompletionReport } from './agent-assignments.js';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import { containsLikelySecretContent, isIgnoredWorkspaceDirectory, isPrivateWorkspacePath, isSearchableWorkspaceFile } from './workspace-policy.js';
import { redactJsonSecrets, redactSecrets } from './secret-redaction.js';
import type { LocalDiagnostics } from './local-diagnostics.js';
import { isSecurityReviewPath, reviewSource } from './secure-code-review.js';
import { assertProjectCapability } from './project-permissions.js';
import { captureWorkspaceInstructions, discoverWorkspaceInstructions, workspaceInstructionFingerprint } from './workspace-instructions.js';
import { searchWorkspaceSymbols, validWorkspaceSymbolSearch } from './workspace-symbol-index.js';
import { searchWorkspaceReferences, validWorkspaceReferenceSearch } from './workspace-reference-index.js';
import { previewWorkspaceRename, validWorkspaceRenamePreview } from './workspace-rename-preview.js';

export type Grant = { projectId: string; scopes: string[]; expiresAt: string };
export type ToolDefinition<Input, Output> = {
  id: string;
  scope: string;
  sideEffect: boolean;
  /** Defer the durable dispatch claim until the tool is ready to send its external effect. */
  deferredDispatch?: boolean;
  /** Set false when a successful read may contain user or page data that must not enter the effect journal. */
  persistResult?: boolean;
  validate: (value: unknown) => value is Input;
  run: (input: Input, signal: AbortSignal, markDispatched: () => void) => Promise<Output>;
  authorize?: (input: Input, taskId: string, signal: AbortSignal) => Promise<boolean>;
  /** Recheck revocable authorization immediately before a side effect is dispatched. */
  authorizeDispatch?: (input: Input, taskId: string) => boolean;
};
type RuntimeTool = {
  id: string; scope: string; sideEffect: boolean; deferredDispatch: boolean; persistResult: boolean;
  validate: (value: unknown) => boolean;
  run: (value: unknown, signal: AbortSignal, markDispatched: () => void) => Promise<unknown>;
  authorize?: (value: unknown, taskId: string, signal: AbortSignal) => Promise<boolean>;
  authorizeDispatch?: (value: unknown, taskId: string) => boolean;
};

export class ToolRegistry {
  private readonly tools = new Map<string, RuntimeTool>();
  constructor(private readonly store: Store, private readonly diagnostics?: LocalDiagnostics) {}

  register<Input, Output>(tool: ToolDefinition<Input, Output>): void {
    if (this.tools.has(tool.id)) throw new Error('DUPLICATE_TOOL');
    if (tool.deferredDispatch && !tool.sideEffect) throw new Error('DEFERRED_DISPATCH_REQUIRES_SIDE_EFFECT_TOOL');
    if (tool.authorizeDispatch && !tool.sideEffect) throw new Error('DISPATCH_AUTHORIZATION_REQUIRES_SIDE_EFFECT_TOOL');
    this.tools.set(tool.id, {
      id: tool.id, scope: tool.scope, sideEffect: tool.sideEffect, deferredDispatch: tool.deferredDispatch === true,
      persistResult: tool.persistResult !== false,
      validate: tool.validate,
      run: (value, signal, markDispatched) => tool.run(value as Input, signal, markDispatched),
      authorize: tool.authorize ? (value, taskId, signal) => tool.authorize!(value as Input, taskId, signal) : undefined,
      authorizeDispatch: tool.authorizeDispatch ? (value, taskId) => tool.authorizeDispatch!(value as Input, taskId) : undefined
    });
  }

  async invoke(projectId: string, taskId: string, toolId: string, input: unknown, idempotencyKey: string,
    grant: Grant | undefined, signal: AbortSignal): Promise<unknown> {
    const work = () => this.invokeInternal(projectId, taskId, toolId, input, idempotencyKey, grant, signal);
    return this.diagnostics ? this.diagnostics.span('tool.execute', work, signal) : work();
  }

  private async invokeInternal(projectId: string, taskId: string, toolId: string, input: unknown, idempotencyKey: string,
    grant: Grant | undefined, signal: AbortSignal): Promise<unknown> {
    const tool = this.tools.get(toolId);
    const task = this.store.getTask(projectId, taskId);
    if (!task) throw new Error('TASK_NOT_FOUND');
    if (task.state !== 'running') throw new Error('TASK_NOT_RUNNING');
    if (!tool) {
      this.store.recordToolDecision(projectId, taskId, toolId, 'denied', 'unknown-tool');
      throw new Error('UNKNOWN_TOOL');
    }
    const projectCapability = tool.scope === 'workspace.write' ? 'workspace.write' : tool.scope === 'workspace.test' ? 'terminal' : undefined;
    if (projectCapability) {
      try { assertProjectCapability(this.store.db, projectId, projectCapability); }
      catch (error) {
        this.store.recordToolDecision(projectId, taskId, toolId, 'denied', 'project-permission-denied');
        throw error;
      }
    }
    if (!tool.validate(input)) {
      this.store.recordToolDecision(projectId, taskId, toolId, 'denied', 'invalid-input');
      throw new Error('INVALID_TOOL_INPUT');
    }
    if (!grant || grant.projectId !== projectId || !grant.scopes.includes(tool.scope) ||
        !Number.isFinite(Date.parse(grant.expiresAt)) || Date.parse(grant.expiresAt) <= Date.now()) {
      this.store.recordToolDecision(projectId, taskId, toolId, 'denied', 'missing-or-expired-grant');
      throw new Error('TOOL_NOT_AUTHORIZED');
    }
    if (!idempotencyKey || idempotencyKey.length > 128) throw new Error('INVALID_IDEMPOTENCY_KEY');
    signal.throwIfAborted();
    if (tool.authorize && !(await tool.authorize(input, taskId, signal))) {
      this.store.recordToolDecision(projectId, taskId, toolId, 'denied', 'approval-required-or-denied');
      throw new Error('APPROVAL_REQUIRED');
    }
    // Authorization may await I/O. Recheck the live task and grant before even
    // returning a cached result or starting a read-only tool.
    const assertCurrentAuthorization = () => {
      signal.throwIfAborted();
      if (this.store.getTask(projectId, taskId)?.state !== 'running') throw new Error('TASK_NOT_RUNNING');
      if (grant.projectId !== projectId || !grant.scopes.includes(tool.scope) || !Number.isFinite(Date.parse(grant.expiresAt)) ||
          Date.parse(grant.expiresAt) <= Date.now()) throw new Error('TOOL_NOT_AUTHORIZED');
      if (projectCapability) assertProjectCapability(this.store.db, projectId, projectCapability);
    };
    assertCurrentAuthorization();
    const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const existing = this.store.getToolEffect(taskId, idempotencyKey);
    if (existing) {
      if (existing.toolId !== toolId || existing.inputHash !== hash) throw new Error('IDEMPOTENCY_CONFLICT');
      if (existing.state === 'succeeded') return JSON.parse(existing.result ?? 'null') as unknown;
      throw new Error(existing.state === 'uncertain' || existing.state === 'pending' ? 'UNCERTAIN_EFFECT' : 'PREVIOUS_TOOL_FAILURE');
    }
    this.store.recordToolDecision(projectId, taskId, toolId, 'allowed', 'scoped-grant');
    const effect = this.store.claimToolEffect(projectId, taskId, toolId, hash, idempotencyKey, tool.sideEffect);
    // Another process can finish the same idempotency key after the read above
    // but before this transactional claim. Reuse its durable result instead of
    // treating the already-delivered outbox row as a failed dispatch claim.
    if (effect.state === 'succeeded') return JSON.parse(effect.result ?? 'null') as unknown;
    if (effect.state !== 'pending') {
      throw new Error(effect.state === 'uncertain' ? 'UNCERTAIN_EFFECT' : 'PREVIOUS_TOOL_FAILURE');
    }
    const dispatchOwner = tool.sideEffect ? randomUUID() : undefined;
    let dispatchClaimed = false;
    const markDispatched = () => {
      assertCurrentAuthorization();
      if (tool.authorizeDispatch && !tool.authorizeDispatch(input, taskId)) throw new Error('APPROVAL_REQUIRED');
      if (!dispatchOwner || dispatchClaimed) return;
      if (!this.store.claimToolEffectOutboxDispatch(effect.id, dispatchOwner)) throw new Error('UNCERTAIN_EFFECT');
      dispatchClaimed = true;
    };
    try {
      if (dispatchOwner && !tool.deferredDispatch) markDispatched();
      const output = await tool.run(input, signal, markDispatched);
      signal.throwIfAborted();
      if (tool.sideEffect && !dispatchClaimed) {
        throw Object.assign(new Error('SIDE_EFFECT_NOT_DISPATCHED'), { sideEffectNotStarted: true as const });
      }
      const safeOutput = redactJsonSecrets(output);
      this.store.finishToolEffect(effect.id, 'succeeded', tool.persistResult ? JSON.stringify(safeOutput) : JSON.stringify({ redacted: true }), dispatchOwner);
      return safeOutput;
    } catch (error) {
      if (!tool.sideEffect) {
        this.store.finishToolEffect(effect.id, 'failed', JSON.stringify({ error: error instanceof Error ? redactSecrets(error.message).slice(0, 500) : 'unknown' }));
      } else if (dispatchOwner) {
        const sideEffectNotStarted = !dispatchClaimed ||
          Boolean(error && typeof error === 'object' && 'sideEffectNotStarted' in error && error.sideEffectNotStarted === true);
        if (sideEffectNotStarted) {
          try { this.store.failToolEffectBeforeDispatch(effect.id); }
          catch { /* A concurrent dispatch or storage failure remains quarantined by startup reconciliation. */ }
        } else {
          try { this.store.finishToolEffect(effect.id, 'uncertain', JSON.stringify({ outcome: 'unknown' }), dispatchOwner); }
          catch { /* startup reconciliation will quarantine the durable pending effect */ }
        }
      }
      if (error instanceof Error && redactSecrets(error.message) !== error.message) {
        throw new Error('TOOL_FAILURE_REDACTED');
      }
      throw error;
    }
  }
}

export function registerWorkspaceRenameTool(registry: ToolRegistry, identity: WorkspaceDirectoryIdentity,
  nativeWorkspace: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.previewRename', scope: 'workspace.read', sideEffect: false, persistResult: false,
    validate: validWorkspaceRenamePreview,
    run: (input, signal) => previewWorkspaceRename(identity, nativeWorkspace.capability, nativeWorkspace.addon, input, signal)
  });
}

export function registerWorkspaceReferenceTool(registry: ToolRegistry, identity: WorkspaceDirectoryIdentity,
  nativeWorkspace: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.findReferences', scope: 'workspace.read', sideEffect: false, persistResult: false,
    validate: validWorkspaceReferenceSearch,
    run: (input, signal) => searchWorkspaceReferences(identity, nativeWorkspace.capability, nativeWorkspace.addon, input, signal)
  });
}

/** Search declaration metadata from a fresh, native-captured local workspace. */
export function registerWorkspaceSymbolTool(registry: ToolRegistry, identity: WorkspaceDirectoryIdentity,
  nativeWorkspace: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.searchSymbols', scope: 'workspace.read', sideEffect: false, persistResult: false,
    validate: validWorkspaceSymbolSearch,
    run: (input, signal) => searchWorkspaceSymbols(identity, nativeWorkspace.capability, nativeWorkspace.addon, input, signal)
  });
}

/** Discover scoped AGENTS.md files through the task's retained native filesystem capability. */
export function registerWorkspaceInstructionsTool(registry: ToolRegistry, identity: WorkspaceDirectoryIdentity,
  nativeWorkspace: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.instructions', scope: 'workspace.read', sideEffect: false, persistResult: false,
    validate: (value: unknown): value is { path: string } => !!value && typeof value === 'object' &&
      !Array.isArray(value) && Object.keys(value).length === 1 && 'path' in value &&
      typeof value.path === 'string' && value.path.length > 0 && value.path.length <= 1000,
    run: async ({ path }, signal) => {
      await assertWorkspaceDirectoryIdentity(identity);
      const { capability, addon } = nativeWorkspace;
      const result = await discoverWorkspaceInstructions(path,
        directory => withNativeCancellation(addon, signal, cancellation => capability.listDirectory(directory, 512, cancellation)),
        (file, maxBytes) => withNativeCancellation(addon, signal, cancellation => capability.readFile(file, maxBytes, cancellation)), signal);
      await assertWorkspaceDirectoryIdentity(identity);
      return result;
    }
  });
}

async function withNativeCancellation<T>(addon: NativeWorkspaceAddon, signal: AbortSignal,
  operation: (cancellation: InstanceType<NativeWorkspaceAddon['CancellationToken']>) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const cancellation = new addon.CancellationToken();
  const cancel = () => cancellation.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancellation.cancel();
  try {
    const result = await operation(cancellation);
    signal.throwIfAborted();
    return result;
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function workspaceRelativePath(root: string, supplied: string | undefined): string {
  if (supplied?.includes(':')) throw new Error('INVALID_WORKSPACE_PATH');
  const target = resolve(root, supplied || '.');
  const within = relative(root, target);
  if (within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) throw new Error('PATH_OUTSIDE_WORKSPACE');
  return within === '.' ? '' : within;
}

function isSafeNativeEntryName(name: string): boolean {
  return name.length > 0 && name.length <= 255 && name !== '.' && name !== '..' &&
    !/[\\/:]/.test(name) && !name.includes('\0');
}

async function listNativeWorkspaceFiles(root: string, capability: NativeWorkspaceRoot, addon: NativeWorkspaceAddon,
  start: string, limit: number, signal: AbortSignal): Promise<{ files: string[]; truncated: boolean }> {
  const pending = [start];
  const files: string[] = [];
  let directoriesScanned = 0;
  let entriesScanned = 0;
  let truncated = false;
  while (pending.length && files.length < limit && directoriesScanned < 512 && entriesScanned < 10_000) {
    signal.throwIfAborted();
    const current = pending.pop()!;
    directoriesScanned++;
    const page = await withNativeCancellation(addon, signal, cancellation => capability.listDirectory(current, 512, cancellation));
    truncated ||= page.truncated;
    for (let index = 0; index < page.entries.length; index++) {
      signal.throwIfAborted();
      const entry = page.entries[index]!;
      entriesScanned++;
      if (entriesScanned > 10_000) { truncated = true; break; }
      if (!isSafeNativeEntryName(entry.name) || entry.kind === 'reparse' || isPrivateWorkspacePath(entry.name) ||
          !Number.isFinite(entry.size) || entry.size < 0) continue;
      const path = current ? `${current}${sep}${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        if (isIgnoredWorkspaceDirectory(entry.name)) continue;
        if (pending.length + directoriesScanned >= 512) truncated = true;
        else pending.push(path);
      } else if (entry.kind === 'file') {
        files.push(workspaceRelativePath(root, path));
        if (files.length >= limit) {
          truncated ||= index < page.entries.length - 1 || pending.length > 0;
          break;
        }
      }
    }
  }
  if (pending.length || directoriesScanned >= 512 || entriesScanned >= 10_000) truncated = true;
  return { files, truncated };
}

/** Execute the captured Node suite only after task-scoped local consent. The
 * container has no network or host mounts. Store bounded receipt metadata, never output. */
export function registerWorkspaceIsolatedTestTool(registry: ToolRegistry, projectId: string, taskId: string,
  store: Store, identity: WorkspaceDirectoryIdentity, nativeWorkspace: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.testSources', scope: 'workspace.test', sideEffect: true, deferredDispatch: true, persistResult: false,
    validate: (value: unknown): value is { paths?: string[] } =>
      !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => key === 'paths') &&
      (!('paths' in value) || validIsolatedTestPaths(value.paths)),
    run: async (input, signal, markDispatched) => {
      let result: Awaited<ReturnType<typeof runIsolatedWorkspaceTests>>;
      try { result = await runIsolatedWorkspaceTests(identity, nativeWorkspace.capability, nativeWorkspace.addon, signal, input.paths, markDispatched); }
      catch (error) {
        if (error instanceof IsolatedRunnerCleanupError) store.recordIsolatedCleanupUncertain(projectId, taskId, error.containerName);
        throw error;
      }
      assertProjectCapability(store.db, projectId, 'terminal');
      const receipt = testEvidence(taskId, result);
      store.recordWorkspaceEvidence(projectId, receipt);
      return { evidenceId: receipt.id, sourceFingerprint: receipt.sourceFingerprint, snapshotFingerprint: receipt.snapshotFingerprint,
        success: receipt.success, complete: receipt.complete, files: receipt.files, tests: result.tests,
        timedOut: result.timedOut, scope: result.scope, selectedPaths: result.selectedPaths,
        // Test output is untrusted and can contain source data. Return a bounded,
        // redacted diagnostic to the local agent without journaling its text.
        untrustedOutput: redactSecrets(result.output).slice(0, 4000), outputTruncated: result.output.length > 4000 };
    }
  });
}

export function registerWorkspaceLintTool(registry: ToolRegistry, identity: WorkspaceDirectoryIdentity,
  nativeWorkspace: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.lintSources', scope: 'workspace.read', sideEffect: false,
    validate: (value: unknown): value is Record<string, never> =>
      !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0,
    run: async (_input, signal) => lintWorkspaceSources(identity, nativeWorkspace.capability, nativeWorkspace.addon, signal)
  });
}

/** Read-only source validation is available only with the native task-bound workspace capability. */
export function registerWorkspaceValidationTool(registry: ToolRegistry, identity: WorkspaceDirectoryIdentity,
  nativeWorkspace: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.validateSources', scope: 'workspace.read', sideEffect: false,
    validate: (value: unknown): value is Record<string, never> =>
      !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0,
    run: async (_input, signal) => validateWorkspaceSources(identity, nativeWorkspace.capability, nativeWorkspace.addon, signal)
  });
}

/** Only register after explicit task-level security review authorization. Native capability enforces the root. */
export function registerSecurityReviewTool(registry: ToolRegistry, identity: WorkspaceDirectoryIdentity,
  nativeWorkspace: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.securityReview', scope: 'security.review', sideEffect: false, persistResult: false,
    validate: (value: unknown): value is { paths: string[] } => !!value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === 1 && 'paths' in value && Array.isArray(value.paths) && value.paths.length > 0 && value.paths.length <= 16 &&
      value.paths.every(isSecurityReviewPath) && new Set(value.paths).size === value.paths.length,
    run: async ({ paths }, signal) => {
      await assertWorkspaceDirectoryIdentity(identity);
      const findings: ReturnType<typeof reviewSource> = [];
      let filesReviewed = 0;
      let truncated = false;
      for (const path of paths) {
        signal.throwIfAborted();
        const bytes = await withNativeCancellation(nativeWorkspace.addon, signal,
          cancellation => nativeWorkspace.capability.readFile(path, 65_536, cancellation));
        if (bytes.byteLength > 65_536 || bytes.includes(0) || containsLikelySecretContent(bytes.toString('utf8'))) throw new Error('PRIVATE_OR_UNSUPPORTED_REVIEW_SOURCE');
        let source: string;
        try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { throw new Error('FILE_NOT_UTF8'); }
        const next = reviewSource(path, source);
        filesReviewed++;
        const remaining = 100 - findings.length;
        findings.push(...next.slice(0, remaining));
        if (findings.length >= 100) { truncated = true; break; }
      }
      await assertWorkspaceDirectoryIdentity(identity);
      return { filesReviewed, findings, truncated, mode: 'syntax-indicators',
        limitation: 'Indicators require human review. This bounded syntax check does not prove exploitability or cover all vulnerabilities.' };
    }
  });
}

export function registerWorkspaceBuildTool(registry: ToolRegistry, identity: WorkspaceDirectoryIdentity,
  nativeWorkspace: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.buildSources', scope: 'workspace.read', sideEffect: false,
    validate: (value: unknown): value is Record<string, never> =>
      !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0,
    run: async (_input, signal) => validateWorkspaceSources(identity, nativeWorkspace.capability, nativeWorkspace.addon, signal, true)
  });
}

export function registerWorkspaceReadTool(registry: ToolRegistry, workspaceRoot: string, identity?: WorkspaceDirectoryIdentity,
  nativeWorkspace?: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.readText', scope: 'workspace.read', sideEffect: false,
    validate: (value: unknown): value is { path: string } =>
      !!value && typeof value === 'object' && 'path' in value && typeof value.path === 'string' &&
      value.path.length > 0 && value.path.length <= 1000 && !isAbsolute(value.path) && !value.path.includes('\0') &&
      !value.path.includes(':') && !isPrivateWorkspacePath(value.path),
    run: async ({ path }, signal) => {
      signal.throwIfAborted();
      if (identity) await assertWorkspaceDirectoryIdentity(identity);
      const root = identity?.path ?? await realpath(workspaceRoot);
      const relativePath = workspaceRelativePath(root, path);
      if (isPrivateWorkspacePath(relativePath)) throw new Error('PRIVATE_WORKSPACE_PATH');
      if (nativeWorkspace) {
        const bytes = await withNativeCancellation(nativeWorkspace.addon, signal,
          cancellation => nativeWorkspace.capability.readFile(relativePath, 65_536, cancellation));
        if (bytes.byteLength > 65_536 || bytes.includes(0)) throw new Error('FILE_UNREADABLE_OR_TOO_LARGE');
        const text = decodeWorkspaceText(bytes);
        if (containsLikelySecretContent(text)) throw new Error('PRIVATE_CONTENT_BLOCKED');
        if (identity) await assertWorkspaceDirectoryIdentity(identity);
        return { path: relativePath, text, sha256: createHash('sha256').update(bytes).digest('hex') };
      }
      const target = await realpath(resolve(root, path));
      const within = relative(root, target);
      if (within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) throw new Error('PATH_OUTSIDE_WORKSPACE');
      if (isPrivateWorkspacePath(within)) throw new Error('PRIVATE_WORKSPACE_PATH');
      const metadata = await stat(target);
      if (!metadata.isFile() || metadata.size > 65_536) throw new Error('FILE_UNREADABLE_OR_TOO_LARGE');
      const handle = await open(target, 'r');
      try {
        const buffer = Buffer.alloc(65_537);
        let length = 0;
        while (length < buffer.length) {
          signal.throwIfAborted();
          const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
          if (!bytesRead) break;
          length += bytesRead;
        }
        signal.throwIfAborted();
        if (length > 65_536) throw new Error('FILE_UNREADABLE_OR_TOO_LARGE');
        const data = decodeWorkspaceText(buffer.subarray(0, length));
        if (containsLikelySecretContent(data)) throw new Error('PRIVATE_CONTENT_BLOCKED');
        if (identity) await assertWorkspaceDirectoryIdentity(identity);
        return { path: within, text: data, sha256: createHash('sha256').update(buffer.subarray(0, length)).digest('hex') };
      } finally { await handle.close(); }
    }
  });
}

function decodeWorkspaceText(bytes: Uint8Array): string {
  if (bytes.includes(0)) throw new Error('BINARY_FILE');
  // Preserve a UTF-8 BOM so the returned text hashes to the original file bytes.
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error('FILE_NOT_UTF8'); }
}

export function registerWorkspaceListTool(registry: ToolRegistry, workspaceRoot: string, identity?: WorkspaceDirectoryIdentity,
  nativeWorkspace?: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.listFiles', scope: 'workspace.read', sideEffect: false,
    validate: (value: unknown): value is { path?: string; limit?: number } =>
      !!value && typeof value === 'object' &&
      (!('path' in value) || typeof value.path === 'string' && value.path.length <= 1000 && !isAbsolute(value.path) &&
        !value.path.includes('\0') && !value.path.includes(':')) &&
      (!('limit' in value) || Number.isInteger(value.limit) && Number(value.limit) >= 1 && Number(value.limit) <= 200),
    run: async ({ path = '.', limit = 100 }, signal) => {
      signal.throwIfAborted();
      if (identity) await assertWorkspaceDirectoryIdentity(identity);
      const root = identity?.path ?? await realpath(workspaceRoot);
      const relativeStart = workspaceRelativePath(root, path);
      if (isPrivateWorkspacePath(relativeStart)) throw new Error('PRIVATE_WORKSPACE_PATH');
      if (nativeWorkspace) {
        const result = await listNativeWorkspaceFiles(root, nativeWorkspace.capability, nativeWorkspace.addon, relativeStart, limit, signal);
        if (identity) await assertWorkspaceDirectoryIdentity(identity);
        return result;
      }
      const start = await realpath(resolve(root, path));
      const canonicalStartRelative = relative(root, start);
      if (canonicalStartRelative === '..' || canonicalStartRelative.startsWith(`..${sep}`) || isAbsolute(canonicalStartRelative)) throw new Error('PATH_OUTSIDE_WORKSPACE');
      const files: string[] = [];
      const visit = async (directory: string): Promise<void> => {
        signal.throwIfAborted();
        const entries = await readdir(directory, { withFileTypes: true });
        for (const entry of entries) {
          signal.throwIfAborted();
          if (isIgnoredWorkspaceDirectory(entry.name) || isPrivateWorkspacePath(entry.name)) continue;
          const candidate = resolve(directory, entry.name);
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) { await visit(candidate); if (files.length >= limit) return; }
          else if (entry.isFile() && !isPrivateWorkspacePath(relative(root, candidate))) files.push(relative(root, candidate));
          if (files.length >= limit) return;
        }
      };
      const metadata = await stat(start);
      if (!metadata.isDirectory()) throw new Error('NOT_A_DIRECTORY');
      await visit(start);
      if (identity) await assertWorkspaceDirectoryIdentity(identity);
      return { files };
    }
  });
}

export function registerWorkspaceSearchTool(registry: ToolRegistry, workspaceRoot: string, identity?: WorkspaceDirectoryIdentity,
  nativeWorkspace?: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon }): void {
  registry.register({
    id: 'workspace.searchText', scope: 'workspace.read', sideEffect: false,
    validate: (value: unknown): value is { query: string; limit?: number } =>
      !!value && typeof value === 'object' && 'query' in value && typeof value.query === 'string' &&
      value.query.trim().length > 0 && value.query.length <= 200 &&
      (!('limit' in value) || Number.isInteger(value.limit) && Number(value.limit) >= 1 && Number(value.limit) <= 100),
    run: async ({ query, limit = 30 }, signal) => {
      signal.throwIfAborted();
      if (identity) await assertWorkspaceDirectoryIdentity(identity);
      const root = identity?.path ?? await realpath(workspaceRoot);
      if (nativeWorkspace) {
        const result = await withNativeCancellation(nativeWorkspace.addon, signal,
          cancellation => nativeWorkspace.capability.searchText(query, 128, 8_388_608, limit, cancellation));
        if (identity) await assertWorkspaceDirectoryIdentity(identity);
        const matches: Array<{ path: string; line: number; text: string }> = [];
        for (const match of result.matches) {
          if (!match || typeof match.path !== 'string' || !Number.isInteger(match.line) || match.line < 1 ||
              typeof match.excerpt !== 'string' || match.excerpt.length > 500 || containsLikelySecretContent(match.excerpt)) continue;
          let matchPath: string;
          try { matchPath = workspaceRelativePath(root, match.path); }
          catch { continue; }
          if (!matchPath || isPrivateWorkspacePath(matchPath) || !isSearchableWorkspaceFile(matchPath)) continue;
          matches.push({ path: matchPath, line: match.line, text: match.excerpt });
          if (matches.length >= limit) break;
        }
        return { matches, filesScanned: result.filesScanned, bytesScanned: result.bytesScanned, truncated: result.truncated };
      }
      const files: string[] = [];
      const matches: Array<{ path: string; line: number; text: string }> = [];
      const visit = async (directory: string): Promise<void> => {
        signal.throwIfAborted();
        const entries = await readdir(directory, { withFileTypes: true });
        for (const entry of entries) {
          if (isIgnoredWorkspaceDirectory(entry.name) || isPrivateWorkspacePath(entry.name)) continue;
          const candidate = resolve(directory, entry.name);
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) await visit(candidate);
          else if (entry.isFile() && isSearchableWorkspaceFile(entry.name) && !isPrivateWorkspacePath(relative(root, candidate))) files.push(candidate);
          if (files.length > 2000 || matches.length >= limit) return;
        }
      };
      await visit(root);
      const needle = query.toLocaleLowerCase();
      for (const file of files) {
        signal.throwIfAborted();
        const metadata = await stat(file);
        if (metadata.size > 256_000) continue;
        const handle = await open(file, 'r');
        let text: string;
        try { text = await handle.readFile({ encoding: 'utf8', signal }); } finally { await handle.close(); }
        if (text.includes('\0')) continue;
        if (containsLikelySecretContent(text)) continue;
        text.split(/\r?\n/).some((line, index) => {
          if (line.toLocaleLowerCase().includes(needle)) matches.push({ path: relative(root, file), line: index + 1, text: line.slice(0, 500) });
          return matches.length >= limit;
        });
        if (matches.length >= limit) break;
      }
      if (identity) await assertWorkspaceDirectoryIdentity(identity);
      return { matches };
    }
  });
}

export function registerWorkspacePatchTool(registry: ToolRegistry, workspaceRoot: string,
  approval?: (input: { path: string; originalSha256: string; updatedSha256: string; approvalId: string; instructionFingerprint?: string }, taskId: string) => Promise<boolean>,
  identity?: WorkspaceDirectoryIdentity,
  nativeWorkspace?: { capability: NativeWorkspaceRoot; addon: NativeWorkspaceAddon },
  approvalAtDispatch?: (taskId: string, approvalId: string, details: { path: string; originalSha256: string; updatedSha256: string; instructionFingerprint?: string }) => boolean): void {
  const reviewed = new WeakMap<object, { path: string; originalSha256: string; updatedSha256: string; approvalId: string;
    inputPath: string; expectedSha256: string; content: string; instructionFingerprint?: string }>();
  registry.register({
    id: 'workspace.applyPatch', scope: 'workspace.write', sideEffect: true, deferredDispatch: true,
    validate: (value: unknown): value is { path: string; expectedSha256: string; content: string; approvalId: string } =>
      !!value && typeof value === 'object' && 'path' in value && typeof value.path === 'string' &&
      value.path.length > 0 && value.path.length <= 1000 && !isAbsolute(value.path) && !value.path.includes('\0') &&
      !isPrivateWorkspacePath(value.path) &&
      'expectedSha256' in value && typeof value.expectedSha256 === 'string' && /^[a-f0-9]{64}$/i.test(value.expectedSha256) &&
      'content' in value && typeof value.content === 'string' && Buffer.byteLength(value.content, 'utf8') <= 65_536 && !value.content.includes('\0') && !containsLikelySecretContent(value.content) &&
      'approvalId' in value && typeof value.approvalId === 'string' && value.approvalId.length <= 100,
    authorize: async (input, taskId, signal) => {
      const { path, expectedSha256, content, approvalId } = input;
      if (!approval) return false;
      if (identity) await assertWorkspaceDirectoryIdentity(identity);
      const root = identity?.path ?? await realpath(workspaceRoot);
      const relativeTarget = workspaceRelativePath(root, path);
      if (!relativeTarget || isPrivateWorkspacePath(relativeTarget) || path.split(/[\\/]/).some(part => part === '.' || part === '..')) throw new Error('INVALID_WORKSPACE_PATH');
      let original: Buffer;
      if (nativeWorkspace) {
        original = await withNativeCancellation(nativeWorkspace.addon, signal,
          cancellation => nativeWorkspace.capability.readFile(relativeTarget, 65_536, cancellation));
      } else {
        const target = await realpath(resolve(root, relativeTarget));
        const canonicalRelative = relative(root, target);
        if (canonicalRelative === '..' || canonicalRelative.startsWith(`..${sep}`) || isAbsolute(canonicalRelative)) throw new Error('PATH_OUTSIDE_WORKSPACE');
        if (!(await stat(target)).isFile()) throw new Error('PATCH_TARGET_NOT_FILE');
        original = await readFile(target);
      }
      if (identity) await assertWorkspaceDirectoryIdentity(identity);
      if (original.byteLength > 65_536 || original.includes(0)) throw new Error('PATCH_TARGET_UNSUPPORTED');
      let originalText: string;
      try { originalText = new TextDecoder('utf-8', { fatal: true }).decode(original); }
      catch { throw new Error('PATCH_TARGET_UNSUPPORTED'); }
      if (containsLikelySecretContent(originalText)) throw new Error('PRIVATE_CONTENT_BLOCKED');
      const originalSha256 = createHash('sha256').update(original).digest('hex');
      if (originalSha256.toLowerCase() !== expectedSha256.toLowerCase()) throw new Error('PATCH_PRECONDITION_FAILED');
      if (identity && !nativeWorkspace) throw new Error('NATIVE_WORKSPACE_FS_UNAVAILABLE');
      const instructionFingerprint = identity && nativeWorkspace ? workspaceInstructionFingerprint(await captureWorkspaceInstructions(
        identity, nativeWorkspace.capability, nativeWorkspace.addon, relativeTarget.split(sep).join('/'), signal)) : undefined;
      const review = { path: relativeTarget, originalSha256, updatedSha256: createHash('sha256').update(content).digest('hex'), approvalId,
        ...(instructionFingerprint === undefined ? {} : { instructionFingerprint }) };
      const allowed = await approval(review, taskId);
      if (allowed) reviewed.set(input, { ...review, inputPath: path, expectedSha256, content });
      return allowed;
    },
    authorizeDispatch: approvalAtDispatch ? (input, taskId) => {
      const review = reviewed.get(input);
      return Boolean(review && approvalAtDispatch(taskId, review.approvalId, review));
    } : undefined,
    run: async (input, signal, markDispatched) => {
      const { path, expectedSha256, content } = input;
      const review = reviewed.get(input);
      if (!review || review.inputPath !== path || review.expectedSha256 !== expectedSha256 || review.content !== content ||
          review.approvalId !== input.approvalId) throw new Error('APPROVAL_REQUIRED');
      signal.throwIfAborted();
      if (identity) await assertWorkspaceDirectoryIdentity(identity);
      const root = identity?.path ?? await realpath(workspaceRoot);
      const relativeTarget = workspaceRelativePath(root, path);
      if (!relativeTarget || isPrivateWorkspacePath(relativeTarget) || path.split(/[\\/]/).some(part => part === '.' || part === '..')) throw new Error('INVALID_WORKSPACE_PATH');
      if (identity && nativeWorkspace) {
        const instructions = await captureWorkspaceInstructions(identity, nativeWorkspace.capability, nativeWorkspace.addon,
          relativeTarget.split(sep).join('/'), signal);
        if (workspaceInstructionFingerprint(instructions) !== review.instructionFingerprint) throw new Error('WORKSPACE_INSTRUCTION_CHANGED');
      }
      if (nativeWorkspace) {
        const replacement = Buffer.from(content, 'utf8');
        const requestedUpdatedSha256 = createHash('sha256').update(replacement).digest('hex');
        const result = await withNativeCancellation(nativeWorkspace.addon, signal, cancellation => {
          markDispatched();
          return nativeWorkspace.capability.replaceFile(relativeTarget, expectedSha256, replacement, cancellation);
        });
        if (result.originalSha256.toLowerCase() !== expectedSha256.toLowerCase() ||
            result.updatedSha256.toLowerCase() !== requestedUpdatedSha256.toLowerCase() ||
            !result.rollbackId || !/^[a-f0-9]{64}$/i.test(result.rollbackId)) throw new Error('WORKSPACE_PATCH_RESULT_INVALID');
        if (identity) await assertWorkspaceDirectoryIdentity(identity);
        return { path: relativeTarget, originalSha256: result.originalSha256, updatedSha256: result.updatedSha256, rollbackAvailable: true, rollbackId: result.rollbackId };
      }
      const target = resolve(root, path);
      const parent = await realpath(resolve(target, '..'));
      const relativeParent = relative(root, parent);
      if (relativeParent === '..' || relativeParent.startsWith(`..${sep}`) || isAbsolute(relativeParent)) throw new Error('PATH_OUTSIDE_WORKSPACE');
      const existing = await realpath(target);
      const canonicalTargetPath = relative(root, existing);
      if (canonicalTargetPath === '..' || canonicalTargetPath.startsWith(`..${sep}`) || isAbsolute(canonicalTargetPath)) throw new Error('PATH_OUTSIDE_WORKSPACE');
      if (!(await stat(existing)).isFile()) throw new Error('PATCH_TARGET_NOT_FILE');
      const original = await readFile(existing);
      if (original.byteLength > 65_536 || original.includes(0)) throw new Error('PATCH_TARGET_UNSUPPORTED');
      const originalSha256 = createHash('sha256').update(original).digest('hex');
      if (originalSha256.toLowerCase() !== expectedSha256.toLowerCase()) throw new Error('PATCH_PRECONDITION_FAILED');
      signal.throwIfAborted();
      const next = Buffer.from(content, 'utf8');
      const updatedSha256 = createHash('sha256').update(next).digest('hex');
      signal.throwIfAborted();
      const temp = resolve(parent, `.echa-${process.pid}-${Date.now()}.tmp`);
      const backup = resolve(parent, `.echa-${process.pid}-${Date.now()}.bak`);
      markDispatched();
      await writeFile(temp, next, { flag: 'wx' });
      let movedOriginal = false;
      try {
        signal.throwIfAborted();
        markDispatched();
        await rename(existing, backup);
        movedOriginal = true;
        try { await rename(temp, existing); }
        catch (error) { await rename(backup, existing); throw error; }
        const persistedSha256 = createHash('sha256').update(await readFile(existing)).digest('hex');
      if (identity) await assertWorkspaceDirectoryIdentity(identity);
        return { path: canonicalTargetPath, originalSha256, updatedSha256: persistedSha256, rollbackAvailable: true, rollbackId: backup };
      } catch (error) {
        if (movedOriginal) await rename(backup, existing).catch(() => {});
        await unlink(temp).catch(() => {});
        throw error;
      }
    }
  });
}

export function registerTaskCompletionTool(registry: ToolRegistry, store: Store): void {
  registry.register({
    id: 'task.recordCompletion', scope: 'task.complete', sideEffect: false,
    validate: (value: unknown): value is TaskCompletionReport => Value.Check(taskCompletionReportSchema, value),
    run: async ({ evidence, claims = [] }, signal) => {
      signal.throwIfAborted();
      return { recorded: true, evidence, claims };
    }
  });
}
