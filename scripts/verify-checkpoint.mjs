import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkpointCommands, inspectCheckpointWorktree } from './checkpoint-verification.mjs';

// Logs stay in the invoking checkout's ignored .data directory. The selected
// worktree remains clean throughout verification.
const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const selected = process.argv[2];
if (!selected || process.argv.length !== 3) throw new Error('Usage: node scripts/verify-checkpoint.mjs <clean-worktree>');
const { root, revision } = inspectCheckpointWorktree(selected);
const data = resolve(project, '.data');
const rootRelative = relative(root, data);
if (!rootRelative || (!rootRelative.startsWith('..' + sep) && rootRelative !== '..' && !isAbsolute(rootRelative))) {
  throw new Error('CHECKPOINT_LOGS_MUST_BE_OUTSIDE_WORKTREE');
}
const commands = await checkpointCommands(root);
mkdirSync(data, { recursive: true });
const prefix = resolve(data, 'checkpoint-' + revision);
const results = {};
let interrupted = false;
let child;
const interrupt = () => { interrupted = true; child?.kill(); };
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
try {
  for (const command of commands) {
    if (interrupted || inspectCheckpointWorktree(root).revision !== revision) throw new Error('CHECKPOINT_SOURCE_CHANGED');
    const output = createWriteStream(prefix + '-' + command.name + '.log', { flags: 'w' });
    child = spawn(process.execPath, command.args, { cwd: command.cwd, windowsHide: true,
      env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(output, { end: false }); child.stderr.pipe(output, { end: false });
    const code = await new Promise((done, fail) => { child.once('error', fail); child.once('close', (status, signal) => done(status ?? (signal ? 1 : 1))); });
    child = undefined;
    await new Promise(done => output.end(done));
    let clean = false;
    try { clean = inspectCheckpointWorktree(root).revision === revision; } catch { /* report changed source */ }
    results[command.name] = { code, revision, clean };
    writeFileSync(prefix + '-status.json', JSON.stringify(results, null, 2) + '\n');
    console.log(command.name, code, clean ? 'clean' : 'source changed');
    if (!clean) throw new Error('CHECKPOINT_SOURCE_CHANGED');
  }
  if (Object.values(results).some(result => result.code !== 0) || interrupted) process.exitCode = 1;
} finally {
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
}
