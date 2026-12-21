import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ArtifactRasterError, renderArtifactPng } from '../src/artifact-raster.js';

const chart = { type: 'bar', title: 'Revenue <script>alert(1)</script>', labels: ['Jan', 'Feb'], series: [{ name: 'Sales', values: [3, -2] }] };
const diagram = { title: 'Flow', nodes: [{ id: 'a', label: 'Start' }, { id: 'b', label: 'Finish' }], edges: [{ from: 'a', to: 'b' }] };

for (const [kind, input, height] of [['chart', chart, 540], ['diagram', diagram, 720]] as const) {
  test(`${kind} exports an actual, nonblank PNG at its declared dimensions`, async () => {
    const output = await renderArtifactPng(kind, input);
    assert.equal(output.width, 960);
    assert.equal(output.height, height);
    assert.deepEqual([...output.bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const image = await loadImage(output.bytes);
    assert.equal(image.width, 960);
    assert.equal(image.height, height);
    const canvas = createCanvas(960, height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, 960, height).data;
    let nonWhite = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i]! < 240 || pixels[i + 1]! < 240 || pixels[i + 2]! < 240) nonWhite++;
    assert.ok(nonWhite > 1000);
    assert.doesNotMatch(output.svg, /<script>/u);
  });
}

test('invalid typed data and unsupported kinds fail closed', async () => {
  await assert.rejects(renderArtifactPng('chart', { ...chart, svg: '<svg/>' }), (error: unknown) => error instanceof ArtifactRasterError && error.code === 'ARTIFACT_RASTER_INVALID');
  await assert.rejects(renderArtifactPng('diagram', { ...diagram, edges: [{ from: 'a', to: 'missing' }] }), (error: unknown) => error instanceof ArtifactRasterError && error.code === 'ARTIFACT_RASTER_INVALID');
  await assert.rejects(renderArtifactPng('svg' as 'chart', '<svg/>'), (error: unknown) => error instanceof ArtifactRasterError && error.code === 'ARTIFACT_RASTER_INVALID');
});

test('PNG export supports cancellation before and during worker execution', async () => {
  const before = new AbortController();
  before.abort();
  await assert.rejects(renderArtifactPng('chart', chart, { signal: before.signal }), (error: unknown) => error instanceof ArtifactRasterError && error.code === 'ARTIFACT_RASTER_CANCELLED');
  const during = new AbortController();
  const pending = renderArtifactPng('diagram', diagram, { signal: during.signal });
  during.abort();
  await assert.rejects(pending, (error: unknown) => error instanceof ArtifactRasterError && error.code === 'ARTIFACT_RASTER_CANCELLED');
});
