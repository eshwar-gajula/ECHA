import { spawnSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATABASE_SCHEMA_VERSION } from '../dist/schema-version.js';
import { writeCargoBom } from './cargo-sbom.mjs';
import { observeReleaseSource, summarizeReleaseSource } from './release-source.mjs';
import { isSupportedReleaseNodeVersion } from './release-runtime-policy.mjs';
import { inventoryRelease } from './release-inventory.mjs';
import { digestReleaseFile } from './release-file-digest.mjs';
import { configuredWindowsNativeEnvironment } from './windows-native-toolchain.mjs';
export { inventoryRelease } from './release-inventory.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function buildRelease(destination, options = {}) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('RELEASE_REQUIRES_WINDOWS_X64');
  if (!isSupportedReleaseNodeVersion(process.version)) throw new Error('RELEASE_RUNTIME_VERSION_UNSUPPORTED');
  const output = resolve(destination);
  await mkdir(output); // Never overwrite an existing release.
  const temporary = await mkdtemp(join(tmpdir(), 'echa-release-deploy-'));
  try {
    const nativeEnvironment = configuredWindowsNativeEnvironment();
    const shellBuild = spawnSync('cargo', ['build', '--locked', '--release', '--manifest-path', join(root, 'native/desktop-shell/Cargo.toml')],
      { cwd: root, stdio: 'inherit', windowsHide: true, env: nativeEnvironment });
    if (shellBuild.error || shellBuild.status !== 0) throw new Error('RELEASE_DESKTOP_SHELL_BUILD_FAILED');
    const pnpm = options.pnpm ?? process.env.npm_execpath;
    if (!pnpm || !/\.(?:exe|c?js|mjs)$/i.test(pnpm)) throw new Error('RUN_RELEASE_WITH_PNPM');
    const command = /\.exe$/i.test(pnpm) ? pnpm : process.execPath;
    const prefix = command === pnpm ? [] : [pnpm];
    const deployed = join(temporary, 'app');
    const result = spawnSync(command, [...prefix, '--filter', 'echa-platform', 'deploy', '--prod', '--frozen-lockfile', '--config.node-linker=hoisted', deployed],
      { cwd: root, stdio: 'inherit', windowsHide: true });
    if (result.error || result.status !== 0) throw new Error('RELEASE_DEPLOY_FAILED');
    await mkdir(join(output, 'sbom'));
    for (const [project, name] of [['.', 'server'], ['web', 'web']]) {
      const sbom = spawnSync(command, [...prefix, '--dir', project, 'sbom', '--sbom-format', 'cyclonedx',
        '--sbom-type', 'application', '--prod', '--lockfile-only', '--out', join(output, 'sbom', name + '.cdx.json')],
        { cwd: root, stdio: 'inherit', windowsHide: true });
      if (sbom.error || sbom.status !== 0) throw new Error('RELEASE_SBOM_FAILED');
      const inventory = JSON.parse(await readFile(join(output, 'sbom', name + '.cdx.json'), 'utf8'));
      if (inventory.bomFormat !== 'CycloneDX' || !inventory.components?.length) throw new Error('RELEASE_SBOM_INVALID');
    }
    for (const name of ['windows-uia', 'workspace-fs', 'desktop-shell', 'terminal-pty'])
      await writeCargoBom(join(root, 'native', name, 'Cargo.toml'), join(output, 'sbom', name + '.cdx.json'));
    const copies = [
      [process.execPath, 'runtime/node.exe'],
      [join(root, 'dist'), 'dist'],
      [join(root, 'web/dist'), 'web/dist'],
      [join(deployed, 'node_modules'), 'node_modules'],
      [join(root, 'native/workspace-fs/target/release/echa_workspace_fs.node'), 'native/workspace-fs/target/release/echa_workspace_fs.node'],
      [join(root, 'native/windows-uia/target/release/echa-windows-uia.exe'), 'native/windows-uia/target/release/echa-windows-uia.exe'],
      [join(root, 'native/terminal-pty/bin/echa-terminal-pty.exe'), 'native/terminal-pty/bin/echa-terminal-pty.exe'],
      [join(root, 'native/desktop-shell/target/release/echa-desktop.exe'), 'echa-desktop.exe'],
      [join(root, 'packaging/manage.ps1'), 'manage.ps1'],
      [join(root, 'packaging/ReleaseFiles.cs'), 'ReleaseFiles.cs'],
      [join(root, 'packaging/ReleaseAuthenticode.ps1'), 'ReleaseAuthenticode.ps1'],
      [join(root, 'packaging/check-database.cjs'), 'check-database.cjs'],
      [join(root, 'scripts/database-recovery.mjs'), 'scripts/database-recovery.mjs'],
      [join(root, 'packaging/README.md'), 'README.md'],
      [join(root, 'packaging/package.json'), 'package.json'],
    ];
    for (const [source, target] of copies) {
      await mkdir(dirname(join(output, target)), { recursive: true });
      await cp(source, join(output, target), { recursive: true, dereference: false, force: false, errorOnExist: true });
    }
    const runtimePath = join(output, 'runtime/node.exe');
    const runtimeHash = await digestReleaseFile(runtimePath, await lstat(runtimePath));
    await writeFile(join(output, 'sbom', 'node.cdx.json'), JSON.stringify({
      bomFormat: 'CycloneDX', specVersion: '1.7', version: 1,
      metadata: { timestamp: new Date().toISOString(), component: { type: 'application', name: 'node',
        version: process.version.slice(1), 'bom-ref': 'pkg:generic/node@' + process.version.slice(1),
        hashes: [{ alg: 'SHA-256', content: runtimeHash }] } },
      properties: [{ name: 'echa:inventory:scope', value: 'Bundled Node executable only' }]
    }, null, 2) + '\n', { flag: 'wx' });
    const metadata = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const files = await inventoryRelease(output);
    for (const path of ['dist/cli.js', 'dist/cli-client.js']) {
      if (!files.some(file => file.path === path)) throw new Error('RELEASE_CLI_MISSING');
    }
    // Only the release workflow observes source before compilation. Direct calls
    // cannot attest to the inputs of already-built outputs.
    const source = options.sourceBefore
      ? summarizeReleaseSource(options.sourceBefore, observeReleaseSource(root)) : { state: 'unavailable' };
    if (source.state === 'changed') throw new Error('RELEASE_SOURCE_COMMIT_CHANGED');
    const manifest = { format: 5, product: 'ECHA', version: metadata.version, platform: 'win32-x64',
      nodeVersion: process.version, databaseSchema: DATABASE_SCHEMA_VERSION, source, files };
    await writeFile(join(output, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    return manifest;
  } finally {
    // Only the temporary directory created by mkdtemp above is removed.
    await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('Usage: pnpm release:windows <new-output-directory>');
  const manifest = await buildRelease(process.argv[2]);
  console.log(`ECHA ${manifest.version} packaged with ${manifest.files.length} files.`);
}
