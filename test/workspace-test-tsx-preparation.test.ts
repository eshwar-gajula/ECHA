import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareWorkspaceTestTsxBounded } from '../src/workspace-test-tsx-preparation.js';

const signal = new AbortController().signal;

test('worker returns deterministic compiler-bound receipts for exact inputs', async () => {
  const source = '/** @jsx h */\nconst h = (tag: string) => tag; export const View = () => <div/>;';
  const first = await prepareWorkspaceTestTsxBounded({ 'view.tsx': source, 'other.js': '' }, signal);
  const reordered = await prepareWorkspaceTestTsxBounded({ 'other.js': '', 'view.tsx': source }, signal);
  const changed = await prepareWorkspaceTestTsxBounded({ 'view.tsx': source.replace('div', 'span'), 'other.js': '' }, signal);
  assert.match(first.compilerVersion, /^\d+\.\d+\.\d+/u);
  assert.match(first.fingerprint, /^[a-f0-9]{64}$/u);
  assert.equal(first.fingerprint, reordered.fingerprint);
  assert.notEqual(first.fingerprint, changed.fingerprint);
  assert.match(first.files['view.tsx.mjs']!, /h\("div"/u);
});

test('worker rejects invalid inputs, unsupported JSX, timeout and cancellation', async () => {
  await assert.rejects(prepareWorkspaceTestTsxBounded({ 'view.tsx': 'const x = <div/>;' }, signal), /TEST_TSX_FACTORY_REQUIRED/u);
  await assert.rejects(prepareWorkspaceTestTsxBounded({ '../outside.ts': '' }, signal), /INVALID_TEST_SNAPSHOT/u);
  await assert.rejects(prepareWorkspaceTestTsxBounded({}, signal, 0), /INVALID_TEST_TSX_TIMEOUT/u);
  await assert.rejects(prepareWorkspaceTestTsxBounded({ 'a.ts': '' }, signal, 1), /TIMEOUT/u);
  const controller = new AbortController();
  const pending = prepareWorkspaceTestTsxBounded({ 'a.ts': '' }, controller.signal);
  controller.abort(new Error('fixture cancelled'));
  await assert.rejects(pending, /fixture cancelled/u);
  await assert.rejects(prepareWorkspaceTestTsxBounded({}, controller.signal), /fixture cancelled/u);
});

test('concurrent preparations are bounded and released after cancellation', async () => {
  const controller = new AbortController();
  const first = prepareWorkspaceTestTsxBounded({}, controller.signal);
  const second = prepareWorkspaceTestTsxBounded({}, controller.signal);
  const third = prepareWorkspaceTestTsxBounded({}, signal);
  await assert.rejects(third, /BUSY/u);
  controller.abort(new Error('stop'));
  await Promise.all([assert.rejects(first, /stop/u), assert.rejects(second, /stop/u)]);
  assert.match((await prepareWorkspaceTestTsxBounded({}, signal)).fingerprint, /^[a-f0-9]{64}$/u);
});
