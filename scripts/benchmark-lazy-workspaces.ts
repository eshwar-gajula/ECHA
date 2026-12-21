import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, cpus, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '@hono/node-server';
import { createApi } from '../src/api.js';
import { createPage, evaluate, launchIsolatedBrowser } from '../src/cdp.js';
import { discoverBrowserExecutable } from '../src/browser-task.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

// Pass two independently built production asset directories. Timings include CDP overhead.
const [baseline, candidate, mode] = process.argv.slice(2);
assert.ok(baseline && candidate, 'Provide baseline and candidate production dist directories');
assert.ok(mode === undefined || mode === '--intent', 'Only --intent is supported');
const intentDwellMs = mode === '--intent' ? 150 : 0;
const executable = discoverBrowserExecutable(); assert.ok(executable);
for (const key of Object.keys(process.env)) if (key.toLowerCase() === 'psmodulepath') delete process.env[key];
const directory = await mkdtemp(join(tmpdir(), 'echa-lazy-benchmark-'));
const store = new Store(join(directory, 'echa.db'));
const project = store.createProject('Performance fixture');
for (let index = 0; index < 100; index++) store.createTask(project.id, `Synthetic task ${index}`);
const token = randomBytes(32).toString('hex');
const round = (value: number) => Math.round(value * 100) / 100;
function summary(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p: number) => round(sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]!);
  return { count: values.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), samplesMs: values.map(round) };
}
const samples: Record<string, Record<string, number[]>> = { baseline: {}, candidate: {} };
const resources: Record<string, number[]> = { baseline: [], candidate: [] };
let browser: Awaited<ReturnType<typeof launchIsolatedBrowser>> | undefined;
try {
  browser = await launchIsolatedBrowser(executable);
  for (let run = 0; run < 4; run++) {
    // Alternate order to reduce systematic cache and load bias.
    for (const label of (run % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate']) as ('baseline' | 'candidate')[]) {
      const app = createApi(store, token, new ModelRegistry([]), resolve(label === 'baseline' ? baseline : candidate));
      const server = serve({ hostname: '127.0.0.1', port: 0, fetch: request => app.fetch(request) });
      let page: Awaited<ReturnType<typeof createPage>> | undefined;
      try {
        if (!server.address()) await new Promise<void>((ok, fail) => { server.once('listening', ok); server.once('error', fail); });
        const address = server.address(); assert.ok(address && typeof address !== 'string');
        page = await createPage(browser.client, `http://127.0.0.1:${address.port}/health`);
        const client = browser.client, session = page.sessionId;
        const read = <T>(expression: string) => evaluate<T>(client, session, expression);
        const wait = async (expression: string) => {
          const deadline = performance.now() + 20_000;
          while (performance.now() < deadline) { if (await read<boolean>(`Boolean(${expression})`)) return; await delay(10); }
          throw new Error('Benchmark render timeout');
        };
        await client.send('Network.enable', {}, session);
        await client.send('Network.setCacheDisabled', { cacheDisabled: true }, session);
        await client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, session);
        const start = performance.now();
        await client.send('Page.navigate', { url: `http://127.0.0.1:${address.port}/` }, session);
        await wait("document.querySelector('#api-token')");
        await read("document.querySelector('#api-token').focus()");
        await client.send('Input.insertText', { text: token }, session);
        await read("document.querySelector('.unlock-card button').click()");
        await wait("document.querySelector('#workspace-home')");
        await read('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
        (samples[label]!.homeStart ??= []).push(performance.now() - start);
        const views = [
          ['activity', '#activity-center-title'], ['tasks', '#tasks-workspace-title'], ['inbox', '#inbox-list-title']
        ];
        for (let iteration = 0; iteration < 6; iteration++) {
          for (const [view, selector] of views) {
            await read("document.querySelector('#workspace-home').click()");
            await wait("document.querySelector('#home-workspace-title') || document.querySelector('#workspace-home[aria-current=page]')");
            const intentStart = performance.now();
            if (intentDwellMs) {
              await read(`document.querySelector('#workspace-${view}').focus()`);
              await delay(intentDwellMs);
            }
            const before = performance.now();
            await read(`document.querySelector('#workspace-${view}').click()`);
            await wait(`document.querySelector(${JSON.stringify(selector)})`);
            await read('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
            (samples[label]![`${view}.${iteration === 0 ? 'first' : 'warm'}`] ??= []).push(performance.now() - before);
            if (intentDwellMs) (samples[label]![`${view}.${iteration === 0 ? 'first' : 'warm'}.intentToReady`] ??= []).push(performance.now() - intentStart);
          }
        }
        resources[label]!.push(await read<number>(`performance.getEntriesByType('resource').filter(e => e.name.includes('/assets/') && e.name.endsWith('.js')).reduce((n,e) => n + (e.transferSize || 0), 0)`));
      } finally {
        page?.close(); app.dispose();
        if ('closeAllConnections' in server) server.closeAllConnections();
        await new Promise<void>((ok, fail) => server.close(error => error ? fail(error) : ok()));
      }
    }
  }
  const metrics = Object.fromEntries(Object.entries(samples).map(([label, values]) => [label,
    Object.fromEntries(Object.entries(values).map(([name, timings]) => [name, summary(timings)]))]));
  console.log(JSON.stringify({ format: 1, generatedAt: new Date().toISOString(), revisions: [process.env.ECHA_BENCH_BASELINE_LABEL ?? 'baseline', process.env.ECHA_BENCH_CANDIDATE_LABEL ?? 'candidate'],
    environment: { platform: process.platform, node: process.version, browser: browser.browserProduct,
      browserVersion: browser.browserVersion, cpu: cpus()[0]?.model, totalMemoryBytes: totalmem() },
    workload: { runs: 4, iterationsPerView: 6, tasks: 100, viewport: '1280x900', cacheDisabled: true, intentDwellMs },
    metrics, loadedJavaScriptTransferBytes: resources, notes: [
      'First is first navigation in each fresh page. Warm is subsequent navigation within the same page.',
      'Home start includes navigation, unlock and two animation frames. View timings include CDP round trips and two frames.',
      'When enabled, intent dwell focuses the navigation item before clicking. Intent-to-ready includes that dwell; view timings exclude it.',
      'Synthetic local fixture, one host, no physical-device or screen-reader measurement. Transfer bytes include all visited screens.'
    ] }, null, 2));
} finally {
  await browser?.close(); store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
