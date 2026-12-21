import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { inspectLocalImage, transformLocalImage } from './local-image-transform.js';

export const MAX_PROJECT_IMAGE_BYTES = 8 * 1024 * 1024;
export type ProjectImageAsset = { id: string; projectId: string; title: string; width: number; height: number;
  byteLength: number; sha256: string; createdAt: string };
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
export const PROJECT_IMAGE_ASSET_MIGRATION = `CREATE TABLE IF NOT EXISTS project_image_assets (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, bytes BLOB NOT NULL,
  sha256 TEXT NOT NULL, request_hash TEXT NOT NULL, idempotency_key TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(project_id,idempotency_key));
  CREATE INDEX IF NOT EXISTS project_image_assets_recent ON project_image_assets(project_id,created_at DESC,id);`;
export function validProjectImageTitle(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length >= 1 && value.length <= 100 &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value) && !/[\uD800-\uDFFF]/u.test(value);
}

/** Project-owned, metadata-stripped PNG assets. The database owns the bytes and their deletion. */
export class ProjectImageAssets {
  constructor(private readonly db: DatabaseSync, private readonly onChange?: (projectId: string, action: 'created' | 'deleted', id: string) => void) {
    // The versioned Store migration creates the table before this service is used.
  }
  private metadata(row: Record<string, unknown>): ProjectImageAsset {
    return { id: row.id as string, projectId: row.projectId as string, title: row.title as string,
      width: row.width as number, height: row.height as number, byteLength: row.byteLength as number,
      sha256: row.sha256 as string, createdAt: row.createdAt as string };
  }
  private columns = 'id,project_id AS projectId,title,width,height,length(bytes) AS byteLength,sha256,created_at AS createdAt';
  list(projectId: string): ProjectImageAsset[] {
    return this.db.prepare(`SELECT ${this.columns} FROM project_image_assets WHERE project_id=? ORDER BY created_at DESC,id LIMIT 100`)
      .all(projectId).map(row => this.metadata(row));
  }
  get(projectId: string, id: string): { asset: ProjectImageAsset; bytes: Uint8Array } | undefined {
    const row = this.db.prepare(`SELECT ${this.columns},bytes FROM project_image_assets WHERE project_id=? AND id=?`).get(projectId, id);
    if (!row) return undefined;
    const bytes = row.bytes as Uint8Array;
    if (hash(bytes) !== row.sha256) throw new Error('PROJECT_IMAGE_CORRUPT');
    return { asset: this.metadata(row), bytes };
  }
  async save(projectId: string, title: string, input: Uint8Array, key: string, signal: AbortSignal): Promise<{ asset: ProjectImageAsset; created: boolean }> {
    signal.throwIfAborted();
    if (!validProjectImageTitle(title) || !/^[A-Za-z0-9_-]{1,128}$/u.test(key) || !(input instanceof Uint8Array) ||
        input.byteLength > MAX_PROJECT_IMAGE_BYTES) throw new Error('PROJECT_IMAGE_INVALID');
    const snapshot = Uint8Array.from(input);
    try { inspectLocalImage(snapshot); } catch { throw new Error('PROJECT_IMAGE_INVALID'); }
    const requestHash = hash(JSON.stringify([title, hash(snapshot)]));
    const prior = () => {
      const row = this.db.prepare(`SELECT ${this.columns},request_hash FROM project_image_assets WHERE project_id=? AND idempotency_key=?`).get(projectId, key);
      if (!row) return undefined;
      if (row.request_hash !== requestHash) throw new Error('PROJECT_IMAGE_CONFLICT');
      return { asset: this.metadata(row), created: false };
    };
    const existing = prior();
    if (existing) return existing;
    let image: Awaited<ReturnType<typeof transformLocalImage>>;
    try { image = await transformLocalImage(snapshot, { format: 'png' }, signal); }
    catch { signal.throwIfAborted(); throw new Error('PROJECT_IMAGE_INVALID'); }
    signal.throwIfAborted();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const replay = prior();
      if (replay) { this.db.exec('COMMIT'); return replay; }
      if (!this.db.prepare('SELECT 1 FROM projects WHERE id=?').get(projectId)) throw new Error('PROJECT_NOT_FOUND');
      const usage = this.db.prepare('SELECT count(*) AS count,coalesce(sum(length(bytes)),0) AS size FROM project_image_assets WHERE project_id=?')
        .get(projectId) as { count: number; size: number };
      if (usage.count >= 100 || usage.size + image.bytes.byteLength > 128 * 1024 * 1024) throw new Error('PROJECT_IMAGE_CAPACITY');
      const id = randomUUID();
      this.db.prepare(`INSERT INTO project_image_assets(id,project_id,title,width,height,bytes,sha256,request_hash,idempotency_key,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id, projectId, title, image.width, image.height, image.bytes, hash(image.bytes), requestHash, key, new Date().toISOString());
      const asset = this.metadata(this.db.prepare(`SELECT ${this.columns} FROM project_image_assets WHERE id=?`).get(id)!);
      this.onChange?.(projectId, 'created', id);
      this.db.exec('COMMIT'); return { asset, created: true };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  delete(projectId: string, id: string): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const deleted = Number(this.db.prepare('DELETE FROM project_image_assets WHERE project_id=? AND id=?').run(projectId, id).changes) === 1;
      if (deleted) this.onChange?.(projectId, 'deleted', id);
      this.db.exec('COMMIT'); return deleted;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
