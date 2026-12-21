import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validReleaseSource } from './release-source.mjs';
import { isSupportedReleaseNodeVersion } from './release-runtime-policy.mjs';
import { auditReleasePe } from './release-pe-audit.mjs';
import { releaseSigningPolicy, verifyReleaseAuthenticode } from './release-authenticode.mjs';
import { digestReleaseFile } from './release-file-digest.mjs';
import { auditReleaseWebEntry } from './release-web-entry-audit.mjs';
import { readReleaseManifest } from './release-manifest-read.mjs';
import { readReleaseSbom, validSbomSize } from './release-sbom-read.mjs';
import { checkReleaseSnapshot } from './release-snapshot-check.mjs';

export { validSbomSize } from './release-sbom-read.mjs';

const required = ['runtime/node.exe', 'dist/main.js', 'web/dist/index.html', 'manage.ps1', 'package.json',
  'ReleaseFiles.cs', 'check-database.cjs',
  'native/workspace-fs/target/release/echa_workspace_fs.node', 'native/windows-uia/target/release/echa-windows-uia.exe'];
const commonSboms = ['server', 'web', 'windows-uia', 'workspace-fs', 'node'];
const modernRequired = ['scripts/database-recovery.mjs', ...commonSboms.map(name => 'sbom/' + name + '.cdx.json')];
const shellRequired = ['echa-desktop.exe', 'sbom/desktop-shell.cdx.json'];
const format3Required = ['native/terminal-pty/bin/echa-terminal-pty.exe', 'sbom/terminal-pty.cdx.json',
  'dist/database-recovery.js', 'dist/schema-version.js'];
const format4Required = ['dist/cli.js', 'dist/cli-client.js'];
// The digest must arrive through a separately trusted channel. Check the exact
// bytes that will be parsed, before trusting any paths or executing helpers.
export function checkManifestPin(bytes, expected) {
  if (expected !== undefined && (typeof expected !== 'string' || !/^[a-f0-9]{64}$/u.test(expected)))
    throw new Error('RELEASE_MANIFEST_PIN_INVALID');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (expected !== undefined && sha256 !== expected) throw new Error('RELEASE_MANIFEST_PIN_MISMATCH');
  return { sha256, state: expected === undefined ? 'unverified' : 'pinned' };
}

export async function verifyRelease(directory, options = {}) {
  const signingPolicy = releaseSigningPolicy(options.publisherSha256, options.nodePublisherSha256);
  const root = resolve(directory);
  const manifestPath = join(root, 'release-manifest.json');
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('RELEASE_ROOT_INVALID');
  const manifestStat = await lstat(manifestPath);
  const manifestBytes = await readReleaseManifest(manifestPath, manifestStat);
  const manifestIdentity = checkManifestPin(manifestBytes, options.manifestSha256);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (![1, 2, 3, 4, 5].includes(manifest.format) || manifest.product !== 'ECHA' || manifest.platform !== 'win32-x64' ||
      !/^\d+\.\d+\.\d+$/.test(manifest.version) || !Number.isSafeInteger(manifest.databaseSchema) ||
      manifest.databaseSchema < 1 || !Array.isArray(manifest.files) || manifest.files.length > 100000)
    throw new Error('RELEASE_MANIFEST_INVALID');
  if (manifest.format >= 5 && (!validReleaseSource(manifest.source) || manifest.source.state === 'changed'))
    throw new Error('RELEASE_SOURCE_INVALID');
  if (manifest.format >= 5 && !isSupportedReleaseNodeVersion(manifest.nodeVersion))
    throw new Error('RELEASE_RUNTIME_VERSION_INVALID');
  const actual = new Map();
  const directories = [];
  async function visit(folder) {
    const stat = await lstat(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('RELEASE_LINK_REJECTED');
    const entries = await readdir(folder, { withFileTypes: true });
    directories.push({ path: folder, stat, names: entries.map(entry => entry.name).sort() });
    for (const entry of entries) {
      const path = join(folder, entry.name);
      const stat = await lstat(path);
      if (stat.isSymbolicLink()) throw new Error('RELEASE_LINK_REJECTED');
      if (stat.isDirectory()) await visit(path);
      else if (stat.isFile()) {
        const name = relative(root, path).split(sep).join('/');
        if (name !== 'release-manifest.json') {
          const key = name.toLowerCase();
          if (actual.has(key)) throw new Error('RELEASE_DUPLICATE_FILE');
          actual.set(key, { name, path, size: stat.size, stat });
        }
      } else throw new Error('RELEASE_FILE_TYPE_REJECTED');
    }
  }
  await visit(root);
  const seen = new Set();
  const manifestFiles = new Map();
  for (const file of manifest.files) {
    if (!file || typeof file.path !== 'string' || !/^[A-Za-z0-9_@.() +,=/-]+$/.test(file.path) ||
        file.path.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part)) ||
        !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0)
      throw new Error('RELEASE_MANIFEST_INVALID');
    const key = file.path.toLowerCase();
    if (!validSbomSize(key, file.size)) throw new Error('RELEASE_SBOM_SIZE_INVALID');
    if (seen.has(key)) throw new Error('RELEASE_DUPLICATE_FILE');
    seen.add(key);
    manifestFiles.set(key, file);
    const entry = actual.get(key);
    if (!entry || entry.size !== file.size || await digestReleaseFile(entry.path, entry.stat) !== file.sha256) throw new Error('RELEASE_FILE_MISMATCH');
  }
  if (seen.size !== actual.size || [...required, ...(manifest.format >= 2 ? [...modernRequired, ...shellRequired] : []), ...(manifest.format >= 3 ? format3Required : []), ...(manifest.format >= 4 ? format4Required : [])].some(path => !seen.has(path.toLowerCase()))) throw new Error('RELEASE_INVENTORY_INCOMPLETE');
  if (manifest.format >= 5) {
    await auditReleasePe(root);
    await auditReleaseWebEntry(root, new Set(manifest.files.map(file => file.path)),
      manifest.files.find(file => file.path === 'web/dist/index.html')?.sha256);
    const schema = actual.get('dist/schema-version.js');
    if (!schema || schema.size > 4096) throw new Error('RELEASE_DATABASE_SCHEMA_MISMATCH');
    const source = await readFile(schema.path, 'utf8');
    const match = /^export const DATABASE_SCHEMA_VERSION = ([1-9]\d*);\s*$/u.exec(source);
    if (!match || Number(match[1]) !== manifest.databaseSchema) throw new Error('RELEASE_DATABASE_SCHEMA_MISMATCH');
  }
  if (signingPolicy.state === 'required' && (manifest.format < 5 || !seen.has('releaseauthenticode.ps1')))
    throw new Error('RELEASE_SIGNING_POLICY_UNSUPPORTED');
  const signing = verifyReleaseAuthenticode(root, signingPolicy);
  const inventories = [];
  for (const name of [...(manifest.format >= 2 ? [...commonSboms, 'desktop-shell'] : commonSboms.filter(name => seen.has('sbom/' + name + '.cdx.json'))), ...(manifest.format >= 3 ? ['terminal-pty'] : [])]) {
    const path = 'sbom/' + name + '.cdx.json';
    const bom = await readReleaseSbom(actual.get(path), manifestFiles.get(path));
    if (bom.bomFormat !== 'CycloneDX' || !bom.metadata?.component || (name !== 'node' && !bom.components?.length))
      throw new Error('RELEASE_SBOM_INVALID');
    if (name === 'node' && manifest.format >= 5) {
      const component = bom.metadata.component;
      const runtime = manifest.files.find(file => file.path.toLowerCase() === 'runtime/node.exe');
      if (component.type !== 'application' || component.name !== 'node' || component.version !== manifest.nodeVersion.slice(1) ||
          component['bom-ref'] !== 'pkg:generic/node@' + component.version || !Array.isArray(component.hashes) ||
          component.hashes.filter(hash => hash?.alg === 'SHA-256' && hash.content === runtime?.sha256).length !== 1)
        throw new Error('RELEASE_RUNTIME_SBOM_MISMATCH');
    }
    inventories.push({ name, components: bom.components?.length ?? 0 });
  }
  await checkReleaseSnapshot([{ path: manifestPath, stat: manifestStat }, ...actual.values()], directories);
  return { format: 1, product: 'ECHA', version: manifest.version, checkedAt: new Date().toISOString(),
    manifestSha256: manifestIdentity.sha256, manifestIdentity: manifestIdentity.state,
    verified: { inventory: true, files: seen.size, sboms: inventories },
    source: manifest.format >= 5 ? manifest.source : { state: 'unavailable' }, signing,
    releaseReady: false, unverified: [...(manifestIdentity.state === 'pinned' ? [] : ['Independent manifest provenance']), ...(signing.state === 'verified' ? ['Clean-machine installation'] : ['Publisher signing and clean-machine installation']), 'Full DELIVERABLE.md end-to-end scenarios',
      'External providers and hardware', 'Target-hardware performance and accessibility acceptance'] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, reportPath, ...args] = process.argv.slice(2);
  const pinIndex = args.indexOf('--manifest-sha256');
  let manifestSha256;
  if (pinIndex !== -1) {
    if (pinIndex + 1 >= args.length) throw new Error('RELEASE_MANIFEST_PIN_INVALID');
    [, manifestSha256] = args.splice(pinIndex, 2);
  }
  const [publisherSha256, nodePublisherSha256, ...extra] = args;
  if (!directory || !reportPath || extra.length) throw new Error('Usage: node scripts/verify-release.mjs <package-directory> <new-report-file> [publisher-cert-sha256 node-cert-sha256] [--manifest-sha256 digest]');
  const report = await verifyRelease(directory, { publisherSha256, nodePublisherSha256, manifestSha256 });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log('Package inventory verified. Full product acceptance remains open.');
}
