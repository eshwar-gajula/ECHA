import { createHash, randomUUID } from 'node:crypto';
import type { Store } from './storage.js';
import { RemoteResearchStore } from './remote-research-store.js';
import { buildResearchReport, researchSourceProvenance, type ReportEntry, type ResearchReport } from './research-report.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { Value } from 'typebox/value';
import { researchReportEntriesSchema, researchReportResponseSchema } from './research-api-contracts.js';

export type ResearchReportRecord = { id: string; projectId: string; title: string; revision: number; state: 'draft' | 'final';
  entries: ReportEntry[]; report: ResearchReport; createdAt: string; updatedAt: string; finalizedAt: string | null; receiptSha256: string | null };
type Row = { id: string; projectId: string; title: string; revision: number; state: 'draft' | 'final'; entriesJson: string;
  reportJson: string; createdAt: string; updatedAt: string; finalizedAt: string | null; receipt: string | null };
const select = `SELECT id,project_id AS projectId,title,revision,state,entries_json AS entriesJson,report_json AS reportJson,
  created_at AS createdAt,updated_at AS updatedAt,finalized_at AS finalizedAt,receipt_sha256 AS receipt FROM research_reports`;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const MAX_REPORTS_PER_PROJECT = 100;
function createFingerprint(title: string, entries: ReportEntry[]): string {
  return sha(JSON.stringify(['echa-research-create-v1', title, entries.map(({ claim, quote, citation, review }) =>
    [claim, quote, citation.sourceId, citation.sha256, citation.startLine, citation.endLine, review ? [review.key, review.decision] : null])]));
}
function receipt(row: Pick<Row, 'id' | 'projectId' | 'title' | 'revision' | 'entriesJson' | 'reportJson' | 'finalizedAt'>): string {
  return sha(JSON.stringify(['echa-research-receipt-v1', row.id, row.projectId, row.title, row.revision, row.entriesJson, row.reportJson, row.finalizedAt]));
}
function decode(row: Row): ResearchReportRecord {
  if (row.state === 'final' && receipt(row) !== row.receipt) throw new Error('RESEARCH_REPORT_CORRUPT');
  const { entriesJson, reportJson, receipt: receiptSha256, ...record } = row;
  return { ...record, receiptSha256, entries: JSON.parse(entriesJson) as ReportEntry[], report: JSON.parse(reportJson) as ResearchReport };
}

/** Draft writes use revision fencing. Final writes revalidate saved source bytes
 * under the same SQLite write lock as the immutable receipt. */
export class DurableResearchReports {
  private readonly sources: RemoteResearchStore;
  constructor(private readonly store: Store) { this.sources = new RemoteResearchStore(store); }

  private authorize(projectId: string): number {
    const policy = this.store.getProjectPrivacyPolicy(projectId);
    if (!policy) throw new Error('PROJECT_NOT_FOUND');
    if (policy.privacy !== 'cloud-assisted') throw new Error('RESEARCH_PRIVACY_DENIED');
    return policy.revision;
  }

  /** Metadata listing and deletion are local data-management operations.
   * They remain available after cloud consent is withdrawn. */
  private requireProject(projectId: string): void {
    if (!this.store.getProjectPrivacyPolicy(projectId)) throw new Error('PROJECT_NOT_FOUND');
  }
  private checkAuthorization(projectId: string, revision: number) {
    if (this.authorize(projectId) !== revision) throw new Error('RESEARCH_PRIVACY_DENIED');
  }
  private row(projectId: string, id: string): Row | undefined {
    return this.store.db.prepare(`${select} WHERE project_id=? AND id=?`).get(projectId, id) as Row | undefined;
  }
  private transaction<T>(action: () => T): T {
    const db = this.store.db; db.exec('BEGIN IMMEDIATE');
    try { const value = action(); db.exec('COMMIT'); return value; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  list(projectId: string) {
    this.requireProject(projectId);
    return (this.store.db.prepare(`SELECT id,project_id AS projectId,title,revision,state,created_at AS createdAt,
      updated_at AS updatedAt,finalized_at AS finalizedAt FROM research_reports WHERE project_id=? ORDER BY updated_at DESC,id LIMIT 100`)
      .all(projectId) as Array<Omit<ResearchReportRecord, 'entries' | 'report' | 'receiptSha256'>>);
  }
  get(projectId: string, id: string): ResearchReportRecord | undefined {
    this.authorize(projectId); const row = this.row(projectId, id); return row ? decode(row) : undefined;
  }
  /** Delete the entire record, including any final receipt. Final content is
   * never edited. The revision guard prevents deleting a newer version. */
  delete(projectId: string, id: string, expectedRevision: number): { deleted: true } {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || expectedRevision > 2147483647) throw new Error('INVALID_RESEARCH_REPORT');
    const result = this.transaction(() => {
      this.requireProject(projectId);
      const row = this.row(projectId, id);
      if (!row) throw new Error('RESEARCH_REPORT_NOT_FOUND');
      if (row.revision !== expectedRevision) throw new Error('RESEARCH_REPORT_CONFLICT');
      const result = this.store.db.prepare('DELETE FROM research_reports WHERE project_id=? AND id=? AND revision=?')
        .run(projectId, id, expectedRevision);
      if (Number(result.changes) !== 1) throw new Error('RESEARCH_REPORT_CONFLICT');
      return { deleted: true as const };
    });
    // The deletion is already committed. Release stale WAL pages when possible;
    // active readers and backups may still retain earlier copies.
    try { this.store.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); } catch { /* Best effort. */ }
    return result;
  }
  /** Used inside the project export read transaction. Local-only projects omit
   * remotely sourced reports until the user restores cloud-assisted access. */
  *exportRows(projectId: string): Generator<ResearchReportRecord> {
    this.authorize(projectId);
    for (const row of this.store.db.prepare(`${select} WHERE project_id=? ORDER BY created_at,id`).iterate(projectId)) {
      yield decode(row as Row);
    }
  }
  private async build(projectId: string, entries: ReportEntry[], mode: 'draft' | 'final', signal?: AbortSignal) {
    if (!Value.Check(researchReportEntriesSchema, entries)) throw new Error('INVALID_RESEARCH_REPORT');
    if (entries.some(entry => containsLikelySecretContent(entry.claim) || containsLikelySecretContent(entry.quote))) throw new Error('INVALID_RESEARCH_REPORT');
    const report = await buildResearchReport(projectId, entries, mode, async id => this.sources.readReportSource(projectId, id), signal);
    if (!Value.Check(researchReportResponseSchema, report)) throw new Error('RESEARCH_REPORT_CORRUPT');
    return report;
  }
  async create(projectId: string, title: string, entries: ReportEntry[], signal?: AbortSignal): Promise<ResearchReportRecord> {
    return (await this.createInternal(projectId, title, entries, signal)).record;
  }
  /** Exact retries return the current record even after edits or finalization.
   * Keys expire with the report when the user deletes it. */
  async createIdempotent(projectId: string, title: string, entries: ReportEntry[], key: string, signal?: AbortSignal) {
    if (typeof key !== 'string' || !key.trim() || key.length > 128 || /[\x00-\x1f\x7f]/u.test(key)) throw new Error('INVALID_IDEMPOTENCY_KEY');
    return this.createInternal(projectId, title, entries, signal, sha(`echa-research-key-v1:${key}`));
  }
  private async createInternal(projectId: string, title: string, entries: ReportEntry[], signal?: AbortSignal, keyHash?: string) {
    const policyRevision = this.authorize(projectId); this.validateTitle(title);
    if (!Value.Check(researchReportEntriesSchema, entries)) throw new Error('INVALID_RESEARCH_REPORT');
    // Capture the exact submitted content before any asynchronous audit work.
    entries = structuredClone(entries);
    const fingerprint = createFingerprint(title, entries);
    const previous = () => {
      if (!keyHash) return undefined;
      const match = this.store.db.prepare(`${select.replace(' FROM research_reports', ',create_fingerprint_sha256 AS fingerprint FROM research_reports')} WHERE project_id=? AND create_key_sha256=?`)
        .get(projectId, keyHash) as (Row & { fingerprint: string }) | undefined;
      if (!match) return undefined;
      if (match.fingerprint !== fingerprint) throw new Error('RESEARCH_REPORT_CONFLICT');
      const { fingerprint: _fingerprint, ...row } = match;
      return { record: decode(row), replayed: true };
    };
    signal?.throwIfAborted();
    const existing = previous();
    if (existing) return existing;
    const report = await this.build(projectId, entries, 'draft', signal);
    signal?.throwIfAborted();
    return this.transaction(() => {
      this.checkAuthorization(projectId, policyRevision);
      const replay = previous();
      if (replay) return replay;
      const count = Number((this.store.db.prepare('SELECT count(*) AS n FROM research_reports WHERE project_id=?').get(projectId) as { n: number }).n);
      if (count >= MAX_REPORTS_PER_PROJECT) throw new Error('RESEARCH_REPORT_LIMIT');
      const id = randomUUID(), now = new Date().toISOString();
      this.store.db.prepare(`INSERT INTO research_reports(id,project_id,title,revision,state,entries_json,report_json,created_at,updated_at,create_key_sha256,create_fingerprint_sha256)
        VALUES(?,?,?,1,'draft',?,?,?,?,?,?)`).run(id, projectId, title, JSON.stringify(entries), JSON.stringify(report), now, now, keyHash ?? null, keyHash ? fingerprint : null);
      return { record: decode(this.row(projectId, id)!), replayed: false };
    });
  }
  private validateTitle(title: string) {
    if (typeof title !== 'string' || !title.trim() || title.length > 200 || /[\x00-\x1f\x7f]/u.test(title) || containsLikelySecretContent(title)) throw new Error('INVALID_RESEARCH_REPORT');
  }
  private editable(projectId: string, id: string, expectedRevision: number): Row {
    this.authorize(projectId);
    const row = this.row(projectId, id);
    if (!row) throw new Error('RESEARCH_REPORT_NOT_FOUND');
    if (row.state !== 'draft' || row.revision !== expectedRevision || row.revision >= 2147483647) throw new Error('RESEARCH_REPORT_CONFLICT');
    return row;
  }
  async update(projectId: string, id: string, expectedRevision: number, title: string, entries: ReportEntry[], signal?: AbortSignal) {
    const policyRevision = this.authorize(projectId);
    this.editable(projectId, id, expectedRevision); this.validateTitle(title);
    if (!Value.Check(researchReportEntriesSchema, entries)) throw new Error('INVALID_RESEARCH_REPORT');
    entries = structuredClone(entries);
    const report = await this.build(projectId, entries, 'draft', signal);
    signal?.throwIfAborted();
    return this.transaction(() => {
      this.checkAuthorization(projectId, policyRevision); this.editable(projectId, id, expectedRevision);
      this.store.db.prepare(`UPDATE research_reports SET title=?,revision=revision+1,entries_json=?,report_json=?,updated_at=? WHERE project_id=? AND id=?`)
        .run(title, JSON.stringify(entries), JSON.stringify(report), new Date().toISOString(), projectId, id);
      return decode(this.row(projectId, id)!);
    });
  }
  async finalize(projectId: string, id: string, expectedRevision: number, signal?: AbortSignal) {
    const policyRevision = this.authorize(projectId);
    const original = this.editable(projectId, id, expectedRevision);
    const entries = decode(original).entries;
    const report = await this.build(projectId, entries, 'final', signal);
    signal?.throwIfAborted();
    return this.transaction(() => {
      this.checkAuthorization(projectId, policyRevision);
      const current = this.editable(projectId, id, expectedRevision);
      if (current.entriesJson !== original.entriesJson) throw new Error('RESEARCH_REPORT_CONFLICT');
      // No awaits while the write lock is held. Recheck each source after the
      // asynchronous audit, including its hash and metadata used in Markdown.
      for (const source of report.sources) {
        const live = this.sources.readReportSource(projectId, source.sourceId);
        if (!live || live.sha256 !== source.sha256 || live.url !== source.url || live.title !== source.title || sha(live.text) !== source.sha256) {
          throw new Error('RESEARCH_REPORT_REVIEW_REQUIRED');
        }
        const { fetchedAt, modifiedAt, publishedAt, publicationBasis } = source;
        if (JSON.stringify(researchSourceProvenance(live)) !== JSON.stringify({ fetchedAt, modifiedAt, publishedAt, publicationBasis })) {
          throw new Error('RESEARCH_REPORT_REVIEW_REQUIRED');
        }
      }
      const now = new Date().toISOString(), reportJson = JSON.stringify(report), revision = expectedRevision + 1;
      const digest = receipt({ ...current, revision, reportJson, finalizedAt: now });
      this.store.db.prepare(`UPDATE research_reports SET state='final',revision=?,report_json=?,updated_at=?,finalized_at=?,receipt_sha256=?
        WHERE project_id=? AND id=?`).run(revision, reportJson, now, now, digest, projectId, id);
      return decode(this.row(projectId, id)!);
    });
  }
}
