import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('gateway proxy has only worker POST locations and a deny-all default', async () => {
  const config = await readFile('infra/gateway/nginx.conf', 'utf8');
  assert.match(config, /location = \/worker\/v1\/claim\s*\{/u);
  assert.match(config, /location ~ "\^\/worker\/v1\/jobs\//u);
  const route = config.match(/location ~ "([^"]+)" \{/u)?.[1];
  assert.ok(route);
  const allowed = new RegExp(route.replace(/\{(\d+)\}/gu, '{$1}'), 'u');
  const job = '/worker/v1/jobs/12345678-1234-1234-1234-123456789abc/';
  for (const action of ['heartbeat', 'complete', 'abandon']) assert.match(job + action, allowed);
  for (const path of [job + 'cancel', job + 'abandon/extra', '/worker/v1/jobs/invalid/abandon',
    '/v1/projects', '/health']) assert.doesNotMatch(path, allowed);
  assert.equal((config.match(/if \(\$request_method != POST\) \{ return 404; \}/gu) ?? []).length, 2);
  assert.match(config, /location \/ \{ return 404; \}/u);
  assert.deepEqual([...config.matchAll(/proxy_pass\s+([^;]+);/gu)].map(match => match[1]),
    ['https://127.0.0.1:8767', 'https://127.0.0.1:8767']);
  assert.match(config, /proxy_ssl_verify on;/u);
  assert.match(config, /proxy_ssl_trusted_certificate \/etc\/echa-gateway\/tls\/upstream-ca\.pem;/u);
  assert.match(config, /ssl_protocols TLSv1\.2 TLSv1\.3;/u);
  assert.match(config, /access_log off;/u);
});
