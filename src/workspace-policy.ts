import { extname } from 'node:path';
import { redactSecrets } from './secret-redaction.js';

const ignoredDirectories = new Set([
  '.git', '.hg', '.svn', '.data', 'node_modules', 'dist', 'build', 'coverage', '.next', '.turbo', 'target',
  '.venv', 'venv', 'vendor', 'bin', 'obj', '.cache', 'tmp', 'temp'
]);
const privateBasename = /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc)$/i;
const privateWords = /(?:^|[._-])(?:credential|credentials|secret|secrets|password|token|private|api[_-]?key|access[_-]?key|refresh[_-]?token|id_rsa|id_ed25519)(?:[._-]|$)/i;
const privateDirectory = /(?:^|[._-])(?:\.?data|ssh|aws|azure|kube|gnupg|secrets?|credentials?|private|tokens?|keys?)(?:[._-]|$)/i;
const searchableExtensions = new Set([
  '.md', '.mdx', '.txt', '.rst', '.adoc', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.xml', '.csv',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.py', '.rs', '.go', '.java', '.cs', '.c', '.h', '.cpp', '.hpp',
  '.sh', '.ps1', '.bat', '.cmd', '.css', '.scss', '.html', '.sql', '.properties', '.gradle', '.graphql', '.proto'
]);
const searchableBasenames = new Set(['readme', 'makefile', 'dockerfile', '.gitignore', '.dockerignore']);
const likelySecretContent = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{20,})\b/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\b(?:authorization\s*[:=]\s*["']?\s*)?bearer\s+[A-Za-z0-9._~+/-]+/i,
  /\bauthorization\s*[:=]\s*["']?\s*basic\s+[A-Za-z0-9+/=]+/i,
  /\b(?:api[_-]?(?:key|token)|(?:access|refresh)[_-]?token|token|secret|password|client[_-]?secret)\b["']?\s*[:=]\s*["']?(?:bearer\s+)?[^\s"'`,;]+/i
];

export function isIgnoredWorkspaceDirectory(name: string): boolean {
  const lower = name.toLocaleLowerCase();
  return ignoredDirectories.has(lower) || privateDirectory.test(name) || privateWords.test(name);
}

export function isPrivateWorkspacePath(path: string): boolean {
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.some(isIgnoredWorkspaceDirectory)) return true;
  const basename = parts.at(-1) ?? '';
  return privateBasename.test(basename) || privateWords.test(basename);
}

export function isSearchableWorkspaceFile(name: string): boolean {
  const lower = name.toLocaleLowerCase();
  return !isPrivateWorkspacePath(name) && (searchableBasenames.has(lower) || searchableExtensions.has(extname(lower)));
}

export function containsLikelySecretContent(content: string): boolean {
  return likelySecretContent.some(pattern => pattern.test(content)) || redactSecrets(content) !== content;
}
