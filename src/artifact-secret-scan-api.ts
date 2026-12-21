import { Hono } from 'hono';
import { Type, type Static } from 'typebox';
import { scanSecretText } from './secret-leak-scan.js';
import type { Store } from './storage.js';

const object = { additionalProperties: false };
const findingSchema = Type.Literal('credential-pattern');
export const artifactSecretScanSchema = Type.Object({
  projectId: Type.String({ minLength: 36, maxLength: 36 }),
  artifactId: Type.String({ minLength: 36, maxLength: 36 }),
  version: Type.Integer({ minimum: 1, maximum: 1_000_000 }),
  sha256: Type.String({ pattern: '^[a-f0-9]{64}$' }),
  method: Type.Literal('credential-patterns-v1'),
  findings: Type.Array(findingSchema, { maxItems: 1 })
}, object);
export const artifactSecretScanResponseSchema = Type.Object({ scan: artifactSecretScanSchema }, object);
export type ArtifactSecretScan = Static<typeof artifactSecretScanSchema>;

/** Mount behind the authenticated project API. Scan saved revisions only, without returning matches. */
export function createArtifactSecretScanApi(store: Pick<Store, 'getProjectArtifactVersion'>) {
  const app = new Hono();
  app.post('/v1/projects/:projectId/artifacts/:artifactId/versions/:version/secret-scan', c => {
    c.header('cache-control', 'private, no-store');
    c.header('x-content-type-options', 'nosniff');
    const { projectId, artifactId, version: text } = c.req.param();
    const version = Number(text);
    if (new URL(c.req.url).search || !/^\d{1,7}$/u.test(text) || !Number.isSafeInteger(version) || version < 1 || version > 1_000_000) {
      return c.json({ error: 'INVALID_PROJECT_ARTIFACT_VERSION' }, 400);
    }
    try {
      // The store verifies the byte length and SHA-256 before returning the revision.
      const artifact = store.getProjectArtifactVersion(projectId, artifactId, version);
      if (!artifact) return c.json({ error: 'PROJECT_ARTIFACT_VERSION_NOT_FOUND' }, 404);
      const findings = scanSecretText(artifact.content).includes('credential-pattern') ? ['credential-pattern'] as const : [];
      return c.json({ scan: { projectId, artifactId, version, sha256: artifact.sha256,
        method: 'credential-patterns-v1', findings } });
    } catch {
      return c.json({ error: 'ARTIFACT_SECRET_SCAN_FAILED' }, 409);
    }
  });
  return app;
}
