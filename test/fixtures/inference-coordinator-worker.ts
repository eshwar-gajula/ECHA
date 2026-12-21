import { LocalInferenceCoordinator } from '../../src/local-inference-coordinator.js';

const [path, mode] = process.argv.slice(2);
if (!path) throw new Error('Missing database');
const coordinator = new LocalInferenceCoordinator({ databasePath: path, leaseMs: mode === 'crash' ? 2000 : 30_000,
  waitTimeoutMs: mode === 'crash' ? 15_000 : 90_000, pollMs: 20 });
try {
  process.stderr.write('ready\n');
  const lease = await coordinator.acquire('shared-model');
  if (mode === 'crash') {
    // Flush the readiness message before simulating an abrupt process exit.
    await new Promise<void>((resolve, reject) => process.stdout.write('acquired\n', error => error ? reject(error) : resolve()));
    process.exit(0);
  }
  process.stdout.write('acquired\n');
  await new Promise<void>(resolve => process.stdin.once('data', () => resolve()));
  lease.assertOwned();
  lease.release();
} finally { coordinator.close(); }
