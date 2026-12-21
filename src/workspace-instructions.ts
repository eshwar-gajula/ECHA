import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';
import type { NativeWorkspaceDirectoryPage } from './native-workspace.js';
import type { NativeWorkspaceAddon, NativeWorkspaceRoot } from './native-workspace.js';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { containsLikelySecretContent, isPrivateWorkspacePath } from './workspace-policy.js';

export type WorkspaceInstruction = { path: string; sha256: string; text: string };
export type WorkspaceInstructionContext = { target: string; instructions: WorkspaceInstruction[]; order: 'root-to-leaf' };

/** Bind the target and all applicable guidance, including an empty guidance set. */
export function workspaceInstructionFingerprint(context: WorkspaceInstructionContext): string {
  return createHash('sha256').update(JSON.stringify(['echa-workspace-guidance-v1', context.target,
    context.instructions.map(({ path, sha256 }) => [path, sha256])])).digest('hex');
}

export async function captureWorkspaceInstructions(identity: WorkspaceDirectoryIdentity, capability: NativeWorkspaceRoot,
  addon: NativeWorkspaceAddon, target: string, signal: AbortSignal): Promise<WorkspaceInstructionContext> {
  await assertWorkspaceDirectoryIdentity(identity);
  const operation = async <T>(run: (token: InstanceType<NativeWorkspaceAddon['CancellationToken']>) => Promise<T>) => {
    signal.throwIfAborted();
    const token = new addon.CancellationToken();
    const cancel = () => token.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try { if (signal.aborted) cancel(); const result = await run(token); signal.throwIfAborted(); return result; }
    finally { signal.removeEventListener('abort', cancel); }
  };
  const context = await discoverWorkspaceInstructions(target,
    directory => operation(token => capability.listDirectory(directory, 512, token)),
    (path, maxBytes) => operation(token => capability.readFile(path, maxBytes, token)), signal);
  await assertWorkspaceDirectoryIdentity(identity);
  return context;
}

/** Discover only instructions applicable to a workspace-relative file, using a retained filesystem capability. */
export async function discoverWorkspaceInstructions(target: string,
  list: (directory: string) => Promise<NativeWorkspaceDirectoryPage>,
  read: (path: string, maxBytes: number) => Promise<Buffer>, signal: AbortSignal): Promise<WorkspaceInstructionContext> {
  if (typeof target !== 'string' || !target || target.length > 1000 || isAbsolute(target) ||
      /[\\:\u0000-\u001f\u007f]/u.test(target) || isPrivateWorkspacePath(target)) throw new Error('INVALID_WORKSPACE_PATH');
  const parts = target.split('/');
  if (parts.length > 13 || parts.some(part => !part || part === '.' || part === '..')) throw new Error('INVALID_WORKSPACE_PATH');
  const instructions: WorkspaceInstruction[] = [];
  const directories: Array<{ path: string; guidance: string | null; child: string | null; childName?: string }> = [];
  let directory = '', total = 0;
  for (let depth = 0; depth < parts.length; depth++) {
    signal.throwIfAborted();
    const page = await list(directory);
    signal.throwIfAborted();
    // A truncated directory cannot prove that a more specific instruction is absent.
    if (page.truncated) throw new Error('WORKSPACE_INSTRUCTION_LIMIT');
    const named = (name: string) => page.entries.filter(entry => entry.name.toLowerCase() === name.toLowerCase());
    const matches = named('AGENTS.md');
    if (matches.length > 1 || (matches[0] && matches[0].kind !== 'file')) throw new Error('WORKSPACE_INSTRUCTION_DENIED');
    const childName = depth < parts.length - 1 ? parts[depth] : undefined;
    const children = childName ? named(childName) : [];
    // Remember absence as well as presence. New nested guidance or a newly
    // created ancestor must invalidate the earlier discovery.
    directories.push({ path: directory, guidance: matches[0]?.name ?? null,
      child: children[0]?.name ?? null, ...(childName ? { childName } : {}) });
    if (matches[0]) {
      if (matches[0].size > 8192 || total + matches[0].size > 32768) throw new Error('WORKSPACE_INSTRUCTION_LIMIT');
      const path = directory ? directory + '/' + matches[0].name : matches[0].name;
      const bytes = await read(path, 8192);
      signal.throwIfAborted();
      total += bytes.length;
      if (bytes.length > 8192 || total > 32768) throw new Error('WORKSPACE_INSTRUCTION_LIMIT');
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw new Error('WORKSPACE_INSTRUCTION_DENIED'); }
      if (text.includes('\0') || containsLikelySecretContent(text)) throw new Error('WORKSPACE_INSTRUCTION_DENIED');
      instructions.push({ path, sha256: createHash('sha256').update(bytes).digest('hex'), text });
    }
    if (depth === parts.length - 1) break;
    const next = children;
    if (next.length > 1 || (next[0] && next[0].kind !== 'directory')) throw new Error('WORKSPACE_INSTRUCTION_DENIED');
    if (!next.length) break; // A new file may be proposed under a directory that does not yet exist.
    directory = directory ? directory + '/' + next[0]!.name : next[0]!.name;
  }
  for (const previous of directories) {
    signal.throwIfAborted();
    const page = await list(previous.path);
    signal.throwIfAborted();
    if (page.truncated) throw new Error('WORKSPACE_INSTRUCTION_CHANGED');
    const named = (name: string) => page.entries.filter(entry => entry.name.toLowerCase() === name.toLowerCase());
    const guidance = named('AGENTS.md');
    const children = previous.childName ? named(previous.childName) : [];
    if (guidance.length !== (previous.guidance ? 1 : 0) || (guidance[0] && (guidance[0].name !== previous.guidance || guidance[0].kind !== 'file')) ||
        children.length !== (previous.child ? 1 : 0) || (children[0] && (children[0].name !== previous.child || children[0].kind !== 'directory'))) {
      throw new Error('WORKSPACE_INSTRUCTION_CHANGED');
    }
  }
  // Detect edits made while walking the ancestor directories. The native
  // capability independently rejects redirected paths and hard links.
  for (const instruction of instructions) {
    signal.throwIfAborted();
    const bytes = await read(instruction.path, 8192);
    signal.throwIfAborted();
    if (bytes.length > 8192 || createHash('sha256').update(bytes).digest('hex') !== instruction.sha256) {
      throw new Error('WORKSPACE_INSTRUCTION_CHANGED');
    }
  }
  return { target, instructions, order: 'root-to-leaf' };
}
