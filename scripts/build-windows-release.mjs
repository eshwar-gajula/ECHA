import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { observeReleaseSource } from './release-source.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const destination = process.argv[2];
const pnpm = process.env.npm_execpath;
if (process.platform !== 'win32' || process.arch !== 'x64' || !destination || !pnpm || !/\.(?:exe|c?js|mjs)$/i.test(pnpm))
  throw new Error('Usage on Windows x64: pnpm release:windows <new-output-directory>');

const sourceBefore = observeReleaseSource(root);
const command = /\.exe$/i.test(pnpm) ? pnpm : process.execPath;
const prefix = command === pnpm ? [] : [pnpm];
for (const args of [['run', 'build'], ['--dir', 'web', 'run', 'build']]) {
  const result = spawnSync(command, [...prefix, ...args], { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('RELEASE_APPLICATION_BUILD_FAILED');
}
// Import after compilation so the manifest uses the newly built schema version.
const { buildRelease } = await import('./build-release.mjs');
const manifest = await buildRelease(destination, { pnpm, sourceBefore });
console.log(`ECHA ${manifest.version} packaged with ${manifest.files.length} files; source: ${manifest.source.state}.`);
