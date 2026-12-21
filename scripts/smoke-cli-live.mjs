import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Explicit opt-in live inference. All data and credentials are isolated.
const ollama = process.env.ECHA_TEST_OLLAMA_URL ?? 'http://127.0.0.1:11411/v1';
const provider = new URL(ollama);
assert.ok(provider.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(provider.hostname) &&
  !provider.username && !provider.password && !provider.search && !provider.hash);
const temp = await mkdtemp(join(tmpdir(), 'echa-cli-live-'));
const listener = createServer();
await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const token = randomBytes(32).toString('hex');
await mkdir(join(temp, 'workspaces'));
const env = {};
for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP']) if (process.env[key]) env[key] = process.env[key];
Object.assign(env, { ECHA_API_TOKEN: token, ECHA_PORT: String(port), ECHA_API_URL: 'http://127.0.0.1:' + port,
  ECHA_DB_PATH: join(temp, 'echa.db'), ECHA_WORKSPACE_ROOT: join(temp, 'workspaces'), ECHA_OLLAMA_URL: ollama });
const server = spawn(process.execPath, [resolve('dist/main.js')], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.resume(); server.stderr.resume();
const closed = new Promise(resolve => server.once('close', resolve));
const base = env.ECHA_API_URL;
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
try {
  const deadline = Date.now() + 60000;
  let ready = false;
  while (Date.now() < deadline && server.exitCode === null) {
    try { if ((await fetch(base + '/health', { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break; } } catch {}
    await delay(250);
  }
  assert.ok(ready, 'Isolated server did not start');
  const created = await fetch(base + '/v1/projects', { method: 'POST', headers, body: JSON.stringify({ name: 'CLI live smoke' }) });
  assert.equal(created.status, 201);
  const project = await created.json();
  const child = spawn(process.execPath, [resolve('dist/cli.js'), 'chat', project.id, 'Reply with the word READY.'],
    { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', errors = '';
  child.stdout.on('data', chunk => { output += String(chunk); });
  child.stderr.on('data', chunk => { errors += String(chunk); });
  const timeout = setTimeout(() => child.kill(), 310000);
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); }).finally(() => clearTimeout(timeout));
  assert.equal(code, 0, 'CLI failed without exposing provider output');
  assert.ok(output.trim().length > 0 && !output.includes(token) && !errors.includes(token), 'CLI output invalid');
  const list = await (await fetch(base + '/v1/projects/' + project.id + '/conversations', { headers })).json();
  const conversation = list.conversations[0];
  assert.ok(conversation);
  const messages = await (await fetch(base + '/v1/projects/' + project.id + '/conversations/' + conversation.id + '/messages', { headers })).json();
  assert.ok(messages.messages.some(message => message.role === 'assistant' && message.content.trim().length > 0));
  console.log('Live local Ollama CLI streaming and SQLite conversation persistence verified.');
} finally {
  server.kill();
  await Promise.race([closed, delay(10000, undefined, { ref: false })]);
  await rm(temp, { recursive: true, force: true });
}
