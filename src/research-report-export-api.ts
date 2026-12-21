import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { Value } from 'typebox/value';
import { ArtifactPdfError, renderMarkdownPdf } from './artifact-pdf.js';
import { ArtifactDocxError, renderMarkdownDocx } from './artifact-docx.js';
import { ArtifactPptxError, renderMarkdownPptx } from './artifact-pptx.js';
import { DurableResearchReports } from './durable-research-reports.js';
import { durableResearchReportSchema } from './research-api-contracts.js';
import type { Store } from './storage.js';

// Titles are user input and must remain literal text in the generated document.
function literalTitle(title: string): string {
  return title.replace(/&/gu, '&amp;').replace(/[\\`*_{}\[\]()<>#+.!|~]/gu, '\\$&');
}

/** Export only an immutable, receipt-verified final report. No source is fetched. */
export function createResearchReportExportApi(store: Store) {
  const app = new Hono(), reports = new DurableResearchReports(store);
  let active = 0;
  app.get('/v1/projects/:projectId/research/reports/:reportId/export/:format', async c => {
    const { projectId, reportId, format } = c.req.param();
    c.header('cache-control', 'private, no-store');
    c.header('x-content-type-options', 'nosniff');
    const query = new URL(c.req.url).searchParams;
    const revisionText = query.get('revision') ?? '';
    if (!['pdf', 'docx', 'pptx'].includes(format) || [...query.keys()].some(key => key !== 'revision' || query.getAll(key).length !== 1) ||
        !/^[1-9]\d{0,9}$/u.test(revisionText) || Number(revisionText) > 2147483647 ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(reportId) || c.req.raw.body) {
      return c.json({ error: 'INVALID_RESEARCH_EXPORT' }, 400);
    }
    if (active >= 2) return c.json({ error: 'RESEARCH_EXPORT_BUSY' }, 429);
    active++;
    try {
      const revision = Number(revisionText);
      const read = () => {
        const record = reports.get(projectId, reportId);
        if (!record) throw new Error('RESEARCH_REPORT_NOT_FOUND');
        if (!Value.Check(durableResearchReportSchema, record) || record.state !== 'final' || record.revision !== revision ||
            !record.receiptSha256 || !record.report.ready || record.report.mode !== 'final' ||
            Buffer.byteLength(record.report.markdown, 'utf8') > 256_000) throw new Error('RESEARCH_REPORT_CONFLICT');
        return record;
      };
      const before = read();
      const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(30_000)]);
      // Document renderers intentionally omit link destinations. Preserve the
      // verified source URLs as visible text in the exported source appendix.
      const appendix = before.report.sources.map((source, index) => `${index + 1}. \`${new URL(source.url).href.replace(/`/gu, '%60')}\``).join('\n');
      const body = before.report.markdown.replace(/^# Research report\n+/u, '');
      const markdown = `# ${literalTitle(before.title)}\n\nReport revision ${before.revision} · ${before.id}\n\n${body}` +
        `\n## Source URLs\n\n${appendix}\n\nReceipt SHA-256: \`${before.receiptSha256}\`\n`;
      const bytes = format === 'pdf' ? await renderMarkdownPdf(markdown, { signal })
        : format === 'docx' ? await renderMarkdownDocx(markdown, { signal }) : await renderMarkdownPptx(markdown, { signal });
      signal.throwIfAborted();
      const after = read(); // Deletion or privacy revocation during rendering prevents delivery.
      if (before.receiptSha256 !== after.receiptSha256 || bytes.byteLength > 8 * 1024 * 1024) throw new Error('RESEARCH_REPORT_CONFLICT');
      const digest = createHash('sha256').update(bytes).digest('hex');
      c.header('content-type', format === 'pdf' ? 'application/pdf' : format === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      c.header('content-disposition', `attachment; filename="echa-research-${reportId.slice(0, 8)}-r${revision}.${format}"`);
      c.header('content-length', String(bytes.byteLength));
      c.header('x-echa-content-sha256', digest);
      return c.body(new Uint8Array(bytes));
    } catch (error) {
      if (c.req.raw.signal.aborted) return c.body(null, 408);
      const code = error instanceof Error ? error.message : '';
      if (code === 'PROJECT_NOT_FOUND' || code === 'RESEARCH_REPORT_NOT_FOUND') return c.json({ error: 'RESEARCH_REPORT_NOT_FOUND' }, 404);
      if (code === 'RESEARCH_PRIVACY_DENIED') return c.json({ error: code }, 403);
      if (code === 'RESEARCH_REPORT_CONFLICT') return c.json({ error: code }, 409);
      if (error instanceof ArtifactPdfError || error instanceof ArtifactDocxError || error instanceof ArtifactPptxError || (error instanceof Error && error.name === 'TimeoutError')) {
        return c.json({ error: 'RESEARCH_EXPORT_FAILED' }, 413);
      }
      return c.json({ error: 'RESEARCH_EXPORT_UNAVAILABLE' }, 503);
    } finally { active--; }
  });
  return app;
}
