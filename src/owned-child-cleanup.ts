import type { ChildProcess } from 'node:child_process';

/** Stop only the owned process handle and wait for its streams to close.
 * A bounded deadline prevents inherited pipes or a stuck child from hanging
 * shutdown. False means termination could not be confirmed.
 */
export function terminateOwnedChild(child: ChildProcess, timeoutMs = 2_000): Promise<boolean> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw new RangeError('INVALID_CHILD_CLEANUP_TIMEOUT');
  return new Promise(resolve => {
    let done = false;
    const finish = (closed: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.removeListener('close', onClose);
      if (!closed) {
        child.stdin?.destroy(); child.stdout?.destroy(); child.stderr?.destroy();
        child.unref();
      }
      resolve(closed);
    };
    const onClose = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once('close', onClose);
    // An exited process may still have inherited streams open. Do not signal
    // its numeric PID again; wait for close or the cleanup deadline.
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGKILL'); } catch { /* The close event or deadline decides confirmation. */ }
    }
  });
}
