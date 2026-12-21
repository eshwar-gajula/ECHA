import type { RemoteWorkers } from './remote-workers.js';

/** The host owns this monitor and stops it before closing SQLite. */
export function startRemoteLeaseMonitor(workers: Pick<RemoteWorkers, 'reconcileExpired'>, onError: () => void = () => {}) {
  const tick = () => { try { workers.reconcileExpired(); } catch { onError(); } };
  tick();
  const timer = setInterval(tick, 5000);
  timer.unref();
  return () => clearInterval(timer);
}
