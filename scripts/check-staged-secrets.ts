import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { scanSecretText } from '../src/secret-leak-scan.js';
import ts from 'typescript-compiler';

const MAX_BLOB_BYTES = 8 * 1024 * 1024;
const privateName = /(?:^|\/)(?:\.env(?:\.(?!example$)[^/]*)?|\.npmrc|\.pypirc|id_(?:rsa|ed25519)(?:\.pub)?|[^/]+\.(?:pem|p12|pfx|key|db|sqlite|sqlite3))$/iu;
const permittedBinary = /\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf)$/iu;

/** Avoid interpreting TypeScript types and computed values as credential literals.
 * Recognizable credential formats anywhere in the source remain scanned. */
function maskSourceDeclarations(path: string, text: string): string {
  // Scoped dependency names may end in /token. Keep the version/value in the
  // scan while excluding the package name from credential assignment matching.
  if (path === 'pnpm-lock.yaml') {
    return text.replace(/^(\s*)'(@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*)':(?=\s)/gimu,
      (line, indent: string, name: string) => line.replace(name, '_'.repeat(name.length)));
  }
  if (!/\.[cm]?[jt]sx?$/iu.test(path)) return text;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const ranges: Array<[number, number]> = [];
  const sensitive = /^(?:api[_-]?(?:key|token)|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|secret|token)$/iu;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isPropertySignature(node) ||
        ts.isPropertyDeclaration(node) || ts.isPropertyAssignment(node)) {
      const name = node.name;
      const initializer = 'initializer' in node ? node.initializer : undefined;
      const declarationOnly = !initializer || ts.isIdentifier(initializer) || ts.isPropertyAccessExpression(initializer) ||
        ts.isCallExpression(initializer) || initializer.kind === ts.SyntaxKind.TrueKeyword ||
        initializer.kind === ts.SyntaxKind.FalseKeyword || initializer.kind === ts.SyntaxKind.NullKeyword;
      if (ts.isIdentifier(name) && sensitive.test(name.text) && declarationOnly) {
        ranges.push([name.getStart(source), name.getEnd()]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  for (const [start, end] of ranges.sort((a, b) => b[0] - a[0])) {
    text = text.slice(0, start) + '_'.repeat(end - start) + text.slice(end);
  }
  return text;
}

/** Examine index blobs. Findings contain paths and categories only. */
export function inspectStagedSecrets(cwd = process.cwd()) {
  function git(args: string[]) {
    const result = spawnSync('git', args, { cwd, maxBuffer: MAX_BLOB_BYTES + 1024, windowsHide: true });
    if (result.error || result.status !== 0 || !result.stdout) throw new Error('GIT_INDEX_UNAVAILABLE');
    return result.stdout;
  }
  const names = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).toString('utf8').split('\0').filter(Boolean);
  const entries = new Map<string, { mode: string; stage: string }>();
  for (const entry of git(['ls-files', '--stage', '-z']).toString('utf8').split('\0').filter(Boolean)) {
    const match = /^(\d+) [a-f0-9]+ (\d+)\t([\s\S]+)$/u.exec(entry);
    if (match) entries.set(match[3]!, { mode: match[1]!, stage: match[2]! });
  }
  const findings: Array<{ path: string; reason: string }> = [];
  let scanned = 0, binary = 0;
  for (const path of names) {
    const entry = entries.get(path);
    if (privateName.test(path)) { findings.push({ path, reason: 'private-file' }); continue; }
    if (!entry || entry.stage !== '0' || !['100644', '100755'].includes(entry.mode)) {
      findings.push({ path, reason: 'unsupported-index-entry' }); continue;
    }
    let blob: Buffer;
    try { blob = git(['cat-file', 'blob', ':' + path]); }
    catch { findings.push({ path, reason: 'unreadable-or-oversized' }); continue; }
    if (blob.byteLength > MAX_BLOB_BYTES) { findings.push({ path, reason: 'oversized' }); continue; }
    if (blob.includes(0)) {
      binary++;
      if (!permittedBinary.test(path)) findings.push({ path, reason: 'unreviewed-binary' });
      continue;
    }
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(blob); }
    catch { findings.push({ path, reason: 'unsupported-encoding' }); continue; }
    scanned++;
    const scanText = maskSourceDeclarations(path, text);
    for (const reason of scanSecretText(scanText, { maxFileBytes: MAX_BLOB_BYTES })) findings.push({ path, reason });
  }
  return { scanned, binary, findings };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = inspectStagedSecrets();
    console.log(JSON.stringify(report, null, 2));
    if (report.findings.length) process.exitCode = 1;
  } catch { console.error('GIT_INDEX_UNAVAILABLE'); process.exitCode = 1; }
}
