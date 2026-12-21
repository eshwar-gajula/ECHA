import { createHash } from 'node:crypto';
import type { Harness } from './harness.js';
import type { Store } from './storage.js';
import { ProjectSkillRegistry, validateAuthoredSkill } from './skills.js';
import { assertWorkspaceDirectoryIdentity, type WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { assertProjectCapability } from './project-permissions.js';

const MAX_BYTES = 65_536;
const validName = (name: string) => /^[a-z0-9][a-z0-9-]{0,63}$/u.test(name);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Opaque binding fingerprint for a reviewed canonical workspace identity. */
export function workspaceSkillFingerprint(identity: WorkspaceDirectoryIdentity): string {
  return createHash('sha256').update(JSON.stringify(['echa-skill-workspace-v1', identity.path, identity.device, identity.inode]), 'utf8').digest('hex');
}

/** Project-bound skill authoring through the native handle-relative capability. */
export class ProjectSkillAuthoring {
  constructor(private readonly store: Store, private readonly harness: Harness) {}

  private async boundIdentity(projectId: string, signal: AbortSignal): Promise<WorkspaceDirectoryIdentity> {
    signal.throwIfAborted();
    const index = this.store.getKnowledgeIndex(projectId);
    if (!index) throw new Error('PROJECT_NOT_FOUND');
    if (!index.rootPath) throw new Error('SKILL_WORKSPACE_NOT_BOUND');
    const identity = await this.harness.authorizeSkillWorkspace(index.rootPath);
    if (!identity) throw new Error('SKILL_WORKSPACE_NOT_BOUND');
    await assertWorkspaceDirectoryIdentity(identity);
    signal.throwIfAborted();
    return identity;
  }

  /** Return the authorized workspace for explicit review and its opaque binding fingerprint. */
  async workspaceFingerprint(projectId: string, signal: AbortSignal): Promise<{ workspaceRoot: string; fingerprint: string }> {
    const identity = await this.boundIdentity(projectId, signal);
    await this.assertBinding(projectId, identity);
    signal.throwIfAborted();
    return { workspaceRoot: identity.path, fingerprint: workspaceSkillFingerprint(identity) };
  }

  private async open(projectId: string, name: string, signal: AbortSignal, creating = false) {
    signal.throwIfAborted();
    if (!validName(name)) throw new Error('INVALID_SKILL_NAME');
    // Harness checks the configured workspace boundary before issuing a native capability.
    const identity = await this.boundIdentity(projectId, signal);
    if (!creating) {
      const registry = new ProjectSkillRegistry(identity.path);
      if (!await registry.isEditableNamedSkill(name, signal)) throw new Error('INVALID_SKILL_SOURCE');
    }
    await assertWorkspaceDirectoryIdentity(identity);
    const { capability, addon } = await this.harness.openNativeWorkspaceAccess(identity);
    const cancellation = new addon.CancellationToken();
    const cancel = () => cancellation.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    return { identity, capability, cancellation, close: () => { signal.removeEventListener('abort', cancel); capability.close?.(); } };
  }

  private async assertBinding(projectId: string, identity: WorkspaceDirectoryIdentity) {
    await assertWorkspaceDirectoryIdentity(identity);
    const currentBinding = this.store.getKnowledgeIndex(projectId)?.rootPath;
    const current = currentBinding ? await this.harness.authorizeSkillWorkspace(currentBinding) : undefined;
    if (!current || current.path !== identity.path || current.device !== identity.device || current.inode !== identity.inode) {
      throw new Error('WORKSPACE_ROOT_CHANGED');
    }
  }

  /** Create .echa/skills/<name>/SKILL.md without overwriting an existing entry. */
  async create(projectId: string, name: string, content: string, expectedWorkspaceFingerprint: string, signal: AbortSignal) {
    signal.throwIfAborted();
    assertProjectCapability(this.store.db, projectId, 'workspace.write');
    if (typeof expectedWorkspaceFingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(expectedWorkspaceFingerprint)) {
      throw new Error('INVALID_SKILL_WORKSPACE_FINGERPRINT');
    }
    if (!validateAuthoredSkill(name, content) || containsLikelySecretContent(content)) throw new Error('INVALID_SKILL_CONTENT');
    const bytes = Buffer.from(content, 'utf8');
    if (bytes.length > MAX_BYTES) throw new Error('INVALID_SKILL_CONTENT');
    const access = await this.open(projectId, name, signal, true);
    try {
      if (!access.capability.createSkillFile) throw new Error('SKILL_AUTHORING_UNAVAILABLE');
      if (workspaceSkillFingerprint(access.identity) !== expectedWorkspaceFingerprint) throw new Error('SKILL_WORKSPACE_CONFLICT');
      await this.assertBinding(projectId, access.identity);
      signal.throwIfAborted();
      assertProjectCapability(this.store.db, projectId, 'workspace.write');
      const createdHash = await access.capability.createSkillFile(name, bytes, access.cancellation);
      if (createdHash !== digest(bytes)) throw new Error('SKILL_WRITE_UNCERTAIN');
      try {
        await this.assertBinding(projectId, access.identity);
        if (workspaceSkillFingerprint(access.identity) !== expectedWorkspaceFingerprint) throw new Error('SKILL_WORKSPACE_CONFLICT');
      }
      catch { throw new Error('SKILL_WRITE_UNCERTAIN'); }
      return { name, sha256: createdHash };
    } finally { access.close(); }
  }

  async read(projectId: string, name: string, signal: AbortSignal) {
    const access = await this.open(projectId, name, signal);
    try {
      const bytes = await access.capability.readFile(`.echa/skills/${name}/SKILL.md`, MAX_BYTES, access.cancellation);
      signal.throwIfAborted();
      await assertWorkspaceDirectoryIdentity(access.identity);
      const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (!validateAuthoredSkill(name, content) || containsLikelySecretContent(content)) throw new Error('INVALID_SKILL_CONTENT');
      await this.assertBinding(projectId, access.identity);
      return { name, content, sha256: digest(bytes), workspaceRoot: access.identity.path,
        workspaceFingerprint: workspaceSkillFingerprint(access.identity) };
    } finally { access.close(); }
  }

  async save(projectId: string, name: string, expectedSha256: string, content: string, expectedWorkspaceFingerprint: string, signal: AbortSignal) {
    assertProjectCapability(this.store.db, projectId, 'workspace.write');
    if (typeof expectedWorkspaceFingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(expectedWorkspaceFingerprint)) {
      throw new Error('INVALID_SKILL_WORKSPACE_FINGERPRINT');
    }
    if (!/^[a-f0-9]{64}$/u.test(expectedSha256) || !validateAuthoredSkill(name, content) || containsLikelySecretContent(content)) {
      throw new Error('INVALID_SKILL_CONTENT');
    }
    const bytes = Buffer.from(content, 'utf8');
    if (bytes.length > MAX_BYTES) throw new Error('INVALID_SKILL_CONTENT');
    const access = await this.open(projectId, name, signal);
    try {
      if (workspaceSkillFingerprint(access.identity) !== expectedWorkspaceFingerprint) throw new Error('SKILL_WORKSPACE_CONFLICT');
      const current = await access.capability.readFile(`.echa/skills/${name}/SKILL.md`, MAX_BYTES, access.cancellation);
      if (digest(current) !== expectedSha256) throw new Error('SKILL_REVISION_CONFLICT');
      const oldText = new TextDecoder('utf-8', { fatal: true }).decode(current);
      if (!validateAuthoredSkill(name, oldText) || containsLikelySecretContent(oldText)) throw new Error('INVALID_SKILL_CONTENT');
      await this.assertBinding(projectId, access.identity);
      signal.throwIfAborted();
      assertProjectCapability(this.store.db, projectId, 'workspace.write');
      const result = await access.capability.replaceFile(`.echa/skills/${name}/SKILL.md`, expectedSha256, bytes, access.cancellation);
      if (result.originalSha256 !== expectedSha256 || result.updatedSha256 !== digest(bytes)) throw new Error('SKILL_WRITE_UNCERTAIN');
      try { await this.assertBinding(projectId, access.identity); }
      catch { throw new Error('SKILL_WRITE_UNCERTAIN'); }
      return { name, sha256: result.updatedSha256 };
    } finally { access.close(); }
  }
}
