import { scanSecretFiles } from '../src/secret-leak-scan.js';

// Usage: pnpm exec tsx scripts/scan-secret-files.ts <root> <relative-file> [...]
// Output contains indexes only. Exit 0 means clean, 1 means findings, and 2 means incomplete coverage.
const [root, ...files] = process.argv.slice(2);
if (!root || !files.length) {
  process.stderr.write('Usage: scan-secret-files <root> <relative-file> [...]\n');
  process.exitCode = 2;
} else {
  try {
    const results = await scanSecretFiles(root, files);
    process.stdout.write(JSON.stringify({ results }) + '\n');
    process.exitCode = results.some(result => result.status === 'unscanned') ? 2
      : results.some(result => result.status === 'finding') ? 1 : 0;
  } catch {
    process.stderr.write('Secret scan could not complete.\n');
    process.exitCode = 2;
  }
}
