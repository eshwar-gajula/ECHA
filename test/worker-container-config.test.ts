import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import ts from 'typescript-compiler';

const read = (path: string) => readFile(resolve(path), 'utf8');

test('worker image uses an isolated build and hardened runtime', async () => {
  const dockerfile = await read('infra/worker/Dockerfile');
  const compose = await read('infra/worker/compose.yaml');
  const ignore = await read('.dockerignore');
  assert.match(dockerfile, /npm ci --ignore-scripts/u);
  assert.match(dockerfile, /USER node/u);
  assert.doesNotMatch(dockerfile, /COPY\s+\.\s/u);
  assert.match(compose, /read_only: true/u);
  assert.match(compose, /cap_drop:\s+- ALL/u);
  assert.match(compose, /no-new-privileges:true/u);
  assert.match(compose, /ECHA_WORKER_SECRET_FILE:\?/u);
  assert.match(compose, /ECHA_WORKER_CAPABILITY: \$\{ECHA_WORKER_CAPABILITY:-text-summary\}/u);
  assert.doesNotMatch(compose, /ECHA_WORKER_TOKEN:/u);
  assert.match(ignore, /^\*\*/u);
  assert.match(ignore, /!src\/remote-worker-main\.ts/u);
  assert.doesNotMatch(ignore, /!src\/\*\*/u);
});

test('container entrypoint rejects insecure endpoints and injected credentials without disclosing values', () => {
  for (const config of [
    { ECHA_WORKER_ENDPOINT: 'http://127.0.0.1:8767' },
    { ECHA_WORKER_ENDPOINT: 'https://example.invalid', ECHA_WORKER_TOKEN: 'private-value' },
    { ECHA_WORKER_ENDPOINT: 'https://example.invalid', NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { ECHA_WORKER_ENDPOINT: 'https://example.invalid', ECHA_WORKER_PROCESSOR: 'ollama' },
    { ECHA_WORKER_ENDPOINT: 'https://example.invalid', ECHA_WORKER_CAPABILITY: 'arbitrary' }
  ]) {
    const result = spawnSync(process.execPath, ['infra/worker/entrypoint.mjs'], {
      encoding: 'utf8', timeout: 5000, env: { ...process.env, ...config }
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /INVALID_WORKER_CONTAINER_CONFIGURATION/u);
    assert.doesNotMatch(result.stderr, /private-value|example\.invalid/u);
  }
});

test('worker image includes the complete local dependency closure in its explicit build allowlist', async () => {
  const dockerfile = (await read('infra/worker/Dockerfile')).replace(/\\\r?\n\s*/gu, ' ');
  const ignore = await read('.dockerignore');
  const copy = dockerfile.split(/\r?\n/u).find(line => /^COPY src\//u.test(line));
  assert.ok(copy, 'Expected an explicit source COPY');
  const copied = new Set(copy.split(/\s+/u).filter(part => part.startsWith('src/')));
  // The processor is loaded through a worker URL rather than a static import.
  const queue = ['remote-worker-main.ts', 'remote-worker-processor-thread.ts'];
  const seen = new Set<string>();
  while (queue.length) {
    const name = queue.pop()!;
    if (seen.has(name)) continue;
    seen.add(name);
    assert.ok(copied.has(`src/${name}`), `${name} is missing from Dockerfile COPY`);
    assert.ok(ignore.split(/\r?\n/u).includes(`!src/${name}`), `${name} is missing from .dockerignore`);
    const source = await read(`src/${name}`);
    for (const dependency of ts.preProcessFile(source, true, true).importedFiles) {
      if (dependency.fileName.startsWith('node:')) continue;
      assert.match(dependency.fileName, /^\.\/[\w-]+\.js$/u, 'Worker must not depend on unbundled packages or paths');
      queue.push(dependency.fileName.slice(2).replace(/\.js$/u, '.ts'));
    }
  }
  assert.deepEqual([...copied].sort(), [...seen].map(name => `src/${name}`).sort(), 'Avoid copying unrelated source');
});
