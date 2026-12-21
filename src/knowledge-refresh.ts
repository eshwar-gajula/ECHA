import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { scanWorkspaceDocuments } from './knowledge-index.js';
import type { Store } from './storage.js';

type Identity = { path: string; device: string; inode: string };
type Approval = Identity & { projectId: string; approvalId: string; approvedAt: string; generation: string };
type Watch = { approvalId: string; failures: number; nextAttempt: number; lastSuccessfulScan: number | null; state: 'ready' | 'retrying'; };
type Options = { allowedRoot: () => Promise<string>; intervalMs?: number; now?: () => number };
function within(root: string, path: string) {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel));
}
export async function captureKnowledgeRootIdentity(path: string): Promise<Identity> {
  const canonical = await realpath(resolve(path));
  if (relative(resolve(path), canonical) !== '') throw new Error('KNOWLEDGE_ROOT_CHANGED');
  const info = await stat(canonical, { bigint: true });
  if (!info.isDirectory()) throw new Error('KNOWLEDGE_ROOT_CHANGED');
  return { path: canonical, device: info.dev.toString(), inode: info.ino.toString() };
}
function same(a: Identity, b: Identity) { return a.path === b.path && a.device === b.device && a.inode === b.inode; }

/** Opt-in local refresh. Approval is persisted only by the explicit owner API.
 * Scans never invoke models or network services. */
export class KnowledgeRefresh {
  private readonly watches = new Map<string, Watch>();
  private readonly scans = new Map<string, AbortController>();
  private readonly revisions = new Map<string, number>();
  private readonly stop = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private cursor = 0;
  private readonly interval: number;
  private readonly now: () => number;
  constructor(private readonly store: Store, private readonly options: Options) {
    this.interval = options.intervalMs ?? 60_000;
    if (!Number.isSafeInteger(this.interval) || this.interval < 1000 || this.interval > 3_600_000) throw new Error('INVALID_KNOWLEDGE_REFRESH_INTERVAL');
    this.now = options.now ?? Date.now;
  }
  private approvals(projectId?: string): Approval[] {
    return this.store.db.prepare(`SELECT a.project_id AS projectId,a.approval_id AS approvalId,a.root_path AS path,
      a.device,a.inode,a.approved_at AS approvedAt,r.generation_id AS generation
      FROM knowledge_refresh_approvals a JOIN knowledge_roots r ON r.project_id=a.project_id AND r.root_path=a.root_path
      ${projectId ? 'WHERE a.project_id=?' : ''} ORDER BY a.project_id`)
      .all(...(projectId ? [projectId] : [])) as Approval[];
  }
  status(projectId: string) {
    if (!this.store.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    const approval = this.approvals(projectId)[0], watch = this.watches.get(projectId);
    const current = approval && watch?.approvalId === approval.approvalId ? watch : undefined;
    return { enabled: !!approval, approvedAt: approval?.approvedAt ?? null, generation: this.store.getKnowledgeSyncGeneration(projectId) ?? null,
      state: !approval ? 'disabled' as const : current?.state === 'retrying' ? 'retrying' as const :
        current?.lastSuccessfulScan != null ? 'ready' as const : 'pending' as const,
      lastSuccessfulScan: current?.lastSuccessfulScan == null ? null : new Date(current.lastSuccessfulScan).toISOString(),
      nextAttempt: current?.nextAttempt ? new Date(current.nextAttempt).toISOString() : null };
  }
  /** A manual sync can select a replacement directory at the same path.
   * Revoke the prior approval when its filesystem identity no longer matches. */
  async reconcile(projectId: string) {
    const approval = this.approvals(projectId)[0];
    if (!approval) return;
    const current = await captureKnowledgeRootIdentity(approval.path).catch(() => null);
    if (!current || !same(approval, current)) {
      this.store.revokeKnowledgeRefreshApproval(projectId, 'root-revoked', approval.approvalId);
      this.scans.get(projectId)?.abort();
      this.watches.delete(projectId);
    }
  }
  async enable(projectId: string, expectedGeneration: string) {
    const index = this.store.getKnowledgeIndex(projectId);
    if (!index) throw new Error('PROJECT_NOT_FOUND');
    const revision = (this.revisions.get(projectId) ?? 0) + 1;
    this.revisions.set(projectId, revision);
    if (!index.rootPath || this.store.getKnowledgeSyncGeneration(projectId) !== expectedGeneration) throw new Error('KNOWLEDGE_SYNC_CONFLICT');
    const allowed = await realpath(resolve(await this.options.allowedRoot()));
    const root = await captureKnowledgeRootIdentity(index.rootPath);
    if (!within(allowed, root.path)) throw new Error('KNOWLEDGE_ROOT_OUTSIDE_ALLOWED');
    const allowedAfter = await realpath(resolve(await this.options.allowedRoot()));
    if (allowed !== allowedAfter || !same(root, await captureKnowledgeRootIdentity(index.rootPath))) throw new Error('KNOWLEDGE_ROOT_CHANGED');
    this.stop.signal.throwIfAborted();
    if (this.revisions.get(projectId) !== revision) throw new Error('KNOWLEDGE_SYNC_CONFLICT');
    this.store.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.store.getKnowledgeSyncGeneration(projectId) !== expectedGeneration || this.store.getKnowledgeIndex(projectId)?.rootPath !== root.path) {
        throw new Error('KNOWLEDGE_SYNC_CONFLICT');
      }
      const count = Number((this.store.db.prepare('SELECT count(*) AS n FROM knowledge_refresh_approvals WHERE project_id<>?').get(projectId) as { n: number }).n);
      if (count >= 32) throw new Error('KNOWLEDGE_REFRESH_LIMIT');
      this.store.db.prepare(`INSERT INTO knowledge_refresh_approvals(project_id,approval_id,root_path,device,inode,approved_at)
        VALUES(?,?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET approval_id=excluded.approval_id,root_path=excluded.root_path,
        device=excluded.device,inode=excluded.inode,approved_at=excluded.approved_at`)
        .run(projectId, randomUUID(), root.path, root.device, root.inode, new Date(this.now()).toISOString());
      this.store.recordKnowledgeRefreshActivity(projectId, 'enabled');
      this.store.db.exec('COMMIT');
    } catch (error) { this.store.db.exec('ROLLBACK'); throw error; }
    this.scans.get(projectId)?.abort();
    this.watches.delete(projectId);
    return this.status(projectId);
  }
  disable(projectId: string) {
    if (!this.store.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    this.revisions.set(projectId, (this.revisions.get(projectId) ?? 0) + 1);
    this.scans.get(projectId)?.abort();
    this.store.revokeKnowledgeRefreshApproval(projectId, 'disabled');
    this.watches.delete(projectId);
    return this.status(projectId);
  }
  start() { if (!this.stop.signal.aborted && !this.timer && !this.running) this.schedule(); }
  private schedule() {
    if (this.stop.signal.aborted) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.tick().catch(() => {}).finally(() => this.schedule()); }, this.interval);
    this.timer.unref();
  }
  dispose() { this.stop.abort(); clearTimeout(this.timer); this.timer = undefined; }
  async close() { this.dispose(); await this.running?.catch(() => {}); this.watches.clear(); }
  tick(): Promise<void> {
    if (this.stop.signal.aborted) return Promise.resolve();
    if (this.running) return this.running;
    this.running = this.run().finally(() => { this.running = undefined; });
    return this.running;
  }
  private async run() {
    const roots = this.approvals(), active = new Set(roots.map(root => root.projectId));
    for (const id of this.watches.keys()) if (!active.has(id)) this.watches.delete(id);
    if (!roots.length) return;
    const offset = this.cursor++ % roots.length;
    for (let i = 0; i < roots.length; i++) {
      this.stop.signal.throwIfAborted();
      const root = roots[(offset + i) % roots.length]!;
      let watch = this.watches.get(root.projectId);
      if (!watch || watch.approvalId !== root.approvalId) {
        watch = { approvalId: root.approvalId, failures: 0, nextAttempt: 0, lastSuccessfulScan: null, state: 'ready' };
        this.watches.set(root.projectId, watch);
      }
      if (watch.nextAttempt > this.now()) continue;
      const scan = new AbortController();
      this.scans.set(root.projectId, scan);
      const signal = AbortSignal.any([this.stop.signal, scan.signal]);
      try {
        const allowed = await realpath(resolve(await this.options.allowedRoot()));
        const current = await captureKnowledgeRootIdentity(root.path).catch(() => null);
        if (!current || !same(root, current)) {
          this.stop.signal.throwIfAborted();
          this.store.revokeKnowledgeRefreshApproval(root.projectId, 'root-revoked', root.approvalId);
          this.watches.delete(root.projectId);
          continue;
        }
        if (!within(allowed, current.path)) throw new Error('KNOWLEDGE_ROOT_OUTSIDE_ALLOWED');
        signal.throwIfAborted();
        const documents = await scanWorkspaceDocuments(current.path, { signal, allowedRoot: allowed });
        const allowedAfter = await realpath(resolve(await this.options.allowedRoot()));
        if (allowed !== allowedAfter || !same(current, await captureKnowledgeRootIdentity(root.path))) throw new Error('KNOWLEDGE_ROOT_CHANGED');
        signal.throwIfAborted();
        const rows = this.store.db.prepare('SELECT relative_path AS path,sha256,modified_at AS modifiedAt FROM knowledge_documents WHERE project_id=?')
          .all(root.projectId) as Array<{ path: string; sha256: string; modifiedAt: string }>;
        const indexed = new Map(rows.map(row => [row.path, row]));
        // A touch or restored file can change attribution metadata without
        // changing its bytes. Publish that metadata on the next approved scan.
        if (indexed.size !== documents.length || documents.some(doc => {
          const previous = indexed.get(doc.path);
          return !previous || previous.sha256 !== doc.sha256 || previous.modifiedAt !== doc.modifiedAt;
        })) {
          this.store.syncKnowledgeDocuments(root.projectId, current.path, documents, root.generation, root.approvalId);
        }
        const previousState = watch.state, firstScan = watch.lastSuccessfulScan === null;
        watch.failures = 0; watch.state = 'ready'; watch.lastSuccessfulScan = this.now(); watch.nextAttempt = this.now() + this.interval;
        if (previousState === 'retrying') this.store.recordKnowledgeRefreshActivity(root.projectId, 'recovered');
        else if (firstScan) this.store.recordKnowledgeRefreshActivity(root.projectId, 'ready');
      } catch {
        if (this.stop.signal.aborted) return;
        if (scan.signal.aborted) continue;
        if (watch.state !== 'retrying') this.store.recordKnowledgeRefreshActivity(root.projectId, 'retrying');
        watch.failures = Math.min(watch.failures + 1, 8); watch.state = 'retrying';
        watch.nextAttempt = this.now() + Math.min(3_600_000, this.interval * 2 ** watch.failures);
      } finally { if (this.scans.get(root.projectId) === scan) this.scans.delete(root.projectId); }
    }
  }
}
