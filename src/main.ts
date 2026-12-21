import { startEchaTransport } from './elysia-transport.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.js';
import { Store } from './storage.js';
import { ModelRegistry, providersFromEnvironment, specialistModelRoutesFromEnvironment } from './models.js';
import { InferenceAdmission, localInferenceConcurrencyFromEnvironment } from './inference-admission.js';
import { ModelCatalogHistory } from './model-catalog-history.js';
import { Harness } from './harness.js';
import { mcpConfigurationFromEnvironment } from './mcp-config.js';
import { loadNativeWorkspaceAddon } from './native-workspace.js';
import { cleanupStaleCodexWorkspaceSnapshots } from './codex-workspace-snapshot.js';
import { createIsolatedCodexAppServerClientFactory, EchaCodexProfileError } from './codex-profile.js';
import { PersonalAgentBackgroundDaemonManager, nodePersonalAgentDaemonLauncher } from './personal-agent-background-daemon-manager.js';
import { discoverBrowserExecutable } from './browser-task.js';
import { remoteGatewayConfig, startRemoteWorkerGateway } from './remote-worker-gateway.js';
import { RemoteWorkers } from './remote-workers.js';
import { startRemoteLeaseMonitor } from './remote-lease-monitor.js';
import { LocalDiagnostics } from './local-diagnostics.js';
import { watchDesktopControl } from './desktop-control.js';
import { loadLocalAgentQualityReports } from './local-agent-quality-config.js';

let codexSnapshotCleanupReady = false;
try {
  const staleSnapshots = await cleanupStaleCodexWorkspaceSnapshots();
  codexSnapshotCleanupReady = staleSnapshots.failed === 0;
  if (staleSnapshots.removed > 0) console.log(`Removed ${staleSnapshots.removed} expired ECHA Codex snapshot${staleSnapshots.removed === 1 ? '' : 's'} from temporary storage`);
  if (staleSnapshots.failed > 0) console.error(`Could not remove ${staleSnapshots.failed} expired ECHA Codex snapshot${staleSnapshots.failed === 1 ? '' : 's'}; review temporary storage before enabling Codex`);
} catch {
  console.error('Could not verify expired ECHA Codex snapshots; Codex remains unavailable until cleanup succeeds');
}

let codexClientFactory: Awaited<ReturnType<typeof createIsolatedCodexAppServerClientFactory>>;
if (codexSnapshotCleanupReady && process.env.ECHA_CODEX_HOME) {
  try {
    codexClientFactory = await createIsolatedCodexAppServerClientFactory();
  } catch (error) {
    const reason = error instanceof EchaCodexProfileError ? error.code : 'ECHA_CODEX_PROFILE_INIT_FAILED';
    console.warn(`Codex task engine is unavailable (${reason})`);
  }
  if (!codexClientFactory) console.warn('Codex task engine is unavailable; profile authentication and the Windows sandbox must pass the security probe');
} else if (process.env.ECHA_CODEX_HOME) {
  console.warn('Codex task engine is unavailable because temporary workspace cleanup could not be verified');
}

const token = process.env.ECHA_API_TOKEN;
if (!token || token.length < 32) throw new Error('Set ECHA_API_TOKEN to a random secret of at least 32 characters');
const port = Number(process.env.ECHA_PORT ?? '8766');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid ECHA_PORT');
const databasePath = resolve(process.env.ECHA_DB_PATH ?? '.data/echa.db');
const store = new Store(databasePath);
const diagnostics = new LocalDiagnostics();
let catalogHistory: ModelCatalogHistory | undefined;
try { catalogHistory = new ModelCatalogHistory(`${databasePath}.model-catalog`); }
catch { console.warn('Model catalog history is unavailable; live model discovery remains enabled'); }
const registry = new ModelRegistry(providersFromEnvironment(process.env), fetch, {
  specialistModelRoutes: specialistModelRoutesFromEnvironment(process.env.ECHA_SPECIALIST_MODEL_ROUTES), diagnostics, catalogHistory,
  admission: new InferenceAdmission({ localConcurrency: localInferenceConcurrencyFromEnvironment(process.env.ECHA_LOCAL_INFERENCE_CONCURRENCY), waitTimeoutMs: 120_000 })
});
if (process.env.ECHA_LOCAL_AGENT_QUALITY_REPORT_PATHS) {
  try {
    registry.setLocalAgentQualityReports(await loadLocalAgentQualityReports(process.env.ECHA_LOCAL_AGENT_QUALITY_REPORT_PATHS));
  } catch {
    console.warn('Local agent quality reports were rejected; quality-based routing remains disabled');
  }
}
const nativeWorkspaceAddon = loadNativeWorkspaceAddon();
const browserExecutablePath = discoverBrowserExecutable();
if (!browserExecutablePath) console.warn('Isolated local browser tasks are unavailable; install Chrome or Edge or configure ECHA_BROWSER_PATH');
const workspaceRoot = resolve(process.env.ECHA_WORKSPACE_ROOT ?? resolve(process.cwd(), 'workspaces'));
const localSpeechModelDirectory = resolve(process.env.ECHA_LOCAL_SPEECH_MODEL_DIRECTORY ?? resolve('.data', 'echa-local-speech', 'transformers-cache',
  'onnx-community', 'whisper-tiny.en', '3a6d57ee9c665610614068e8592d8baee0188181'));
const localSpeechOutputModelDirectory = resolve(process.env.ECHA_LOCAL_SPEECH_OUTPUT_MODEL_DIRECTORY ?? resolve('.data', 'echa-local-speech', 'transformers-cache',
  'onnx-community', 'Kokoro-82M-v1.0-ONNX', '1939ad2a8e416c0acfeecc08a694d14ef25f2231'));
const harness = new Harness(store, registry, workspaceRoot, undefined, mcpConfigurationFromEnvironment(), nativeWorkspaceAddon, codexClientFactory, browserExecutablePath, diagnostics);
const currentEntry = fileURLToPath(import.meta.url);
const isTypeScriptSource = currentEntry.endsWith('.ts');
const daemonEntry = resolve(dirname(currentEntry), `background-daemon-main.${isTypeScriptSource ? 'ts' : 'js'}`);
const backgroundDaemonManager = new PersonalAgentBackgroundDaemonManager(store,
  nodePersonalAgentDaemonLauncher({ entryPath: daemonEntry, isTypeScriptSource, databasePath }));
const app = createApi(store, token, registry, resolve('web/dist'), harness, undefined, undefined, backgroundDaemonManager, localSpeechModelDirectory,
  localSpeechOutputModelDirectory, undefined, diagnostics);
const server = startEchaTransport(app.fetch, port);
const gatewayConfig = remoteGatewayConfig(process.env);
const gateway = gatewayConfig ? await startRemoteWorkerGateway(app, gatewayConfig) : undefined;
let stopRemoteLeaseMonitor: (() => void) | undefined;
{
  const { uncertainEffects, blockedTasks } = store.reconcileInterruptedExecution();
  stopRemoteLeaseMonitor = startRemoteLeaseMonitor(new RemoteWorkers(store), () => console.warn('Remote lease reconciliation failed'));
  console.log(`ECHA API listening on 127.0.0.1:${port}; ${uncertainEffects} uncertain effects and ${blockedTasks} interrupted tasks require review`);
  void backgroundDaemonManager.startIfEnabled().catch(error => {
    const code = error instanceof Error && /^[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : 'BACKGROUND_DAEMON_START_FAILED';
    console.warn(`Background daemon is unavailable (${code})`);
  });
}
let shuttingDown = false;
let stopDesktopControl: (() => void) | undefined;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  stopDesktopControl?.();
  stopRemoteLeaseMonitor?.();
  gateway?.close();
  void (async () => {
    const results = await Promise.allSettled([app.dispose(), server.stop()]);
    try { registry.dispose(); catalogHistory?.close(); store.close(); }
    catch { results.push({ status: 'rejected', reason: 'ECHA_STORAGE_CLOSE_FAILED' }); }
    if (results.some(result => result.status === 'rejected')) {
      console.error('ECHA runtime shutdown incomplete');
      process.exitCode = 1;
    } else console.log('ECHA runtime shutdown complete');
  })();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
if (process.env.ECHA_DESKTOP_CONTROL === '1') stopDesktopControl = watchDesktopControl(process.stdin, shutdown);
