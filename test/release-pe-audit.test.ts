import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const { inspectWindowsX64Pe, auditReleasePe, releasePeFiles } = await import('../scripts/release-pe-audit.mjs');
const { fixtureWindowsX64Pe: fixture } = await import('../scripts/fixtures/release-pe.mjs');

test('audits all expected x64 release binaries without executing them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-pe-test-'));
  try {
    for (const [name, dll] of releasePeFiles) {
      const path = join(root, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, fixture(dll));
    }
    const report = await auditReleasePe(root);
    assert.equal(report.length, 5);
    assert.equal(report.filter((entry: { kind: string }) => entry.kind === 'dll').length, 1);
    assert.ok(report.every((entry: { machine: string; format: string }) => entry.machine === 'amd64' && entry.format === 'PE32+'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('rejects wrong architecture, format, flags, offsets and truncation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'echa-pe-invalid-'));
  try {
    const path = join(root, 'fixture.exe');
    const mutations = [
      (b: Buffer) => b.writeUInt16LE(0, 0),
      (b: Buffer) => b.writeUInt32LE(0xffffffff, 0x3c),
      (b: Buffer) => b.writeUInt32LE(1, 128),
      (b: Buffer) => b.writeUInt16LE(0x14c, 132),
      (b: Buffer) => b.writeUInt16LE(0x10b, 152),
      (b: Buffer) => b.writeUInt16LE(0x2002, 150),
      (b: Buffer) => b.writeUInt16LE(0, 150),
      (b: Buffer) => b.writeUInt16LE(65535, 148)
    ];
    for (const mutate of mutations) {
      const bytes = fixture(); mutate(bytes); await writeFile(path, bytes);
      await assert.rejects(inspectWindowsX64Pe(path, false), /RELEASE_PE_INVALID/u);
    }
    await writeFile(path, fixture().subarray(0, 150));
    await assert.rejects(inspectWindowsX64Pe(path, false), /RELEASE_PE_INVALID/u);
    await writeFile(path, fixture());
    await assert.rejects(inspectWindowsX64Pe(path, true), /RELEASE_PE_INVALID/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});
