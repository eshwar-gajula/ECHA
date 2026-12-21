import { validImageComparison, type LocalImageComparison } from './ui/local-image-comparison-validation';

export type ProjectImageAsset = { id: string; projectId: string; title: string; width: number; height: number;
  byteLength: number; sha256: string; createdAt: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
function asset(value: unknown, projectId: string): ProjectImageAsset {
  if (!value || typeof value !== 'object') throw new Error('Invalid image response.');
  const a = value as ProjectImageAsset;
  if (!uuid.test(a.id) || a.projectId !== projectId || typeof a.title !== 'string' || !a.title.length || a.title.length > 100 ||
      !Number.isInteger(a.width) || !Number.isInteger(a.height) || a.width < 1 || a.height < 1 || a.width > 4096 || a.height > 4096 ||
      !Number.isInteger(a.byteLength) || a.byteLength < 1 || a.byteLength > 8 * 1024 * 1024 || !/^[a-f0-9]{64}$/u.test(a.sha256) ||
      typeof a.createdAt !== 'string' || !Number.isFinite(Date.parse(a.createdAt))) throw new Error('Invalid image response.');
  return a;
}

export function createProjectImageAssetsClient(token: string) {
  const base = (project: string) => `/v1/projects/${encodeURIComponent(project)}/image-assets`;
  const headers = { Authorization: `Bearer ${token}` };
  async function json(response: Response): Promise<Record<string, unknown>> {
    if (!response.ok) throw new Error(`Image request failed (${response.status}).`);
    return await response.json() as Record<string, unknown>;
  }
  return {
    compareProjectImages: async (project: string, firstId: string, secondId: string, difference: boolean, signal?: AbortSignal) => {
      if (!uuid.test(firstId) || !uuid.test(secondId) || firstId === secondId) throw new Error('Choose two different project images.');
      const response = await fetch(`${base(project)}/compare`, { method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ firstId, secondId, difference, consent: true }),
        cache: 'no-store', ...(signal ? { signal } : {}) });
      if (response.status === 422) throw Object.assign(new Error('Images must have equal dimensions.'), { code: 'IMAGE_DIMENSIONS_MISMATCH' });
      const result = await json(response) as LocalImageComparison;
      if (!validImageComparison(result, difference)) throw new Error('Invalid comparison response.');
      return result;
    },
    listProjectImages: async (project: string, signal?: AbortSignal) => {
      const data = await json(await fetch(base(project), { headers, cache: 'no-store', ...(signal ? { signal } : {}) }));
      if (!Array.isArray(data.assets) || data.assets.length > 100) throw new Error('Invalid image response.');
      return data.assets.map(item => asset(item, project));
    },
    saveProjectImage: async (project: string, image: Blob, title: string, key: string, signal?: AbortSignal) => {
      if (!['image/png', 'image/jpeg'].includes(image.type) || !image.size || image.size > 8 * 1024 * 1024) throw new Error('Choose a PNG or JPEG up to 8 MiB.');
      const form = new FormData(); form.set('title', title); form.set('image', image, image.type === 'image/png' ? 'image.png' : 'image.jpg');
      const data = await json(await fetch(base(project), { method: 'POST', headers: { ...headers, 'Idempotency-Key': key }, body: form,
        cache: 'no-store', ...(signal ? { signal } : {}) }));
      return asset(data.asset, project);
    },
    readProjectImage: async (project: string, id: string, signal?: AbortSignal) => {
      if (!uuid.test(id)) throw new Error('Invalid image ID.');
      const response = await fetch(`${base(project)}/${id}`, { headers, cache: 'no-store', ...(signal ? { signal } : {}) });
      if (!response.ok || response.headers.get('content-type')?.split(';')[0]?.toLowerCase() !== 'image/png' || !response.body) {
        await response.body?.cancel().catch(() => {}); throw new Error('Image unavailable.');
      }
      const reader = response.body.getReader(), chunks: ArrayBuffer[] = []; let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength;
        if (size > 8 * 1024 * 1024) { await reader.cancel(); throw new Error('Image exceeds size limit.'); }
        chunks.push(Uint8Array.from(part.value).buffer); } } finally { reader.releaseLock(); }
      const blob = new Blob(chunks, { type: 'image/png' });
      const signature = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
      if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => signature[index] === byte)) throw new Error('Invalid image response.');
      return blob;
    },
    deleteProjectImage: async (project: string, id: string, signal?: AbortSignal) => {
      if (!uuid.test(id)) throw new Error('Invalid image ID.');
      const response = await fetch(`${base(project)}/${id}`, { method: 'DELETE', headers, cache: 'no-store', ...(signal ? { signal } : {}) });
      if (response.status !== 204) throw new Error(`Image deletion failed (${response.status}).`);
    }
  };
}
