import { createHash } from 'node:crypto';
import type { Store, KnowledgeSearchResult } from './storage.js';
import { validateResearchUrl, type RemoteResearchSource } from './remote-research-source.js';
import { containsLikelySecretContent } from './workspace-policy.js';
import { validSnapshotPublication, type SnapshotPublicationBasis } from './research-publication-migration.js';
import { compareResearchPassageRanks, researchPassageTerms, type ResearchPassageRank } from './research-passage-ranking.js';
import { selectResearchPassageWindow } from './research-passage-window.js';
import { hasUnsafeResearchText } from './research-review-context.js';

export const REMOTE_RESEARCH_ID_MIN = 4_500_000_000_000_000;
export type RemoteResearchMetadata = {
  sourceId: string; url: string; title: string; sha256: string; bytes: number;
  fetchedAt: string; modifiedAt: string | null; publishedAt: string | null; publicationBasis: SnapshotPublicationBasis;
};
type SourceRow = RemoteResearchMetadata & { text: string };
const projection = `CAST(id AS TEXT) AS sourceId,url,title,sha256,byte_length AS bytes,
  fetched_at AS fetchedAt,modified_at AS modifiedAt,published_at AS publishedAt,publication_basis AS publicationBasis,content AS text`;
export function isRemoteResearchId(id: string): boolean {
  return /^[1-9][0-9]{0,15}$/u.test(id) && Number.isSafeInteger(Number(id)) && Number(id) >= REMOTE_RESEARCH_ID_MIN;
}
function metadata(row: SourceRow): RemoteResearchMetadata {
  const { sourceId, url, title, sha256, bytes, fetchedAt, modifiedAt, publishedAt, publicationBasis } = row;
  return { sourceId, url, title, sha256, bytes, fetchedAt, modifiedAt, publishedAt, publicationBasis };
}
function canonicalTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}
function safeSnapshot(source: Pick<SourceRow, 'url' | 'title' | 'text' | 'sha256' | 'bytes' | 'fetchedAt' | 'modifiedAt' | 'publishedAt' | 'publicationBasis'>): boolean {
  if (typeof source.url !== 'string' || typeof source.title !== 'string' || typeof source.text !== 'string' ||
      !source.title.trim() || source.title.length > 200 || /[\x00-\x1f\x7f-\x9f]/u.test(source.title) ||
      !source.text || source.text.length > 200_000 || source.text.includes('\0') ||
      !Number.isSafeInteger(source.bytes) || source.bytes < 1 || source.bytes > 800_000 ||
      !/^[a-f0-9]{64}$/u.test(source.sha256) || !canonicalTimestamp(source.fetchedAt) ||
      (source.modifiedAt !== null && (!canonicalTimestamp(source.modifiedAt) || source.modifiedAt > source.fetchedAt)) ||
      !validSnapshotPublication(source.publishedAt, source.publicationBasis, source.fetchedAt)) return false;
  try { if (validateResearchUrl(source.url).href !== source.url) return false; } catch { return false; }
  return !hasUnsafeResearchText(source.title) && !hasUnsafeResearchText(source.text) &&
    !containsLikelySecretContent(source.title) && !containsLikelySecretContent(source.text) &&
    Buffer.byteLength(source.text, 'utf8') === source.bytes &&
    createHash('sha256').update(source.text, 'utf8').digest('hex') === source.sha256;
}
function verified(row: SourceRow | undefined): row is SourceRow {
  return !!row && isRemoteResearchId(row.sourceId) && safeSnapshot(row);
}

/** Immutable, hash-bound source versions. All operations are scoped to a project. */
export class RemoteResearchStore {
  constructor(private readonly store: Store) {}
  save(projectId: string, source: RemoteResearchSource, expectedPrivacyRevision: number): RemoteResearchMetadata {
    const db = this.store.db;
    const bytes = Buffer.byteLength(source.text, 'utf8');
    const url = validateResearchUrl(source.url).toString();
    const basis = source.publicationBasis ?? 'unknown';
    if (!safeSnapshot({ ...source, url, bytes, publicationBasis: basis })) throw new Error('RESEARCH_SOURCE_INVALID');
    db.exec('BEGIN IMMEDIATE');
    try {
      const policy = this.store.getProjectPrivacyPolicy(projectId);
      if (!policy) throw new Error('PROJECT_NOT_FOUND');
      if (policy.privacy !== 'cloud-assisted' || policy.revision !== expectedPrivacyRevision) throw new Error('RESEARCH_PRIVACY_DENIED');
      const existing = db.prepare(`SELECT ${projection} FROM remote_research_sources WHERE project_id=? AND url=? AND sha256=?`)
        .get(projectId, url, source.sha256) as SourceRow | undefined;
      let row = existing;
      if (!row) {
        const count = Number((db.prepare('SELECT count(*) AS n FROM remote_research_sources WHERE project_id=?').get(projectId) as { n: number }).n);
        if (count >= 32) throw new Error('RESEARCH_SOURCE_LIMIT');
        const result = db.prepare(`INSERT INTO remote_research_sources(project_id,url,title,sha256,content,byte_length,fetched_at,modified_at,published_at,publication_basis)
          VALUES(?,?,?,?,?,?,?,?,?,?)`).run(projectId, url, source.title, source.sha256, source.text, bytes, source.fetchedAt, source.modifiedAt, source.publishedAt, basis);
        row = db.prepare(`SELECT ${projection} FROM remote_research_sources WHERE project_id=? AND id=?`)
          .get(projectId, result.lastInsertRowid) as SourceRow | undefined;
      }
      if (!verified(row)) throw new Error('RESEARCH_SOURCE_CORRUPT');
      db.exec('COMMIT');
      return metadata(row);
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  list(projectId: string): RemoteResearchMetadata[] {
    if (!this.store.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    const rows = this.store.db.prepare(`SELECT ${projection} FROM remote_research_sources WHERE project_id=? ORDER BY id DESC LIMIT 32`)
      .all(projectId) as SourceRow[];
    return rows.filter(verified).map(metadata);
  }
  read(projectId: string, sourceId: string, sha256: string, startLine?: number, endLine?: number) {
    if (!isRemoteResearchId(sourceId) || !/^[a-f0-9]{64}$/u.test(sha256)) return undefined;
    const row = this.store.db.prepare(`SELECT ${projection} FROM remote_research_sources WHERE project_id=? AND id=?`)
      .get(projectId, Number(sourceId)) as SourceRow | undefined;
    if (!verified(row) || row.sha256 !== sha256) return undefined;
    const lines = row.text.split(/\r\n|[\r\n]/u);
    const start = startLine ?? 1;
    const end = endLine ?? Math.min(lines.length, start + 199);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start ||
        end > lines.length || end - start >= 200) throw new Error('INVALID_KNOWLEDGE_LOCATION');
    return { path: row.url, sha256, bytes: row.bytes, modifiedAt: row.modifiedAt ?? row.fetchedAt,
      indexedAt: row.fetchedAt, lineCount: lines.length, startLine: start, endLine: end,
      content: lines.slice(start - 1, end).join('\n') };
  }
  /** Full verified text for bounded, project-scoped citation auditing; never returned directly by the gateway. */
  readFullVerified(projectId: string, sourceId: string): string | undefined {
    if (!isRemoteResearchId(sourceId)) return undefined;
    const row = this.store.db.prepare(`SELECT ${projection} FROM remote_research_sources WHERE project_id=? AND id=?`)
      .get(projectId, Number(sourceId)) as SourceRow | undefined;
    return verified(row) ? row.text : undefined;
  }
  /** Return metadata and content from the same verified, project-scoped row. */
  readReportSource(projectId: string, sourceId: string): (RemoteResearchMetadata & { text: string }) | undefined {
    if (!isRemoteResearchId(sourceId)) return undefined;
    const row = this.store.db.prepare(`SELECT ${projection} FROM remote_research_sources WHERE project_id=? AND id=?`)
      .get(projectId, Number(sourceId)) as SourceRow | undefined;
    return verified(row) ? { ...metadata(row), text: row.text } : undefined;
  }
  delete(projectId: string, sourceId: string): boolean {
    if (!this.store.getProject(projectId)) throw new Error('PROJECT_NOT_FOUND');
    if (!isRemoteResearchId(sourceId)) return false;
    const deleted = Number(this.store.db.prepare('DELETE FROM remote_research_sources WHERE project_id=? AND id=?')
      .run(projectId, Number(sourceId)).changes) > 0;
    if (deleted) {
      // Best effort only. Active readers and existing backups can retain old pages.
      try { this.store.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); } catch { /* Deletion has committed. */ }
    }
    return deleted;
  }
  /** Local-only search over already ingested, hash-verified source versions. */
  search(projectId: string, query: string, limit = 4): KnowledgeSearchResult[] {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw new Error('INVALID_KNOWLEDGE_QUERY');
    const terms = researchPassageTerms(query);
    if (!terms.length) return [];
    const rows = this.store.db.prepare(`SELECT ${projection} FROM remote_research_sources WHERE project_id=? ORDER BY id DESC LIMIT 32`)
      .all(projectId) as SourceRow[];
    const ranked: Array<{ score: ResearchPassageRank; result: KnowledgeSearchResult }> = [];
    for (const row of rows.filter(verified)) {
      const lines = row.text.split(/\r\n|[\r\n]/u);
      const window = selectResearchPassageWindow(lines, terms);
      if (!window) continue;
      const { score, startLine, endLine } = window;
      ranked.push({ score, result: { sourceId: row.sourceId, path: row.url, sha256: row.sha256,
        bytes: row.bytes, modifiedAt: row.modifiedAt ?? row.fetchedAt, indexedAt: row.fetchedAt,
        startLine, endLine, excerpt: lines[score.lineIndex]!.slice(0, 1000) } });
    }
    // Multiple URLs can publish identical saved bytes. Count each content
    // version once so copies cannot displace independent evidence. Stable sort
    // retains the newest saved representative when scores tie.
    const seen = new Set<string>();
    const results: KnowledgeSearchResult[] = [];
    for (const { result } of ranked.sort((a, b) => compareResearchPassageRanks(a.score, b.score))) {
      if (seen.has(result.sha256)) continue;
      seen.add(result.sha256);
      results.push(result);
      if (results.length === limit) break;
    }
    return results;
  }
}
