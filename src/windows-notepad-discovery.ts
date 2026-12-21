import { setTimeout as delay } from 'node:timers/promises';
import { WindowsUiaError, type WindowsUiaService } from './windows-uia.js';

/** Discovery is read-only. Limit retries to the native admission window and
 * never retry an action whose outcome could be uncertain. */
export async function discoverOwnedNotepad(service: Pick<WindowsUiaService, 'listWindows'>, project: string,
  signal: AbortSignal, wait: (ms: number, signal: AbortSignal) => Promise<unknown> =
    (ms, active) => delay(ms, undefined, { signal })): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt++) {
    signal.throwIfAborted();
    try {
      const result = await service.listWindows(project, signal);
      if (result.windows.length === 1) return;
    } catch (error) {
      if (!(error instanceof Error && error.message === 'FIXTURE_WINDOW_NOT_UNIQUE') &&
          !(error instanceof WindowsUiaError && error.code === 'WINDOWS_UIA_RATE_LIMITED')) throw error;
    }
    if (attempt < 11) await wait(2500, signal);
  }
  throw new Error('FIXTURE_DISCOVERY_EXHAUSTED');
}
