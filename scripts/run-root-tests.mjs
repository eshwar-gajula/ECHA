import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { rootTestBatches } from './root-test-batches.mjs';

// The browser-task suite launches and tears down real isolated Windows browsers.
// Run it before other test files so its timing and crash recovery remain observable.
const directory = resolve('test');
const files = (await readdir(directory)).filter(name => name.endsWith('.test.ts')).sort();
const browser = 'browser-task.test.ts';
if (!files.includes(browser)) throw new Error('BROWSER_TEST_SUITE_MISSING');

let interrupted = false;
async function runTests(paths, concurrency) {
  const child = spawn(process.execPath, ['--import', 'tsx', '--test', `--test-concurrency=${concurrency}`,
    ...paths], { stdio: 'inherit', env: process.env });
  const interrupt = () => { interrupted = true; child.kill('SIGINT'); };
  const terminate = () => { interrupted = true; child.kill('SIGTERM'); };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  try {
    return await new Promise((resolveExit, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolveExit(code ?? (signal ? 1 : 0)));
    });
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', terminate);
  }
}

console.log('Running installed-browser task tests in isolation.');
const browserExit = await runTests([resolve(directory, browser)], 1);
let otherExit = 0;
const batches = rootTestBatches(files.filter(name => name !== browser).map(name => resolve(directory, name)));
for (const [index, batch] of batches.entries()) {
  if (interrupted) break;
  console.log(`Running remaining root test files, batch ${index + 1}/${batches.length}.`);
  const result = await runTests(batch, 4);
  if (result) otherExit = result;
}
process.exitCode = browserExit || otherExit || (interrupted ? 1 : 0);
