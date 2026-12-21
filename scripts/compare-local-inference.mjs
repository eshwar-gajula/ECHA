import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const invalid = () => { throw new Error('INVALID_LOCAL_PROFILE_REPORT'); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const integer = value => number(value) && Number.isSafeInteger(value);

/** Project only the fields needed for comparison. Reports may contain private extra fields. */
export function validateLocalProfile(report) {
  if (!object(report) || report.schemaVersion !== 1 || !['live-loopback', 'injected'].includes(report.transport) ||
      !object(report.workload) || !object(report.host) || !object(report.client) || !object(report.metrics)) invalid();
  const w = report.workload, h = report.host, c = report.client;
  if (typeof w.modelSha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(w.modelSha256) ||
      !integer(w.rounds) || w.rounds < 1 || w.rounds > 3 || w.requestsPerRound !== 4 ||
      !integer(w.concurrency) || w.concurrency < 1 || w.concurrency > 2 ||
      w.contextTokens !== 2048 || w.outputTokenLimit !== 16 ||
      typeof h.platform !== 'string' || !/^[a-z0-9_-]{1,40}$/iu.test(h.platform) ||
      typeof h.architecture !== 'string' || !/^[a-z0-9_-]{1,40}$/iu.test(h.architecture) ||
      typeof h.node !== 'string' || !/^v\d+\.\d+\.\d+$/u.test(h.node) ||
      !integer(h.logicalCpus) || h.logicalCpus < 1 || !integer(h.totalMemoryBytes) || h.totalMemoryBytes < 1 ||
      !['elapsedMs', 'userCpuMicroseconds', 'systemCpuMicroseconds', 'peakSampledRssBytes',
        'eventLoopDelayP95Ms', 'eventLoopDelayMaxMs'].every(key => number(c[key]))) invalid();
  const metrics = {};
  for (const priority of ['interactive', 'background']) {
    if (!object(report.metrics[priority])) invalid();
    for (const kind of ['queue', 'request']) {
      const d = report.metrics[priority][kind];
      if (!object(d) || d.count !== w.rounds * 2 ||
          !['minMs', 'p50Ms', 'p95Ms', 'maxMs'].every(key => number(d[key])) ||
          d.minMs > d.p50Ms || d.p50Ms > d.p95Ms || d.p95Ms > d.maxMs) invalid();
      metrics[priority + '.' + kind + '.p50Ms'] = d.p50Ms;
      metrics[priority + '.' + kind + '.p95Ms'] = d.p95Ms;
    }
  }
  for (const key of ['elapsedMs', 'userCpuMicroseconds', 'systemCpuMicroseconds', 'peakSampledRssBytes',
    'eventLoopDelayP95Ms', 'eventLoopDelayMaxMs']) metrics['client.' + key] = c[key];
  return { transport: report.transport, workload: {
    modelSha256: w.modelSha256, rounds: w.rounds, requestsPerRound: w.requestsPerRound,
    concurrency: w.concurrency, contextTokens: w.contextTokens, outputTokenLimit: w.outputTokenLimit
  }, host: { platform: h.platform, architecture: h.architecture, node: h.node,
    logicalCpus: h.logicalCpus, totalMemoryBytes: h.totalMemoryBytes }, metrics };
}

/** Descriptive comparisons only. Matching metadata cannot establish equivalent hardware or load. */
export function compareLocalInference(baseline, candidate) {
  const a = validateLocalProfile(baseline), b = validateLocalProfile(candidate);
  if (a.transport !== b.transport || JSON.stringify(a.workload) !== JSON.stringify(b.workload))
    throw new Error('INCOMPATIBLE_LOCAL_PROFILE_WORKLOAD');
  const metrics = {};
  for (const [name, value] of Object.entries(a.metrics)) {
    const next = b.metrics[name];
    metrics[name] = { baseline: value, candidate: next, delta: next - value,
      percent: value === 0 ? null : (next - value) / value * 100 };
  }
  const warnings = ['Hardware, system load, model residency and thermal conditions require independent verification.',
    'CPU, RSS and event-loop delay describe the profiler client. GPU and VRAM are unmeasured.'];
  if (JSON.stringify(a.host) !== JSON.stringify(b.host)) warnings.push('Host metadata differs.');
  if (a.transport === 'injected') warnings.push('Injected transport is test evidence only.');
  return { schemaVersion: 1, comparability: 'unverified', transport: a.transport, metrics, warnings };
}

async function readReport(path) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    const limit = 1024 * 1024;
    if (!info.isFile() || info.size > limit) invalid();
    const bytes = Buffer.alloc(limit + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > limit) invalid();
    return JSON.parse(bytes.subarray(0, offset).toString('utf8'));
  } finally { await file.close(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2 || args.some(arg => !arg || arg.startsWith('--'))) throw new Error('USAGE');
    const reports = await Promise.all(args.map(readReport));
    process.stdout.write(JSON.stringify(compareLocalInference(...reports), null, 2) + '\n');
  } catch (error) {
    const code = error instanceof Error && ['USAGE', 'INVALID_LOCAL_PROFILE_REPORT', 'INCOMPATIBLE_LOCAL_PROFILE_WORKLOAD'].includes(error.message)
      ? error.message : 'INVALID_LOCAL_PROFILE_REPORT';
    process.stderr.write(code + '\n');
    process.exitCode = 1;
  }
}
