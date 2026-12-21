/** Stop only the browser launched with this smoke run's unique profile. On
 * Windows the launcher can exit before Edge's browser and renderer processes.
 * Always run the exact executable/profile cleanup, even after launcher exit. */
export async function cleanupSmokeBrowser({ platform = process.platform, child, profile, executable,
  terminateProfile, closeBrowser = async () => {} }) {
  try { await closeBrowser(); } catch { /* Browser may have disconnected already. */ }
  if (platform === 'win32') {
    // The helper checks executable, full profile argument and process creation
    // time before terminating matching process trees. Never broaden the filter.
    await terminateProfile(profile, executable);
  } else if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
  }
}
