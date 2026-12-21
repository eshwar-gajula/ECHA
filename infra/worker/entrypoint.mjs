import { lstat, open } from 'node:fs/promises';
import { constants } from 'node:fs';

// The container is limited to the extractive and deterministic numeric processors.
// Read the credential from a mounted secret so it is absent from image and container configuration.
try {
  const raw = process.env.ECHA_WORKER_ENDPOINT;
  const url = new URL(raw ?? '');
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !url.hostname || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || process.env.ECHA_WORKER_TOKEN ||
      (process.env.ECHA_WORKER_PROCESSOR && process.env.ECHA_WORKER_PROCESSOR !== 'extractive') ||
      (process.env.ECHA_WORKER_CAPABILITY && !['text-summary', 'numeric-stats'].includes(process.env.ECHA_WORKER_CAPABILITY))) {
    throw new Error('CONFIGURATION');
  }
  const path = '/run/secrets/echa_worker_token';
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size < 43 || stat.size > 128) throw new Error('CONFIGURATION');
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let mountedValue;
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) throw new Error('CONFIGURATION');
    mountedValue = (await file.readFile('utf8')).trim();
  } finally { await file.close(); }
  if (!/^[A-Za-z0-9_-]{43}$/u.test(mountedValue)) throw new Error('CONFIGURATION');
  process.env.ECHA_WORKER_TOKEN = mountedValue;
  process.env.ECHA_WORKER_ENDPOINT = url.origin;
  process.env.ECHA_WORKER_PROCESSOR = 'extractive';
  process.env.ECHA_WORKER_CAPABILITY ??= 'text-summary';
  await import('./dist/remote-worker-main.js');
} catch {
  console.error('INVALID_WORKER_CONTAINER_CONFIGURATION');
  process.exitCode = 1;
}
