import { LocalInferenceCoordinator } from '../../src/local-inference-coordinator.js';

const [path, mode] = process.argv.slice(2);
if (!path) throw new Error('Missing database');
const coordinator = new LocalInferenceCoordinator({ databasePath: path, leaseMs: 600, waitTimeoutMs: 5000, pollMs: 20 });
try {
  process.stderr.write('ready\n');
  const lease = await coordinator.acquire('shared-model');
  process.stdout.write('acquired\n');
  if (mode === 'crash') process.exit(0);
  await new Promise<void>(resolve => process.stdin.once('data', () => resolve()));
  lease.assertOwned();
  lease.release();
} finally { coordinator.close(); }
