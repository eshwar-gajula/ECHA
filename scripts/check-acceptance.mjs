import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Read only the authoritative first table. Later tables contain supplemental evidence. */
export function parseRequirementStatuses(markdown) {
  // Locate the authoritative table by its column headings. Supplementary
  // evidence tables can contain numeric IDs and appear before the matrix.
  const lines = markdown.split(/\r?\n/u);
  const headers = lines.flatMap((line, index) =>
    /^\| ID \| Requirement \| Source \| Current implementation \| Evidence \| Status \|\s*$/u.test(line) ? [index] : []);
  if (headers.length !== 1 || !/^\|\s*:?-+:?\s*\|/u.test(lines[headers[0] + 1] ?? '')) throw new Error('INVALID_REQUIREMENT_TABLE');
  const rows = new Map();
  for (let index = headers[0] + 2; index < lines.length && lines[index].startsWith('|'); index++) {
    const match = /^\| (\d{3}) \|([\s\S]*)/u.exec(lines[index]);
    if (!match) throw new Error('INVALID_REQUIREMENT_ID');
    const id = Number(match[1]);
    if (id < 1 || id > 104 || rows.has(id)) throw new Error('INVALID_REQUIREMENT_ID');
    const cells = match[2].trim().split('|').map(cell => cell.trim());
    const status = cells.at(-2)?.split(' — ')[0];
    if (!['Not started', 'Partial', 'Blocked', 'Verified'].includes(status)) throw new Error('INVALID_REQUIREMENT_STATUS');
    rows.set(id, status);
  }
  if (rows.size !== 104 || Array.from({ length: 104 }, (_, i) => i + 1).some(id => !rows.has(id))) {
    throw new Error('INCOMPLETE_REQUIREMENT_MATRIX');
  }
  return rows;
}

/** Verify a bounded, hash-bound receipt stored in the repository evidence directory.
 * Receipts record the actual command and result. They do not independently prove
 * that the command exercised the full acceptance gate. */
export function readAcceptanceReceipt(path) {
  const invalid = () => new Error('INVALID_ACCEPTANCE_RECEIPT');
  const initial = lstatSync(path);
  if (!initial.isFile() || initial.isSymbolicLink() || !Number.isSafeInteger(initial.size) || initial.size < 1 || initial.size > 1_000_000) throw invalid();
  const same = stat => stat.isFile() && !stat.isSymbolicLink() && stat.dev === initial.dev && stat.ino === initial.ino &&
    stat.size === initial.size && stat.mtimeMs === initial.mtimeMs && stat.ctimeMs === initial.ctimeMs;
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!same(fstatSync(fd))) throw invalid();
    const bytes = Buffer.alloc(initial.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) throw invalid();
      offset += count;
    }
    if (readSync(fd, Buffer.alloc(1), 0, 1, offset) || !same(fstatSync(fd)) || !same(lstatSync(path))) throw invalid();
    return bytes;
  } finally { closeSync(fd); }
}

function verifyScopedEvidence(root, subject, id, reference) {
  if (!reference || typeof reference.path !== 'string' || typeof reference.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(reference.sha256) || !/^docs\/implementation\/evidence\/[A-Za-z0-9._/-]+\.json$/u.test(reference.path)) return false;
  try {
    const canonicalRoot = realpathSync.native(root);
    const base = resolve(canonicalRoot, 'docs/implementation/evidence');
    const path = resolve(canonicalRoot, reference.path);
    const rel = relative(base, path);
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || realpathSync.native(path) !== path) return false;
    const bytes = readAcceptanceReceipt(path);
    if (createHash('sha256').update(bytes).digest('hex') !== reference.sha256) return false;
    const receipt = JSON.parse(bytes.toString('utf8'));
    const valid = receipt.schemaVersion === 1 && receipt[subject] === id && receipt.outcome === 'passed' &&
      receipt.exitCode === 0 && typeof receipt.command === 'string' && receipt.command.trim().length > 0 &&
      receipt.command.length <= 1000 && typeof receipt.sourceCommit === 'string' && /^[a-f0-9]{7,64}$/u.test(receipt.sourceCommit) &&
      ['automated', 'live', 'manual'].includes(receipt.evidenceType);
    if (!valid) return false;
    // A receipt must name a real commit in this repository's current history.
    // Ignore Git environment overrides that could redirect the check elsewhere.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
    env.GIT_OPTIONAL_LOCKS = '0';
    const git = (...args) => spawnSync('git', args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const top = git('rev-parse', '--show-toplevel');
    if (top.status !== 0 || realpathSync.native(top.stdout.trim()) !== canonicalRoot) return false;
    const commit = git('rev-parse', '--verify', receipt.sourceCommit + '^{commit}');
    if (commit.status !== 0 || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(commit.stdout.trim())) return false;
    const source = commit.stdout.trim();
    if (git('merge-base', '--is-ancestor', source, 'HEAD').status !== 0) return false;
    // Evidence records and captured screenshots may be added after a source
    // commit. Any other tracked or untracked change invalidates that receipt.
    const scope = ['--', '.', ':(exclude)docs/implementation/**', ':(exclude)web/evidence/**'];
    if (git('diff', '--quiet', source, ...scope).status !== 0) return false;
    const untracked = git('ls-files', '--others', '--exclude-standard', '-z', ...scope);
    return untracked.status === 0 && untracked.stdout.length === 0;
  } catch { return false; }
}

export function verifyAcceptanceEvidence(root, id, reference) {
  return verifyScopedEvidence(root, 'requirementId', id, reference);
}

export function verifyPhaseEvidence(root, id, reference) {
  return verifyScopedEvidence(root, 'phaseId', id, reference);
}

export function evaluateAcceptance(markdown, state, verifyEvidence = () => false, verifyPhase = () => false) {
  const requirements = parseRequirementStatuses(markdown);
  const phases = state?.phases;
  if (!phases || Object.keys(phases).length !== 19 ||
      Array.from({ length: 19 }, (_, i) => i).some(i => !['not_started', 'partial', 'blocked', 'verified'].includes(phases[i]))) {
    throw new Error('INVALID_PHASE_STATE');
  }
  const counts = { 'Not started': 0, Partial: 0, Blocked: 0, Verified: 0 };
  for (const status of requirements.values()) counts[status]++;
  const unresolved = [...requirements].filter(([, status]) => status !== 'Verified').map(([id]) => id);
  const missingEvidence = [...requirements].filter(([id, status]) => status === 'Verified' &&
    !verifyEvidence(id, state?.acceptanceEvidence?.[String(id)])).map(([id]) => id);
  const unverifiedPhases = Object.keys(phases).filter(id => phases[id] !== 'verified').map(Number);
  const missingPhaseEvidence = Object.keys(phases).filter(id => phases[id] === 'verified' &&
    !verifyPhase(Number(id), state?.phaseEvidence?.[id])).map(Number);
  return { requirements: counts, unresolved, missingEvidence, unverifiedPhases, missingPhaseEvidence,
    releaseReady: state.releaseReady === true && !unresolved.length && !missingEvidence.length && !unverifiedPhases.length && !missingPhaseEvidence.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = evaluateAcceptance(readFileSync('docs/implementation/TRACEABILITY.md', 'utf8'),
    JSON.parse(readFileSync('docs/implementation/state.json', 'utf8')),
    (id, reference) => verifyAcceptanceEvidence(process.cwd(), id, reference),
    (id, reference) => verifyPhaseEvidence(process.cwd(), id, reference));
  console.log(JSON.stringify(report, null, 2));
  if (process.argv.includes('--release') && !report.releaseReady) process.exitCode = 1;
}
