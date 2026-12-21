import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const document = resolve(root, 'docs/implementation/SUBSYSTEM_INVENTORY.md');
const responsibilities = ['Gateway', 'Authentication', 'Sessions', 'Conversation', 'Context', 'Prompts', 'Router', 'Registry',
  'Inference scheduler', 'Harness', 'Planning', 'Task orchestration', 'Workflows', 'Multi-agent', 'Tool registry', 'Tool execution',
  'MCP', 'Plugins', 'Skills', 'Connectors', 'Memory', 'Retrieval', 'Research', 'Browser', 'Windows computer use', 'Terminal',
  'Filesystem', 'Git', 'Engineering', 'Voice', 'Multimodal', 'Artifacts', 'Rich UI', 'Workspace', 'Personal agents', 'Automation',
  'Events', 'Scheduler', 'Daemon', 'Distributed workers', 'Permissions', 'Policies', 'Sandbox', 'Secrets', 'Verification',
  'Recovery', 'Notifications', 'Observability', 'Evaluations', 'Updates'];

/** Validate the inventory's structure and the repository files cited as evidence. */
export function checkSubsystemInventory(markdown, repositoryRoot = root, documentPath = document) {
  const errors = [];
  const rows = markdown.split(/\r?\n/u).filter(line => /^\|\s*\d+\s*\|/u.test(line));
  if (rows.length !== 50) errors.push(`Expected 50 subsystem rows, found ${rows.length}`);
  const names = new Set();
  for (const [index, line] of rows.entries()) {
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim());
    const id = String(index + 1).padStart(2, '0');
    if (cells.length !== 8) { errors.push(`${id}: expected 8 columns`); continue; }
    if (cells[0] !== id) errors.push(`${id}: unexpected ID ${cells[0]}`);
    if (cells[1] !== responsibilities[index]) errors.push(`${id}: expected responsibility ${responsibilities[index]}`);
    if (!cells[1] || names.has(cells[1].toLowerCase())) errors.push(`${id}: missing or duplicate responsibility`);
    names.add(cells[1].toLowerCase());
    if (!['Partial', 'Pending', 'Complete'].includes(cells[3])) errors.push(`${id}: invalid status`);
    for (const column of [1, 2, 3, 4, 5, 6, 7]) if (!cells[column]) errors.push(`${id}: empty column ${column + 1}`);
    if (cells[3] === 'Partial' && (cells[4] === '—' || cells[6] === '—')) errors.push(`${id}: partial status needs owner and evidence`);
    const references = [...line.matchAll(/`([^`]+)`/gu)].map(match => match[1])
      .filter(value => /^(?:src|test|web|native|scripts|docs|packaging)\//u.test(value))
      .map(value => ({ path: value.split(/\s/u)[0], base: repositoryRoot }));
    for (const match of line.matchAll(/\[[^\]]+\]\(([^)]+)\)/gu)) {
      const target = match[1];
      if (!/^(?:https?:|#|mailto:)/iu.test(target)) references.push({ path: target.split('#')[0], base: dirname(documentPath) });
    }
    for (const reference of references) {
      if (!reference.path) continue;
      const absolute = resolve(reference.base, reference.path);
      const rel = relative(repositoryRoot, absolute);
      // Links to the master specification in the parent directory are checked separately.
      if (rel.startsWith('..') || isAbsolute(rel)) { errors.push(`${id}: reference outside repository: ${reference.path}`); continue; }
      if (!existsSync(absolute) || !statSync(absolute).isFile()) errors.push(`${id}: missing file ${reference.path}`);
    }
    if (cells[3] === 'Complete' && (!references.length || cells[7] !== 'None')) errors.push(`${id}: complete status requires evidence and no remaining gap`);
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const errors = checkSubsystemInventory(readFileSync(document, 'utf8'));
  if (errors.length) { process.stderr.write(`${errors.join('\n')}\n`); process.exitCode = 1; }
  else process.stdout.write('Subsystem inventory: 50 rows and referenced files verified.\n');
}
