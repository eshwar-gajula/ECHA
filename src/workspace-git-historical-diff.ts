import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';
import { readWorkspaceGitCommitFiles } from './workspace-git-commit-files.js';
import { resolveWorkspaceGit } from './workspace-git-executable.js';
import { containsLikelySecretContent, isPrivateWorkspacePath } from './workspace-policy.js';

const execute = promisify(execFile);
export type HistoricalDiffLine = { kind: 'context' | 'removed' | 'added'; oldLine: number | null; newLine: number | null; text: string; ending: 'lf' | 'crlf' | 'none' };

/** A bounded line comparison. Preserve line endings separately so newline-only changes remain visible. */
export function compareHistoricalText(before: string, after: string) {
  if (before.length > 65536 || after.length > 65536) throw new Error('GIT_HISTORICAL_DIFF_TOO_LARGE');
  const split = (text: string) => text.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  const a = split(before), b = split(after);
  // Trim identical boundaries before allocating the LCS table. Large files
  // with a small edit remain reviewable while the expensive region stays bounded.
  let prefix = 0, suffix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  while (suffix < a.length - prefix && suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const aEnd = a.length - suffix, bEnd = b.length - suffix;
  const aLength = aEnd - prefix, bLength = bEnd - prefix;
  if (aLength > 1000 || bLength > 1000) throw new Error('GIT_HISTORICAL_DIFF_TOO_LARGE');
  const width = bLength + 1, table = new Uint16Array((aLength + 1) * width);
  for (let i = aLength - 1; i >= 0; i--) for (let j = bLength - 1; j >= 0; j--) {
    table[i * width + j] = a[prefix + i] === b[prefix + j] ? 1 + table[(i + 1) * width + j + 1]! :
      Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
  }
  const lines: HistoricalDiffLine[] = [];
  let i = 0, j = 0;
  const add = (kind: HistoricalDiffLine['kind'], oldLine: number | null, newLine: number | null, raw: string) => {
    lines.push({ kind, oldLine, newLine, text: raw.replace(/\r?\n$/u, ''), ending: raw.endsWith('\r\n') ? 'crlf' : raw.endsWith('\n') ? 'lf' : 'none' });
  };
  for (let index = 0; index < prefix; index++) add('context', index + 1, index + 1, a[index]!);
  while (i < aLength || j < bLength) {
    if (i < aLength && j < bLength && a[prefix + i] === b[prefix + j]) {
      add('context', prefix + i + 1, prefix + j + 1, a[prefix + i]!); i++; j++;
    } else if (i < aLength && (j === bLength || table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) {
      add('removed', prefix + i + 1, null, a[prefix + i]!); i++;
    } else { add('added', null, prefix + j + 1, b[prefix + j]!); j++; }
  }
  for (let offset = 0; offset < suffix; offset++) add('context', aEnd + offset + 1, bEnd + offset + 1, a[aEnd + offset]!);
  // A prefix alone can conceal every change in a long file. Preserve changed
  // lines first, then nearby context, and retain the original order. If the
  // changes alone exceed the limit, share space between additions and removals.
  let visible = lines;
  if (lines.length > 500) {
    const distance = new Uint16Array(lines.length);
    let nearest = 65535;
    for (let index = 0; index < lines.length; index++) {
      nearest = lines[index]!.kind === 'context' ? Math.min(65535, nearest + 1) : 0;
      distance[index] = nearest;
    }
    nearest = 65535;
    for (let index = lines.length - 1; index >= 0; index--) {
      nearest = lines[index]!.kind === 'context' ? Math.min(65535, nearest + 1) : 0;
      distance[index] = Math.min(distance[index]!, nearest);
    }
    const all = Array.from({ length: lines.length }, (_, index) => index);
    const changed = all.filter(index => lines[index]!.kind !== 'context');
    let indices: number[];
    if (changed.length > 500) {
      const removed = changed.filter(index => lines[index]!.kind === 'removed');
      const added = changed.filter(index => lines[index]!.kind === 'added');
      indices = [];
      for (let index = 0; indices.length < 500; index++) {
        if (index < removed.length) indices.push(removed[index]!);
        if (indices.length < 500 && index < added.length) indices.push(added[index]!);
      }
    } else {
      indices = all.sort((a, b) => distance[a]! - distance[b]! || a - b).slice(0, 500);
    }
    indices.sort((a, b) => a - b);
    visible = indices.map(index => lines[index]!);
  }
  return { lines: visible, truncated: lines.length > 500,
    beforeEndsWithNewline: before.endsWith('\n'), afterEndsWithNewline: after.endsWith('\n') };
}

/** Read only blobs belonging to a path already disclosed by the verified commit-file list. */
export async function readWorkspaceHistoricalDiff(identity: WorkspaceDirectoryIdentity, signal: AbortSignal, commit: string, head: string, path: string) {
  if (typeof path !== 'string' || path.length < 1 || path.length > 1000 || /[\\:\x00-\x1f\x7f-\x9f]/u.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..') || isPrivateWorkspacePath(path) || containsLikelySecretContent(path)) {
    throw new Error('GIT_HISTORICAL_DIFF_INVALID');
  }
  const review = await readWorkspaceGitCommitFiles(identity, signal, commit, head);
  const entry = review.files.find(file => file.path === path);
  if (!entry || entry.status === 'T') throw new Error('GIT_HISTORICAL_DIFF_UNAVAILABLE');
  const executable = await resolveWorkspaceGit(identity.path, signal);
  const git = async (args: string[]) => {
    try {
      return (await execute(executable, ['--no-pager', '--no-optional-locks', '--literal-pathspecs',
        '--git-dir=' + join(identity.path, '.git'), '--work-tree=' + identity.path, '-c', 'core.fsmonitor=false', ...args], {
        cwd: identity.path, signal, timeout: 5000, maxBuffer: 70_000, windowsHide: true, encoding: 'buffer',
        env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: process.env.TEMP ?? '', TMP: process.env.TMP ?? '',
          GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
          GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ATTR_NOSYSTEM: '1' }
      })).stdout;
    } catch { signal.throwIfAborted(); throw new Error('GIT_HISTORICAL_DIFF_UNAVAILABLE'); }
  };
  const blob = async (revision: string | null) => {
    if (!revision) return '';
    const record = (await git(['ls-tree', '-z', revision, '--', path])).toString('utf8');
    if (!record) throw new Error('GIT_HISTORICAL_DIFF_UNAVAILABLE');
    const match = /^(100644|100755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t([^\0]+)\0$/u.exec(record);
    if (!match || match[3] !== path) throw new Error('GIT_HISTORICAL_DIFF_UNAVAILABLE');
    const bytes = await git(['cat-file', 'blob', match[2]!]);
    if (bytes.length > 65536 || bytes.includes(0)) throw new Error('GIT_HISTORICAL_DIFF_TOO_LARGE');
    const hash = createHash(match[2]!.length === 40 ? 'sha1' : 'sha256').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    if (hash !== match[2]) throw new Error('GIT_HISTORICAL_DIFF_UNAVAILABLE');
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new Error('GIT_HISTORICAL_DIFF_UNAVAILABLE'); }
    if (containsLikelySecretContent(text)) throw new Error('WORKSPACE_PRIVATE_CONTENT_BLOCKED');
    return text;
  };
  const before = entry.status === 'A' ? '' : await blob(review.firstParent);
  const after = entry.status === 'D' ? '' : await blob(commit);
  const diff = compareHistoricalText(before, after);
  // Revalidate repository boundary, reachability and HEAD after reading immutable blobs.
  const current = await readWorkspaceGitCommitFiles(identity, signal, commit, head);
  if (current.firstParent !== review.firstParent || !current.files.some(file => file.path === path && file.status === entry.status)) {
    throw new Error('GIT_HISTORY_CHANGED');
  }
  return { head, commit, firstParent: review.firstParent, path, status: entry.status, ...diff };
}
