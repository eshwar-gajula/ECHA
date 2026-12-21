import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';

const objectId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

// Record only Git object IDs and status. Paths and Git output may contain
// private information and must never be written to a release manifest.
export function observeReleaseSource(directory) {
  const env = { ...process.env };
  // A caller's Git overrides must not redirect inspection to another repository.
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  env.GIT_OPTIONAL_LOCKS = '0';
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8', windowsHide: true,
      timeout: 15_000, maxBuffer: 16 * 1024 * 1024, env });
    if (result.error || result.status !== 0) throw new Error('GIT_UNAVAILABLE');
    return result.stdout;
  };
  try {
    const top = statSync(git('rev-parse', '--show-toplevel').trim(), { bigint: true });
    const requested = statSync(resolve(directory), { bigint: true });
    if (!top.isDirectory() || !requested.isDirectory() || top.dev !== requested.dev || top.ino !== requested.ino) return { state: 'unavailable' };
    const commit = git('rev-parse', '--verify', 'HEAD^{commit}').trim();
    const tree = git('rev-parse', '--verify', 'HEAD^{tree}').trim();
    if (!objectId.test(commit) || !objectId.test(tree)) return { state: 'unavailable' };
    const changes = git('status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none');
    // Git can hide changes to tracked files marked assume-unchanged or
    // skip-worktree. Such a checkout cannot be certified as clean.
    const flags = git('ls-files', '-v', '-z');
    const hidden = flags.split('\0').some(entry => entry && /^[a-zS] /.test(entry));
    // Detect a HEAD change during the observation itself.
    if (git('rev-parse', '--verify', 'HEAD^{commit}').trim() !== commit) return { state: 'unavailable' };
    return { state: changes.length || hidden ? 'dirty' : 'clean', commit, tree };
  } catch { return { state: 'unavailable' }; }
}

export function summarizeReleaseSource(before, after) {
  if (before.state === 'unavailable' || after.state === 'unavailable') return { state: 'unavailable' };
  if (before.commit !== after.commit || before.tree !== after.tree) return { state: 'changed' };
  return { state: before.state === 'clean' && after.state === 'clean' ? 'clean' : 'dirty',
    commit: before.commit, tree: before.tree };
}

export function validReleaseSource(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return false;
  const keys = Object.keys(source).sort().join(',');
  if (source.state === 'unavailable' || source.state === 'changed') return keys === 'state';
  return (source.state === 'clean' || source.state === 'dirty') && keys === 'commit,state,tree' &&
    typeof source.commit === 'string' && typeof source.tree === 'string' && objectId.test(source.commit) &&
    objectId.test(source.tree) && source.commit.length === source.tree.length;
}
