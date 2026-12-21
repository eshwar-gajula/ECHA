import type { WorkspaceSnapshot, WorkspaceSnapshotKind } from './workspace-snapshot.js';

/** Check that build and test receipts describe the same stable source state. */
export async function verifyStableWorkspaceEvidence(buildFingerprint: string, testFingerprint: string,
  capture: (kind: WorkspaceSnapshotKind) => Promise<WorkspaceSnapshot>, signal: AbortSignal): Promise<boolean> {
  const read = async (kind: WorkspaceSnapshotKind) => {
    signal.throwIfAborted();
    const snapshot = await capture(kind);
    signal.throwIfAborted();
    return snapshot;
  };
  const build = await read('typescript');
  if (build.truncated || !build.count || build.fingerprint !== buildFingerprint) return false;
  const test = await read('node-tests');
  if (test.truncated || !test.count || test.fingerprint !== testFingerprint) return false;

  // The runners capture different file sets, but both include .ts, .tsx, .mts and
  // .cts files. Require the same membership and contents for that shared set.
  // Comparing only paths present in both misses files added or removed between
  // traversals, allowing receipts from different source trees to be combined.
  for (const [path, text] of Object.entries(build.files)) {
    if (/\.(?:ts|tsx|mts|cts)$/iu.test(path) && (!Object.hasOwn(test.files, path) || test.files[path] !== text)) return false;
  }
  for (const path of Object.keys(test.files)) {
    if (/\.(?:ts|tsx|mts|cts)$/iu.test(path) && !Object.hasOwn(build.files, path)) return false;
  }
  // Check both snapshots again to catch changes made during either traversal.
  const buildAgain = await read('typescript');
  if (buildAgain.truncated || buildAgain.fingerprint !== build.fingerprint) return false;
  const testAgain = await read('node-tests');
  return !testAgain.truncated && testAgain.fingerprint === test.fingerprint;
}
