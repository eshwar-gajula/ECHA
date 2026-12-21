import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = resolve(root, 'docs/implementation/technology-inventory.json');

// Read installed package metadata directly. Package export maps can hide package.json.
export function collectInventory(read = path => JSON.parse(readFileSync(path, 'utf8'))) {
  const packages = [];
  for (const workspace of ['.', 'web']) {
    const directory = resolve(root, workspace);
    const manifest = read(resolve(directory, 'package.json'));
    for (const [kind, dependencies] of [['runtime', manifest.dependencies], ['development', manifest.devDependencies]]) {
      for (const [name, requested] of Object.entries(dependencies ?? {})) {
        let installed;
        try { installed = read(resolve(directory, 'node_modules', name, 'package.json')); }
        catch { throw new Error(`PACKAGE_METADATA_UNAVAILABLE: ${workspace}/${name}`); }
        const repository = typeof installed.repository === 'string' ? installed.repository : installed.repository?.url;
        packages.push({ workspace, kind, name, requested, installedName: installed.name, version: installed.version,
          license: typeof installed.license === 'string' ? installed.license : null,
          repository: typeof repository === 'string' ? repository : null });
      }
    }
  }
  return packages.sort((a, b) => `${a.workspace}/${a.kind}/${a.name}`.localeCompare(`${b.workspace}/${b.kind}/${b.name}`, 'en'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const content = JSON.stringify({ schemaVersion: 1, scope: 'Installed direct JavaScript dependencies', packages: collectInventory() }, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== content) {
      console.error('TECHNOLOGY_INVENTORY_DRIFT');
      process.exitCode = 1;
    }
  } else writeFileSync(output, content);
}
