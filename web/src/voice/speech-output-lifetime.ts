import type { SpeechPlayer } from './speech-playback';

type AudioResource = SpeechPlayer & { removeAttribute(name: string): void };
type OutputSession = { controller: AbortController; output: { dispose(): void } };

/** Release a generated answer's resources even when playback has already stopped. */
export function releaseSpeechOutput(resources: {
  session: OutputSession | null;
  player: AudioResource | null;
  url: string | null;
  stopped(player: SpeechPlayer): void;
  revoke(url: string): void;
}) {
  resources.session?.controller.abort();
  resources.session?.output.dispose();
  if (resources.player) {
    resources.stopped(resources.player);
    resources.player.pause();
    resources.player.removeAttribute('src');
  }
  if (resources.url) resources.revoke(resources.url);
}
