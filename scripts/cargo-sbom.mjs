import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function cargoBom(metadata) {
  if (!metadata?.resolve?.root || !Array.isArray(metadata.packages) || !Array.isArray(metadata.resolve.nodes))
    throw new Error('CARGO_METADATA_INVALID');
  const packages = new Map(metadata.packages.map(pkg => [pkg.id, pkg]));
  const component = id => {
    const pkg = packages.get(id);
    if (!pkg || !/^[A-Za-z0-9_-]+$/.test(pkg.name) || !/^[A-Za-z0-9.+-]+$/.test(pkg.version))
      throw new Error('CARGO_PACKAGE_INVALID');
    const purl = 'pkg:cargo/' + pkg.name + '@' + encodeURIComponent(pkg.version);
    const license = pkg.license?.replace(/^MIT\/Apache-2\.0$/, 'MIT OR Apache-2.0');
    return { type: 'library', name: pkg.name, version: pkg.version, 'bom-ref': purl, purl,
      ...(license ? { licenses: [{ expression: license }] } : {}) };
  };
  const root = { ...component(metadata.resolve.root), type: 'application' };
  const components = metadata.resolve.nodes.filter(node => node.id !== metadata.resolve.root).map(node => component(node.id));
  const dependencies = metadata.resolve.nodes.map(node => ({
    ref: component(node.id)['bom-ref'],
    dependsOn: [...new Set(node.dependencies.map(id => component(id)['bom-ref']))].sort()
  }));
  if (new Set([root, ...components].map(c => c['bom-ref'])).size !== components.length + 1)
    throw new Error('CARGO_COMPONENT_COLLISION');
  return { bomFormat: 'CycloneDX', specVersion: '1.7', serialNumber: 'urn:uuid:' + randomUUID(), version: 1,
    metadata: { timestamp: new Date().toISOString(), component: root,
      properties: [{ name: 'echa:inventory:scope', value: 'Cargo resolved build graph for x86_64-pc-windows-msvc' }] },
    components, dependencies };
}

export async function writeCargoBom(manifest, destination) {
  const result = spawnSync('cargo', ['metadata', '--locked', '--offline', '--format-version', '1',
    '--filter-platform', 'x86_64-pc-windows-msvc', '--manifest-path', manifest],
    { encoding: 'utf8', maxBuffer: 32_000_000, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error('CARGO_METADATA_FAILED');
  await writeFile(destination, JSON.stringify(cargoBom(JSON.parse(result.stdout)), null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2] || !process.argv[3]) throw new Error('Usage: node scripts/cargo-sbom.mjs <Cargo.toml> <new-output>');
  await writeCargoBom(process.argv[2], process.argv[3]);
}
