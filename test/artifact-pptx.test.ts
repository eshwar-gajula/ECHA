import assert from 'node:assert/strict';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { ArtifactPptxError, renderMarkdownPptx } from '../src/artifact-pptx.js';
import { parseDocument } from '../src/documents.js';

test('PowerPoint renderer creates bounded text slides from Markdown and drops active destinations and raw HTML', async () => {
  const markdown = '# Project overview\n\nA **bold** summary with [a useful label](https://example.invalid/private) and ![local diagram](https://example.invalid/image.png).\n\n- First action\n- Second action\n\n| Metric | Value |\n| --- | ---: |\n| Tasks | 4 |\n\n<script>must not execute</script>\n\n## Findings\n\n`=SUM(1,2)` remains plain text.\n';
  const bytes = await renderMarkdownPptx(markdown, { revision: 3 });
  const archive = unzipSync(bytes);
  const slides = Object.keys(archive).filter(path => /^ppt\/slides\/slide\d+\.xml$/u.test(path)).sort();
  assert.equal(slides.length, 2);
  assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  const allXml = Object.entries(archive).filter(([name]) => name.endsWith('.xml') || name.endsWith('.rels'))
    .map(([, value]) => strFromU8(value)).join('\n');
  assert.match(allXml, /Project overview/u);
  assert.match(allXml, /Revision 3/u);
  assert.match(allXml, /a useful label/u);
  assert.match(allXml, /local diagram/u);
  assert.match(allXml, /First action/u);
  assert.match(allXml, /Metric\s+\|\s+Value/u);
  assert.match(allXml, /Tasks\s+\|\s+4/u);
  assert.match(allXml, /Findings/u);
  assert.match(allXml, /=SUM\(1,2\)/u);
  assert.doesNotMatch(allXml, /example\.invalid|must not execute|<script>/u);
  assert.doesNotMatch(allXml, /TargetMode="External"/u);

  const parsed = await parseDocument({ name: 'revision-three.pptx', bytes });
  const text = parsed.chunks.map(chunk => chunk.text).join('\n');
  assert.match(text, /Project overview/u);
  assert.match(text, /First action/u);
  assert.match(text, /Findings/u);
  assert.doesNotMatch(text, /example\.invalid|must not execute/u);
});

test('PowerPoint renderer rejects oversized, over-complex and cancelled work', async () => {
  await assert.rejects(renderMarkdownPptx('x'.repeat(256_001)),
    (error: unknown) => error instanceof ArtifactPptxError && error.code === 'ARTIFACT_PPTX_SOURCE_TOO_LARGE');
  await assert.rejects(renderMarkdownPptx(Array.from({ length: 401 }, (_, index) => `# Slide ${index}`).join('\n\n')),
    (error: unknown) => error instanceof ArtifactPptxError && error.code === 'ARTIFACT_PPTX_TOO_COMPLEX');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(renderMarkdownPptx('# Cancelled', { signal: controller.signal }),
    (error: unknown) => error instanceof ArtifactPptxError && error.code === 'ARTIFACT_PPTX_CANCELLED');
});

test('PowerPoint renderer preserves parent-before-child order in nested Markdown lists', async () => {
  const bytes = await renderMarkdownPptx('# List order\n\n- Parent item\n  - Child item\n- Following item\n');
  const archive = unzipSync(bytes);
  const slide = strFromU8(archive['ppt/slides/slide1.xml']!);
  const parentIndex = slide.indexOf('Parent item');
  const childIndex = slide.indexOf('Child item');
  const followingIndex = slide.indexOf('Following item');
  assert.ok(parentIndex >= 0 && parentIndex < childIndex, 'parent item must render before its nested child');
  assert.ok(childIndex < followingIndex, 'nested child must render before the following sibling');
});

test('PowerPoint renderer terminates in-progress worker work on cancellation', async () => {
  const controller = new AbortController();
  const markdown = Array.from({ length: 360 }, (_, index) => `# Section ${index + 1}\n\n- Item one\n- Item two`).join('\n\n');
  let writingStarted = false;
  const pending = renderMarkdownPptx(markdown, {
    signal: controller.signal,
    onProgress: phase => {
      if (phase === 'writing') {
        writingStarted = true;
        controller.abort();
      }
    }
  });
  await assert.rejects(pending,
    (error: unknown) => error instanceof ArtifactPptxError && error.code === 'ARTIFACT_PPTX_CANCELLED');
  assert.equal(writingStarted, true, 'cancellation should terminate the worker after ZIP generation has started');
});

test('PowerPoint renderer contains progress callback failures and cleans up its worker', async () => {
  await assert.rejects(renderMarkdownPptx('# Callback failure', {
    onProgress: () => { throw new Error('local observer failed'); }
  }), (error: unknown) => error instanceof ArtifactPptxError && error.code === 'ARTIFACT_PPTX_RENDER_FAILED');
});
