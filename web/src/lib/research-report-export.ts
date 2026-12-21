import { ApiError } from '../api';

/** Read and verify the bounded document returned for this exact final revision. */
export async function downloadResearchReportDocument(token: string, projectId: string, reportId: string, revision: number,
  format: 'pdf' | 'docx' | 'pptx', signal?: AbortSignal): Promise<{ blob: Blob; fileName: string }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(reportId) ||
      !Number.isSafeInteger(revision) || revision < 1 || revision > 2147483647 || !['pdf', 'docx', 'pptx'].includes(format)) {
    throw new ApiError(400, 'INVALID_RESEARCH_EXPORT');
  }
  const response = await fetch(`/v1/projects/${encodeURIComponent(projectId)}/research/reports/${reportId}/export/${format}?revision=${revision}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', ...(signal ? { signal } : {})
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    throw new ApiError(response.status, body && typeof body === 'object' && 'error' in body && typeof body.error === 'string' ? body.error : `HTTP_${response.status}`);
  }
  const invalid = () => new ApiError(502, 'RESEARCH_EXPORT_INVALID');
  const media = format === 'pdf' ? 'application/pdf' : format === 'docx'
    ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const fileName = `echa-research-${reportId.slice(0, 8)}-r${revision}.${format}`;
  const length = response.headers.get('content-length') ?? '', digest = response.headers.get('x-echa-content-sha256') ?? '';
  if (response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== media ||
      response.headers.get('content-disposition') !== `attachment; filename="${fileName}"` || !/^[1-9]\d{0,7}$/u.test(length) ||
      Number(length) > 8 * 1024 * 1024 || !/^[a-f0-9]{64}$/u.test(digest) || !response.body) {
    void response.body?.cancel().catch(() => {}); throw invalid();
  }
  const reader = response.body.getReader(), chunks: ArrayBuffer[] = [];
  let received = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      received += part.value.byteLength;
      if (received > Number(length)) {
        // A stream's underlying cancellation may never settle. Reject the
        // invalid response immediately and allow cleanup to finish separately.
        void reader.cancel().catch(() => {});
        throw invalid();
      }
      chunks.push(Uint8Array.from(part.value).buffer);
    }
  } finally { reader.releaseLock(); }
  if (received !== Number(length)) throw invalid();
  const blob = new Blob(chunks, { type: media });
  const signature = new Uint8Array(await blob.slice(0, format === 'pdf' ? 5 : 4).arrayBuffer());
  if (format === 'pdf' ? String.fromCharCode(...signature) !== '%PDF-' : ![0x50, 0x4b, 0x03, 0x04].every((byte, index) => signature[index] === byte)) throw invalid();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  if (Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') !== digest) throw invalid();
  return { blob, fileName };
}
