import { appendFileSync } from 'node:fs';
import { Store } from '../../src/storage.js';

const databasePath = process.env.ECHA_CRASH_TEST_DATABASE;
const instanceId = process.env.ECHA_CRASH_TEST_INSTANCE;
const projectId = process.env.ECHA_CRASH_TEST_PROJECT;
const taskId = process.env.ECHA_CRASH_TEST_TASK;
const externalPath = process.env.ECHA_CRASH_TEST_EXTERNAL_FILE;

if (!databasePath || !instanceId || !projectId || !taskId || !externalPath) throw new Error('CRASH_TEST_CONFIGURATION_MISSING');

const store = new Store(databasePath);
if (!store.tryAcquirePersonalAgentDaemon(instanceId, process.pid)) throw new Error('CRASH_TEST_DAEMON_LEASE_DENIED');
const lease = store.claimTaskRunLease(projectId, taskId, { background: true, backgroundInstanceId: instanceId });
if (!lease) throw new Error('CRASH_TEST_TASK_CLAIM_DENIED');
const effect = store.claimToolEffect(projectId, taskId, 'fixture.externalWrite', 'd'.repeat(64), 'real-child-crash-effect');
if (effect.state !== 'pending') throw new Error('CRASH_TEST_EFFECT_NOT_PENDING');
if (!store.claimToolEffectOutboxDispatch(effect.id, 'detached-crash-test-worker')) throw new Error('CRASH_TEST_OUTBOX_CLAIM_DENIED');
appendFileSync(externalPath, 'executed\n', 'utf8');

setInterval(() => {
  if (!store.heartbeatPersonalAgentDaemon(instanceId)) process.exit(3);
}, 1_000);
