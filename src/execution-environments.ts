import type { RemoteCapability } from './remote-numeric-stats.js';

export type ExecutionEnvironment = 'local-workspace' | 'isolated-process' | 'restricted-filesystem' |
  'container' | 'remote-worker' | 'virtual-machine' | 'browser-session';
export type ExecutionOperation = 'workspace-read' | 'node-tests' | RemoteCapability | 'browser-read';
export type EnvironmentCapability = {
  id: ExecutionEnvironment; available: boolean; operations: readonly ExecutionOperation[]; reason: string;
};

/** Resolve only implemented boundaries. Availability is supplied by the runtime, never by model output. */
export function executionEnvironments(runtime: { workspace: boolean; native: boolean; browser: boolean; container: boolean; remote: boolean;
  remoteCapabilities?: readonly RemoteCapability[] }): EnvironmentCapability[] {
  const remote = runtime.remote ? [...new Set(runtime.remoteCapabilities ?? ['text-summary' as const])] : [];
  return [
    { id: 'local-workspace', available: runtime.workspace, operations: runtime.workspace ? ['workspace-read'] : [], reason: runtime.workspace ? 'Authorized task workspace' : 'No task workspace authorized' },
    { id: 'restricted-filesystem', available: runtime.workspace && runtime.native, operations: runtime.workspace && runtime.native ? ['workspace-read'] : [], reason: runtime.native ? 'Native scoped file access' : 'Native file boundary unavailable' },
    { id: 'isolated-process', available: false, operations: [], reason: 'General isolated process execution is not configured' },
    { id: 'container', available: runtime.workspace && runtime.native && runtime.container, operations: runtime.workspace && runtime.native && runtime.container ? ['node-tests'] : [], reason: runtime.container ? 'Pinned local Node test container' : 'Pinned local container unavailable' },
    { id: 'remote-worker', available: remote.length > 0, operations: remote,
      reason: remote.length ? 'Recently connected project workers: ' + remote.join(', ') : 'No recently connected project worker' },
    { id: 'virtual-machine', available: false, operations: [], reason: 'Virtual machine integration is not configured' },
    { id: 'browser-session', available: runtime.browser, operations: runtime.browser ? ['browser-read'] : [], reason: runtime.browser ? 'Isolated loopback browser session' : 'Browser runtime unavailable' }
  ];
}

export function selectExecutionEnvironment(environments: readonly EnvironmentCapability[], operation: ExecutionOperation,
  requested?: ExecutionEnvironment): ExecutionEnvironment {
  const selected = requested ? environments.find(item => item.id === requested) :
    environments.find(item => item.available && item.operations.includes(operation));
  if (!selected?.available || !selected.operations.includes(operation)) throw new Error('EXECUTION_ENVIRONMENT_MISMATCH');
  return selected.id;
}
