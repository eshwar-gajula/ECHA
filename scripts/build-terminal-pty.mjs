import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

if (process.platform !== 'win32') {
  process.stdout.write('Windows ConPTY helper build skipped.\n');
  process.exit(0);
}
const build = spawnSync('cargo', ['build', '--locked', '--release', '--manifest-path', 'native/terminal-pty/Cargo.toml'],
  { stdio: 'inherit', windowsHide: true });
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);
const destination = resolve('native/terminal-pty/bin');
mkdirSync(destination, { recursive: true });
const source = resolve('native/terminal-pty/target/release/echa-terminal-pty.exe');
const target = resolve(destination, 'echa-terminal-pty.exe');
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
if (!existsSync(target) || hash(source) !== hash(target)) copyFileSync(source, target);
