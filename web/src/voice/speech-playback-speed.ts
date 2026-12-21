export const SPEECH_PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
export type SpeechPlaybackSpeed = typeof SPEECH_PLAYBACK_SPEEDS[number];

/** Only expose speeds supported by the speech controls. */
export function speechPlaybackSpeed(value: string | number): SpeechPlaybackSpeed | null {
  if (typeof value === 'string' && !/^(?:0\.75|1|1\.25|1\.5|2)$/u.test(value)) return null;
  const rate = Number(value);
  return SPEECH_PLAYBACK_SPEEDS.find(speed => speed === rate) ?? null;
}

export function applySpeechPlaybackSpeed(player: Pick<HTMLMediaElement, 'playbackRate' | 'defaultPlaybackRate' | 'preservesPitch'>,
  speed: SpeechPlaybackSpeed) {
  player.preservesPitch = true;
  player.defaultPlaybackRate = speed;
  player.playbackRate = speed;
}
