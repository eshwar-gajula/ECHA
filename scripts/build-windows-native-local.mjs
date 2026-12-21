import { spawnSync } from 'node:child_process';
import { windowsNativeEnvironment } from './windows-native-toolchain.mjs';

// The caller supplies an already installed, authorized toolchain. This command
// never downloads software or accepts license terms.
try {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('NATIVE_TOOLCHAIN_WINDOWS_X64_REQUIRED');
  const args = process.argv.slice(2), values = new Map();
  let desktop = false;
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--desktop' && !desktop) { desktop = true; continue; }
    if (!['--sysroot', '--msvc', '--sdk-bin'].includes(key) || values.has(key) || !args[i + 1] || args[i + 1].startsWith('--'))
      throw new Error('NATIVE_TOOLCHAIN_ARGUMENTS_INVALID');
    values.set(key, args[++i]);
  }
  const env = windowsNativeEnvironment({ sysroot: values.get('--sysroot'), msvc: values.get('--msvc'), sdkBin: values.get('--sdk-bin') });
  const run = (command, args) => {
    const result = spawnSync(command, args, { env, stdio: 'inherit', windowsHide: true });
    if (result.error || result.status !== 0) throw new Error('NATIVE_TOOLCHAIN_BUILD_FAILED');
  };
  run(process.execPath, ['scripts/build-native-workspace.mjs']);
  if (desktop) run('cargo', ['build', '--locked', '--release', '--manifest-path', 'native/desktop-shell/Cargo.toml']);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'NATIVE_TOOLCHAIN_BUILD_FAILED');
  process.exitCode = 1;
}
