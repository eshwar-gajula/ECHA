import assert from 'node:assert/strict';
import { test } from 'node:test';
import { monitorNvidia, parseNvidiaReadings, summarizeNvidiaSamples } from '../scripts/nvidia-telemetry.js';

test('NVIDIA CSV preserves missing fields and separates devices and raw clock reasons', () => {
  const devices = parseNvidiaReadings('0, 42, 4096, 1200, 67.50, 0x0000000000000001\n1, N/A, 8192, [N/A], [Not Supported], N/A');
  assert.deepEqual(devices[0], { index: 0, utilizationPercent: 42, memoryTotalMiB: 4096,
    memoryUsedMiB: 1200, temperatureC: 67.5, activeClockReasons: '0x0000000000000001' });
  assert.equal(devices[1]?.temperatureC, null);
  const summary = summarizeNvidiaSamples([{ state: 'available', devices }, { state: 'unavailable' },
    { state: 'available', devices: [{ ...devices[0]!, utilizationPercent: 80, memoryUsedMiB: 1500 }] }]);
  assert.equal(summary.successfulSamples, 2); assert.equal(summary.unavailableSamples, 1);
  assert.equal(summary.devices[0]?.peakUtilizationPercent, 80); assert.equal(summary.devices[0]?.peakMemoryUsedMiB, 1500);
  assert.equal(summary.devices[1]?.peakTemperatureC, null);
});

test('NVIDIA CSV rejects malformed, duplicate, impossible and oversized values', () => {
  for (const csv of ['', '0,101,4096,0,50,0x1', '0,1,2,3,50,0x1', '0,1,2,1,50,secret',
    '0,1,2,1,50,0x1\n0,1,2,1,50,0x1', '0,1,2,1,50,0x1,extra', 'x'.repeat(16_385)]) {
    assert.throws(() => parseNvidiaReadings(csv), /INVALID_NVIDIA_TELEMETRY/u);
  }
});

test('monitor stops after a pending sample and reports driver failures without throwing', async () => {
  let release!: () => void, calls = 0;
  const monitor = monitorNvidia(async () => { calls++; await new Promise<void>(resolve => { release = resolve; }); throw new Error('driver failure'); }, 100);
  await Promise.resolve();
  const result = monitor.stop(); release();
  assert.deepEqual(await result, { successfulSamples: 0, unavailableSamples: 1, devices: [] });
  assert.equal(calls, 1);
  assert.throws(() => monitorNvidia(undefined, 1), /INVALID_NVIDIA_INTERVAL/u);
});
