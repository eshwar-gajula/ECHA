import { run } from 'node:test';
import { access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePhaseTestArgs, phaseNames, phaseTests } from './phase-test-manifest.mjs';
import { phaseFailureLocation } from './phase-test-evidence.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  const { phase, execute, timeoutMs } = parsePhaseTestArgs(process.argv.slice(2));
  if (phase === undefined) {
    if (execute) throw new Error('PHASE_REQUIRED');
    console.log(JSON.stringify(phaseNames.map((name, id) => ({ phase: id, name, files: phaseTests[id] })), null, 2));
    return;
  }
  const files = phaseTests[phase].map(name => resolve(root, 'test', name + '.test.ts'));
  await Promise.all(files.map(path => access(path)));
  if (!execute) {
    console.log(JSON.stringify({ phase, name: phaseNames[phase], files: phaseTests[phase], executed: false }, null, 2));
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const interrupt = () => controller.abort();
  process.once('SIGINT', interrupt);
  let summary;
  const failures = [];
  let failureCount = 0;
  try {
    const events = run({ files, cwd: root, concurrency: 1, execArgv: ['--import', 'tsx'], signal: controller.signal });
    for await (const event of events) {
      if (event.type === 'test:summary' && !event.data.file) summary = event.data;
      const failure = phaseFailureLocation(event, root, phaseTests[phase]);
      if (failure) {
        failureCount++;
        if (failures.length < 50) failures.push(failure);
      }
    }
  } finally { clearTimeout(timer); process.removeListener('SIGINT', interrupt); }
  console.log(JSON.stringify({ phase, name: phaseNames[phase], files: phaseTests[phase], executed: true,
    environment: { node: process.versions.node, platform: process.platform, arch: process.arch },
    failures: { count: failureCount, locations: failures, truncated: failureCount > failures.length },
    cancelled: controller.signal.aborted, summary: summary ? { counts: summary.counts, durationMs: summary.duration_ms, success: summary.success } : null,
    phaseGateVerified: false }, null, 2));
  if (controller.signal.aborted || !summary?.success) process.exitCode = 1;
}

main().catch(error => {
  const code = error instanceof Error && /^(?:[A-Z_]+)$/u.test(error.message) ? error.message : 'PHASE_TEST_RUN_FAILED';
  console.error(code); process.exitCode = 1;
});
