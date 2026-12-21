import { existsSync, realpathSync, statSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';

/** Configure a project-local MSVC toolchain for child processes only. No tools
 * are downloaded and no machine or user environment settings are changed. */
export function windowsNativeEnvironment({ sysroot, msvc, sdkBin }, inherited = process.env) {
  const directory = (value, name) => {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`NATIVE_TOOLCHAIN_${name}_REQUIRED`);
    const path = resolve(value);
    if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error(`NATIVE_TOOLCHAIN_${name}_INVALID`);
    return realpathSync(path);
  };
  const file = (path, name) => {
    if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`NATIVE_TOOLCHAIN_${name}_MISSING`);
    return path;
  };
  const root = directory(sysroot, 'SYSROOT'), tools = directory(msvc, 'MSVC'), resources = directory(sdkBin, 'SDK_BIN');
  const bin = directory(join(tools, 'bin', 'Hostx64', 'x64'), 'MSVC_BIN');
  const cc = file(join(bin, 'cl.exe'), 'CL'), linker = file(join(bin, 'link.exe'), 'LINK'), ar = file(join(bin, 'lib.exe'), 'LIB');
  const rc = file(join(resources, 'rc.exe'), 'RC');
  const libs = ['crt/lib/x86_64', 'sdk/lib/um/x86_64', 'sdk/lib/ucrt/x86_64'].map(path => directory(join(root, path), 'LIB_DIR'));
  const includes = ['crt/include', 'sdk/include/um', 'sdk/include/shared', 'sdk/include/ucrt'].map(path => directory(join(root, path), 'INCLUDE_DIR'));
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !/^(?:path|lib|include|cc|cxx|ar|rc|vctoolsinstalldir|cargo_target_x86_64_pc_windows_msvc_linker|rustflags|cargo_encoded_rustflags|cargo_target_dir)$/iu.test(key)));
  const oldPath = Object.entries(inherited).find(([key]) => key.toLowerCase() === 'path')?.[1] ?? '';
  return { ...env, PATH: [bin, resources, oldPath].filter(Boolean).join(delimiter), LIB: libs.join(delimiter),
    INCLUDE: includes.join(delimiter), VCToolsInstallDir: tools + '\\', CC: cc, CXX: cc, AR: ar, RC: rc,
    CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER: linker, RUSTFLAGS: '-C linker-flavor=msvc' };
}

/** Resolve an explicitly configured project toolchain for native build children.
 * A partial configuration fails before invoking any compiler. */
export function configuredWindowsNativeEnvironment(inherited = process.env) {
  const names = ['ECHA_NATIVE_SYSROOT', 'ECHA_NATIVE_MSVC', 'ECHA_NATIVE_SDK_BIN'];
  const values = names.map(name => inherited[name]);
  if (values.every(value => !value)) return inherited;
  if (values.some(value => !value)) throw new Error('NATIVE_TOOLCHAIN_CONFIGURATION_INCOMPLETE');
  return windowsNativeEnvironment({ sysroot: values[0], msvc: values[1], sdkBin: values[2] }, inherited);
}
