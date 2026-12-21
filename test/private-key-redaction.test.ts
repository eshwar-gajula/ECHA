import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redactSecrets } from '../src/secret-redaction.js';
import { scanSecretText } from '../src/secret-leak-scan.js';
import { serializeSafeTelemetry } from '../src/telemetry-secret-guard.js';

test('redacts complete and truncated private key blocks across supported PEM and PGP labels', () => {
  const material = 'fixtureKeyMaterial0123456789';
  for (const label of ['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY', 'OPENSSH PRIVATE KEY',
    'ENCRYPTED PRIVATE KEY', 'PGP PRIVATE KEY BLOCK']) {
    const header = `-----BEGIN ${label}-----`, footer = `-----END ${label}-----`;
    for (const suffix of [footer, '', '-----END OTHER PRIVATE KEY-----']) {
      const input = `before\n${header}\r\n${material}\r\n${suffix}`;
      assert.equal(redactSecrets(input), 'before\n[REDACTED]');
      assert.deepEqual(scanSecretText(input), ['credential-pattern']);
      assert.ok(!serializeSafeTelemetry({ message: input }).includes(material));
    }
    assert.equal(redactSecrets(`${header}\n${material}\n${footer}\nafter`), '[REDACTED]\nafter');
  }
});

test('preserves public certificates and public keys while redacting multiple private blocks', () => {
  const publicText = '-----BEGIN CERTIFICATE-----\npublic\n-----END CERTIFICATE-----\n' +
    '-----BEGIN PUBLIC KEY-----\npublic\n-----END PUBLIC KEY-----';
  assert.equal(redactSecrets(publicText), publicText);
  const boundary = (kind: string) => ['-----', kind, ' PRIVATE KEY', '-----'].join('');
  const key = boundary('BEGIN') + '\nfixture\n' + boundary('END');
  assert.equal(redactSecrets(`${key}\n${key}`), '[REDACTED]\n[REDACTED]');
});
