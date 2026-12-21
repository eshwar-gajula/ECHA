import type { ProjectImageAsset } from './project-image-assets';

export type ImageObservation = { text: string; model: string; providerId: string };

/** A manual, editable note with provenance. No image bytes or question are retained. */
export function imageObservationMemoryContent(image: Pick<ProjectImageAsset, 'id' | 'sha256'>, result: ImageObservation, text: string): string | null {
  const value = text.trim();
  if (!value || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(image.id) || !/^[a-f0-9]{64}$/u.test(image.sha256) ||
      ![result.model, result.providerId].every(id => /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/u.test(id)) ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)) return null;
  const content = `Reviewed local image observation (model output may be inaccurate)\nImage ID: ${image.id}\nSHA-256: ${image.sha256}\nModel: ${result.model}\nProvider: ${result.providerId}\n\n${value}`;
  return content.length <= 4000 ? content : null;
}
