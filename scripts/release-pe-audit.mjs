import { lstat, open } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const releasePeFiles = [
  ['runtime/node.exe', false], ['echa-desktop.exe', false],
  ['native/windows-uia/target/release/echa-windows-uia.exe', false],
  ['native/workspace-fs/target/release/echa_workspace_fs.node', true],
  ['native/terminal-pty/bin/echa-terminal-pty.exe', false]
];

/** Inspect a bounded header without executing the bundled code. */
export async function inspectWindowsX64Pe(path, expectDll) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 128) throw new Error('RELEASE_PE_INVALID');
  const file = await open(path, 'r');
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size)
      throw new Error('RELEASE_PE_INVALID');
    async function readAt(offset, length) {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset + length > info.size) throw new Error('RELEASE_PE_INVALID');
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await file.read(buffer, 0, length, offset);
      if (bytesRead !== length) throw new Error('RELEASE_PE_INVALID');
      return buffer;
    }
    const dos = await readAt(0, 64);
    if (dos.readUInt16LE(0) !== 0x5a4d) throw new Error('RELEASE_PE_INVALID');
    const offset = dos.readUInt32LE(0x3c);
    if (offset < 64 || offset > 1024 * 1024) throw new Error('RELEASE_PE_INVALID');
    const header = await readAt(offset, 26);
    if (header.readUInt32LE(0) !== 0x00004550 || header.readUInt16LE(4) !== 0x8664 ||
        header.readUInt16LE(20) < 112 || header.readUInt16LE(24) !== 0x20b ||
        !(header.readUInt16LE(22) & 0x0002) || Boolean(header.readUInt16LE(22) & 0x2000) !== expectDll ||
        offset + 24 + header.readUInt16LE(20) > info.size) throw new Error('RELEASE_PE_INVALID');
    return { machine: 'amd64', format: 'PE32+', kind: expectDll ? 'dll' : 'executable' };
  } finally { await file.close(); }
}

export async function auditReleasePe(directory) {
  const root = resolve(directory);
  const results = [];
  for (const [name, dll] of releasePeFiles) results.push({ path: name, ...await inspectWindowsX64Pe(join(root, name), dll) });
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('Usage: node scripts/release-pe-audit.mjs <release-directory>');
  console.log(JSON.stringify({ format: 1, binaries: await auditReleasePe(process.argv[2]) }, null, 2));
}
