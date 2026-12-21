/** Interpret a read-only process check. Fail closed if its result is unavailable. */
export function assertNotepadPreflight(result: { status: number | null; stdout: string; error?: Error }): void {
  if (result.error || result.status !== 0) throw new Error('FIXTURE_PROCESS_CHECK_FAILED');
  const state = result.stdout.trim();
  if (state === 'running') throw new Error('FIXTURE_NOTEPAD_ALREADY_RUNNING');
  if (state !== 'clear') throw new Error('FIXTURE_PROCESS_CHECK_FAILED');
}

/** A truncated window list cannot establish that opening a fixture is safe. */
export function assertNotepadWindowPreflight(result: {
  windows: ReadonlyArray<{ processName: string }>; truncated: boolean;
}): void {
  if (result.truncated) throw new Error('FIXTURE_PROCESS_CHECK_FAILED');
  if (result.windows.some(window => window.processName.toLowerCase() === 'notepad.exe')) {
    throw new Error('FIXTURE_NOTEPAD_ALREADY_RUNNING');
  }
}
