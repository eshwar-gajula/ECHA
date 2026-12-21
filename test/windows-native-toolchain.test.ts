import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';

const { windowsNativeEnvironment, configuredWindowsNativeEnvironment } = await import('../scripts/windows-native-toolchain.mjs');

test('project-local native tooling requires complete paths and scopes environment changes to children', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-toolchain-'));
  const sysroot = join(root, 'sysroot'), msvc = join(root, 'msvc'), sdkBin = join(root, 'sdk-bin');
  try {
    for (const dir of ['crt/lib/x86_64', 'sdk/lib/um/x86_64', 'sdk/lib/ucrt/x86_64', 'crt/include', 'sdk/include/um', 'sdk/include/shared', 'sdk/include/ucrt'])
      await mkdir(join(sysroot, dir), { recursive: true });
    const bin = join(msvc, 'bin', 'Hostx64', 'x64');
    await mkdir(bin, { recursive: true }); await mkdir(sdkBin);
    for (const name of ['cl.exe', 'link.exe', 'lib.exe']) await writeFile(join(bin, name), 'fixture');
    await writeFile(join(sdkBin, 'rc.exe'), 'fixture');
    const inherited = { Path: 'original', LIB: 'untrusted', RUSTFLAGS: 'untrusted', OTHER: 'retained' };
    const env = windowsNativeEnvironment({ sysroot, msvc, sdkBin }, inherited);
    assert.equal(env.PATH, [bin, sdkBin, 'original'].join(delimiter));
    assert.equal(env.CC, join(bin, 'cl.exe')); assert.equal(env.RC, join(sdkBin, 'rc.exe'));
    assert.equal(env.CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER, join(bin, 'link.exe'));
    assert.equal(env.RUSTFLAGS, '-C linker-flavor=msvc'); assert.equal(env.OTHER, 'retained');
    assert.equal(configuredWindowsNativeEnvironment(inherited), inherited);
    assert.throws(() => configuredWindowsNativeEnvironment({ ...inherited, ECHA_NATIVE_SYSROOT: sysroot }), /NATIVE_TOOLCHAIN_CONFIGURATION_INCOMPLETE/u);
    const configured = configuredWindowsNativeEnvironment({ ...inherited, ECHA_NATIVE_SYSROOT: sysroot, ECHA_NATIVE_MSVC: msvc, ECHA_NATIVE_SDK_BIN: sdkBin });
    assert.equal(configured.CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER, join(bin, 'link.exe'));
    assert.equal(inherited.LIB, 'untrusted'); assert.equal(inherited.RUSTFLAGS, 'untrusted');
    await rm(join(sdkBin, 'rc.exe'));
    assert.throws(() => windowsNativeEnvironment({ sysroot, msvc, sdkBin }, inherited), /NATIVE_TOOLCHAIN_RC_MISSING/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});
