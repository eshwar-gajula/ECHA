import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { configuredWindowsNativeEnvironment } from './windows-native-toolchain.mjs';

if (process.platform !== 'win32') {
  process.stdout.write('Native Windows workspace addon build skipped on this platform.\n');
  process.exit(0);
}

let env;
try { env = configuredWindowsNativeEnvironment(); }
catch (error) { console.error(error instanceof Error ? error.message : 'NATIVE_TOOLCHAIN_CONFIGURATION_INVALID'); process.exit(1); }
const script = resolve('scripts/build-workspace-fs.ps1');
const result = spawnSync('powershell.exe', ['-NoProfile', '-File', script], { stdio: 'inherit', env });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const terminal = spawnSync(process.execPath, [resolve('scripts/build-terminal-pty.mjs')], { stdio: 'inherit', env });
if (terminal.error) throw terminal.error;
process.exitCode = terminal.status ?? 1;
