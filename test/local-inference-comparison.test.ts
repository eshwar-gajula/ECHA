import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { profileLocalInference, parseLocalProfile } from '../scripts/profile-local-inference.js';
import { compareLocalInference, validateLocalProfile } from '../scripts/compare-local-inference.mjs';

async function fixture() {
  const fetcher: typeof fetch = async () => Response.json({ done: true, message: { content: 'private response' }, eval_count: 4 });
  return profileLocalInference(parseLocalProfile(['--run-local-inference', '--model', 'test:model']), true, fetcher);
}

test('compares actual profiler output without exposing additional private fields', async () => {
  const baseline = await fixture();
  const candidate = structuredClone(baseline);
  candidate.client.elapsedMs = baseline.client.elapsedMs + 10;
  Object.assign(candidate, { privatePrompt: 'private prompt' });
  const result = compareLocalInference(baseline, candidate);
  assert.equal(result.comparability, 'unverified');
  assert.equal(result.transport, 'injected');
  assert.equal(result.metrics['client.elapsedMs'].delta, 10);
  assert.ok(result.warnings.some((warning: string) => warning.includes('test evidence')));
  assert.doesNotMatch(JSON.stringify(result), /private prompt|private response|test:model/u);
  assert.equal(validateLocalProfile(baseline).workload.rounds, 1);
});

test('rejects incompatible workloads and inconsistent or nonfinite measurements', async () => {
  const baseline = await fixture();
  const other = structuredClone(baseline);
  other.workload.concurrency = 2;
  assert.throws(() => compareLocalInference(baseline, other), /INCOMPATIBLE_LOCAL_PROFILE_WORKLOAD/u);
  for (const change of [
    (r: typeof baseline) => { r.client.elapsedMs = NaN; },
    (r: typeof baseline) => { r.metrics.interactive!.request.count = 99; },
    (r: typeof baseline) => { r.metrics.background!.queue.p95Ms = -1; },
    (r: typeof baseline) => { r.workload.modelSha256 = 'invalid'; }
  ]) {
    const invalid = structuredClone(baseline);
    change(invalid);
    assert.throws(() => validateLocalProfile(invalid), /INVALID_LOCAL_PROFILE_REPORT/u);
  }
  const differentHost = structuredClone(baseline);
  differentHost.host.logicalCpus++;
  assert.ok(compareLocalInference(baseline, differentHost).warnings.includes('Host metadata differs.'));
});

test('CLI bounds file input and never prints paths or report contents on failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'echa-profile-comparison-'));
  try {
    const good = join(dir, 'good.json'), bad = join(dir, 'private.json');
    await writeFile(good, JSON.stringify(await fixture()));
    await writeFile(bad, 'private contents'.repeat(100_000));
    const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/compare-local-inference.mjs', ...args], { encoding: 'utf8' });
    const success = run(good, good);
    assert.equal(success.status, 0);
    assert.equal(JSON.parse(success.stdout).comparability, 'unverified');
    const failure = run(good, bad);
    assert.equal(failure.status, 1);
    assert.equal(failure.stderr.trim(), 'INVALID_LOCAL_PROFILE_REPORT');
    assert.doesNotMatch(failure.stderr, /private|echa-profile-comparison/u);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
