export type SpeechPlayer = { pause(): void };

/** Coordinates local audio elements without starting playback automatically. */
export function createSpeechPlaybackCoordinator() {
  let active: SpeechPlayer | null = null;
  let captureOwner: object | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => active !== null,
    start(player: SpeechPlayer) {
      if (captureOwner) { player.pause(); return; }
      if (active === player) return;
      const previous = active;
      active = player;
      previous?.pause();
      notify();
    },
    stopped(player: SpeechPlayer) {
      if (active !== player) return;
      active = null;
      notify();
    },
    interrupt() {
      if (!active) return false;
      const previous = active;
      active = null;
      previous.pause();
      notify();
      return true;
    },
    beginCapture(owner: object, options: { keepPlaying?: boolean } = {}) {
      if (captureOwner && captureOwner !== owner) return false;
      captureOwner = owner;
      if (options.keepPlaying) return true;
      const previous = active;
      active = null;
      previous?.pause();
      if (previous) notify();
      return true;
    },
    endCapture(owner: object) {
      if (captureOwner === owner) captureOwner = null;
    }
  };
}

export const localSpeechPlayback = createSpeechPlaybackCoordinator();
