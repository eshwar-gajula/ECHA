import assert from 'node:assert/strict';
import test from 'node:test';
import { privateMcpArguments } from '../src/mcp-argument-privacy.js';
import { isSensitiveCredentialField, redactJsonSecrets } from '../src/secret-redaction.js';
import { serializeSafeTelemetry } from '../src/telemetry-secret-guard.js';

test('opaque credentials in common provider and HTTP fields are protected at every boundary', () => {
  const names = ['AWS_SECRET_ACCESS_KEY', 'secretAccessKey', 'awsSecretAccessKey', 'id_token', 'idToken',
    'sessionToken', 'auth-token', 'bearerToken', 'Cookie', 'Set-Cookie', 'cookies', 'privateKey',
    'ssh_private_key', 'passphrase', 'X-API-Key', 'apiSecret'];
  for (const name of names) {
    const value = 'opaque-fixture-value';
    const input = { nested: [{ [name]: value }], description: 'ordinary text' };
    assert.equal(isSensitiveCredentialField(name), true, name);
    const expected = { nested: [{ [name]: '[REDACTED]' }], description: 'ordinary text' };
    assert.deepEqual(redactJsonSecrets(input), expected, name);
    assert.deepEqual(JSON.parse(serializeSafeTelemetry(input)), expected, name);
    assert.throws(() => privateMcpArguments(input), /MCP_CREDENTIAL_DISCLOSURE_DENIED/u, name);
    assert.equal(input.nested[0]![name], value, 'Input is unchanged');
  }
  for (const name of ['tokenCount', 'cookieCount', 'publicKey', 'accessKeyId', 'description']) {
    assert.equal(isSensitiveCredentialField(name), false, name);
    assert.deepEqual(privateMcpArguments({ [name]: 'ordinary' }), { [name]: 'ordinary' });
  }
});
