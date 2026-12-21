import type { Readable } from 'node:stream';

/** The private launcher pipe accepts a single shutdown request, never commands. */
export function watchDesktopControl(input: Readable, shutdown: () => void): () => void {
  const onData = (chunk: Buffer | string) => {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    if (bytes.includes(0x51)) finish();
  };
  const finish = () => {
    dispose();
    shutdown();
  };
  const dispose = () => {
    input.off('data', onData);
    input.off('end', finish);
    input.off('error', finish);
    input.destroy();
  };
  input.on('data', onData);
  input.once('end', finish);
  input.once('error', finish);
  input.resume();
  return dispose;
}
