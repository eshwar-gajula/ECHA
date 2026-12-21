import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { LocalDiagnostics } from '../src/local-diagnostics.js';
import { ProcessResourceSampler, type ResourceReader } from '../src/process-resource-sample.js';
import { diagnosticSnapshotSchema } from '../src/privacy-contracts.js';

test('resource measurements are opt-in, reset on clear, and satisfy the API contract', () => {
  let time = 10, cpuCalls = 0, memoryCalls = 0;
  const reader: ResourceReader = {
    now: () => time,
    cpu: ((previous?: { user: number; system: number }) => {
      cpuCalls++; return previous ? { user: 4500, system: 1500 } : { user: 100, system: 50 };
    }) as ResourceReader['cpu'],
    memory: (() => { memoryCalls++; return { rss: 1000, heapUsed: 400, external: 200, heapTotal: 500, arrayBuffers: 20 }; }) as ResourceReader['memory'],
    loop: (() => ({ idle: 5, active: 5, utilization: 0.5 })) as ResourceReader['loop']
  };
  const diagnostics = new LocalDiagnostics(10, new ProcessResourceSampler(reader));
  assert.equal(diagnostics.snapshot().processResources, undefined);
  assert.equal(cpuCalls + memoryCalls, 0);
  diagnostics.setEnabled(true); time = 110;
  const snapshot = diagnostics.snapshot();
  assert.deepEqual(snapshot.processResources, { elapsedMs: 100, cpuUserMs: 5, cpuSystemMs: 2, rssBytes: 1000,
    heapUsedBytes: 400, externalBytes: 200, eventLoopUtilization: 0.5 });
  assert.equal(Value.Check(diagnosticSnapshotSchema, snapshot), true);
  diagnostics.clear(); time = 115;
  assert.equal(diagnostics.snapshot().processResources?.elapsedMs, 5);
  diagnostics.setEnabled(false);
  assert.equal(diagnostics.snapshot().processResources, undefined);
  assert.equal(cpuCalls, 4); assert.equal(memoryCalls, 2);
});

test('invalid process readings are withheld and real readings are bounded', () => {
  const sampler = new ProcessResourceSampler({ now: () => NaN, cpu: process.cpuUsage, memory: process.memoryUsage,
    loop: (first?, second?) => performance.eventLoopUtilization(first, second) });
  sampler.reset(true);
  assert.equal(sampler.sample(), undefined);
  const diagnostics = new LocalDiagnostics(); diagnostics.setEnabled(true);
  const sample = diagnostics.snapshot().processResources;
  assert.ok(sample && sample.rssBytes > 0 && sample.eventLoopUtilization >= 0 && sample.eventLoopUtilization <= 1);
  assert.equal(Value.Check(diagnosticSnapshotSchema, diagnostics.snapshot()), true);
});
