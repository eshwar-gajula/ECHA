import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const fields = 'index,utilization.gpu,memory.total,memory.used,temperature.gpu,clocks_event_reasons.active';
export type NvidiaReading = { index: number; utilizationPercent: number | null; memoryTotalMiB: number | null;
  memoryUsedMiB: number | null; temperatureC: number | null; activeClockReasons: string | null };
export type NvidiaSample = { state: 'available'; devices: NvidiaReading[] } | { state: 'unavailable' };

/** NVIDIA CSV has one row per device. Unsupported fields are reported as N/A. */
export function parseNvidiaReadings(csv: string): NvidiaReading[] {
  if (Buffer.byteLength(csv, 'utf8') > 16_384) throw new Error('INVALID_NVIDIA_TELEMETRY');
  const lines = csv.trim().split(/\r?\n/u);
  if (!lines.length || lines.length > 16) throw new Error('INVALID_NVIDIA_TELEMETRY');
  const indices = new Set<number>();
  return lines.map(line => {
    const parts = line.split(',').map(part => part.trim());
    if (parts.length !== 6 || !/^\d{1,2}$/u.test(parts[0]!)) throw new Error('INVALID_NVIDIA_TELEMETRY');
    const index = Number(parts[0]);
    if (indices.has(index)) throw new Error('INVALID_NVIDIA_TELEMETRY');
    indices.add(index);
    function number(value: string, max: number): number | null {
      if (value === 'N/A' || value === '[N/A]' || value === '[Not Supported]') return null;
      if (!/^\d{1,9}(?:\.\d{1,3})?$/u.test(value)) throw new Error('INVALID_NVIDIA_TELEMETRY');
      const n = Number(value);
      if (n > max) throw new Error('INVALID_NVIDIA_TELEMETRY');
      return n;
    }
    const utilizationPercent = number(parts[1]!, 100), memoryTotalMiB = number(parts[2]!, 10_000_000);
    const memoryUsedMiB = number(parts[3]!, 10_000_000), temperatureC = number(parts[4]!, 200);
    if (memoryTotalMiB !== null && memoryUsedMiB !== null && memoryUsedMiB > memoryTotalMiB) throw new Error('INVALID_NVIDIA_TELEMETRY');
    const reason = parts[5]!;
    if (!/^(?:0x[a-fA-F0-9]{1,16}|N\/A|\[N\/A\]|\[Not Supported\])$/u.test(reason)) throw new Error('INVALID_NVIDIA_TELEMETRY');
    return { index, utilizationPercent, memoryTotalMiB, memoryUsedMiB, temperatureC,
      activeClockReasons: reason.startsWith('0x') ? reason.toLowerCase() : null };
  });
}

/** Use a fixed driver location, never a workspace executable or a shell. */
export async function sampleNvidiaTelemetry(): Promise<NvidiaSample> {
  const candidates = process.platform === 'win32'
    ? [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'nvidia-smi.exe'),
      join(process.env.ProgramW6432 ?? 'C:\\Program Files', 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')]
    : ['/usr/bin/nvidia-smi'];
  const executable = candidates.find(existsSync);
  if (!executable) return { state: 'unavailable' };
  try {
    const { stdout } = await execute(executable, [`--query-gpu=${fields}`, '--format=csv,noheader,nounits'],
      { timeout: 2000, maxBuffer: 16_384, windowsHide: true, encoding: 'utf8' });
    return { state: 'available', devices: parseNvidiaReadings(stdout) };
  } catch { return { state: 'unavailable' }; }
}

/** Summaries are sampled device-wide observations, including other applications. */
export function summarizeNvidiaSamples(samples: readonly NvidiaSample[]) {
  const devices = new Map<number, NvidiaReading[]>();
  for (const sample of samples) if (sample.state === 'available') for (const device of sample.devices) {
    const readings = devices.get(device.index) ?? []; readings.push(device); devices.set(device.index, readings);
  }
  const peak = (values: Array<number | null>) => {
    const valid = values.filter((value): value is number => value !== null);
    return valid.length ? Math.max(...valid) : null;
  };
  return { successfulSamples: samples.filter(sample => sample.state === 'available').length,
    unavailableSamples: samples.filter(sample => sample.state === 'unavailable').length,
    devices: [...devices.entries()].sort(([a], [b]) => a - b).map(([index, readings]) => ({
      index, samples: readings.length, memoryTotalMiB: readings.at(-1)!.memoryTotalMiB,
      peakUtilizationPercent: peak(readings.map(r => r.utilizationPercent)),
      peakMemoryUsedMiB: peak(readings.map(r => r.memoryUsedMiB)), peakTemperatureC: peak(readings.map(r => r.temperatureC)),
      observedClockReasons: [...new Set(readings.flatMap(r => r.activeClockReasons === null ? [] : [r.activeClockReasons]))]
    })) };
}

/** Poll serially so a slow driver query cannot accumulate child processes. */
export function monitorNvidia(sample: () => Promise<NvidiaSample> = sampleNvidiaTelemetry, intervalMs = 1000) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 100 || intervalMs > 60_000) throw new Error('INVALID_NVIDIA_INTERVAL');
  const samples: NvidiaSample[] = [];
  let stopped = false, pending: Promise<void> | undefined;
  const capture = () => {
    if (stopped || pending || samples.length >= 512) return;
    pending = Promise.resolve().then(sample).catch((): NvidiaSample => ({ state: 'unavailable' }))
      .then(value => { samples.push(value); }).finally(() => { pending = undefined; });
  };
  capture();
  const timer = setInterval(capture, intervalMs);
  timer.unref();
  return { async stop() {
    stopped = true; clearInterval(timer);
    await pending;
    return summarizeNvidiaSamples(samples);
  } };
}
