/** A capture-local, one-shot decision. Only a detected speech segment can
 * finish an opted-in turn. Disposal fences callbacks from old captures. */
export function createSpokenTurnBoundary(enabled: boolean) {
  let live = true;
  let speechStarted = false;
  return {
    speechStarted() {
      if (live) speechStarted = true;
    },
    segmentEnded(): boolean {
      if (!live || !enabled || !speechStarted) return false;
      live = false;
      return true;
    },
    dispose() { live = false; speechStarted = false; }
  };
}
