import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLocalProfile, profileLocalInference } from '../scripts/profile-local-inference.js';

const args = ['--run-local-inference', '--model', 'qwen:test'];

test('profiling requires consent, bounded workload and literal loopback before any request', async () => {
  assert.throws(() => parseLocalProfile([]), /CONSENT_REQUIRED/u);
  for (const origin of ['http://localhost:11434', 'https://127.0.0.1', 'http://example.com',
    'http://user:secret@127.0.0.1:11434', 'http://127.0.0.1:11434/api', 'http://127.0.0.1/?x=1']) {
    assert.throws(() => parseLocalProfile([...args, '--origin', origin]), /INVALID_LOCAL_PROFILE_ORIGIN/u);
  }
  for (const extra of [['--rounds', '4'], ['--concurrency', '3'], ['--timeout-ms', '0'], ['--model', 'other']]) {
    assert.throws(() => parseLocalProfile([...args, ...extra]), /INVALID_LOCAL_PROFILE_OPTIONS/u);
  }
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return Response.json({}); };
  await assert.rejects(profileLocalInference(parseLocalProfile(args), false, fetcher), /CONSENT_REQUIRED/u);
  await assert.rejects(profileLocalInference({ ...parseLocalProfile(args), origin: 'http://example.com' }, true, fetcher));
  assert.equal(calls, 0);
});

test('mixed workload respects admission limits and records only bounded numeric server metadata', async () => {
  let active = 0, peak = 0, calls = 0;
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'http://127.0.0.1:11434/api/chat');
    assert.equal(init?.redirect, 'error');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.options.num_predict, 16);
    assert.equal(body.stream, false);
    calls++; active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 12));
    active--;
    return Response.json({ done: true, message: { content: 'sensitive generated content' }, total_duration: 1000,
      eval_count: 4, privateMetadata: 'do-not-record', load_duration: -1 });
  };
  const report = await profileLocalInference(parseLocalProfile([...args, '--rounds', '2', '--concurrency', '2']), true, fetcher);
  assert.equal(calls, 8); assert.equal(peak, 2); assert.equal(active, 0);
  assert.equal(report.transport, 'injected');
  assert.equal(report.metrics.interactive?.queue.count, 4);
  assert.equal(report.metrics.background?.request.count, 4);
  assert.deepEqual(report.samples[0]?.server, { total_duration: 1000, eval_count: 4 });
  assert.equal(report.nvidia.successfulSamples, 0);
  assert.ok(report.nvidia.unavailableSamples >= 1);
  assert.doesNotMatch(JSON.stringify(report), /sensitive generated content|do-not-record|qwen:test/u);
});

test('malformed, oversized and failed responses fail without leaking response content', async () => {
  for (const response of [() => new Response('private', { status: 500 }), () => Response.json({ done: false }),
    () => new Response('x'.repeat(256_001))]) {
    await assert.rejects(profileLocalInference(parseLocalProfile(args), true, (async () => response()) as typeof fetch), /LOCAL_PROFILE_/u);
  }
});
