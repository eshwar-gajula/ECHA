import assert from 'node:assert/strict';
import { test } from 'node:test';
import { containsLikelySecretContent, isIgnoredWorkspaceDirectory, isPrivateWorkspacePath, isSearchableWorkspaceFile } from '../src/workspace-policy.js';

test('workspace paths reject private files and private or generated directories case insensitively', () => {
  for (const path of ['.env', '.ENV.local', '.npmrc', 'src/private-key.pem', 'secrets/token.txt', 'node_modules/pkg/readme.md', 'project/.DATA/provider.json']) {
    assert.equal(isPrivateWorkspacePath(path), true, path);
  }
  for (const directory of ['.git', 'target', 'Coverage', 'aws-credentials']) assert.equal(isIgnoredWorkspaceDirectory(directory), true, directory);
  assert.equal(isPrivateWorkspacePath('src/README.md'), false);
});

test('search file allowlist excludes binary, credential, and unsupported filenames', () => {
  assert.equal(isSearchableWorkspaceFile('README.md'), true);
  assert.equal(isSearchableWorkspaceFile('Dockerfile'), true);
  assert.equal(isSearchableWorkspaceFile('report.pdf'), false);
  assert.equal(isSearchableWorkspaceFile('.env.example'), false);
  assert.equal(isSearchableWorkspaceFile('provider-api-key.json'), false);
});

test('likely secret content is withheld from direct workspace reads and searches', () => {
  for (const value of [
    'authorization: Bearer very-secret-token-value',
    'api_key = sk-12345678901234567890',
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    'AKIA1234567890ABCDEF'
  ]) assert.equal(containsLikelySecretContent(value), true, value);
  assert.equal(containsLikelySecretContent('This README explains how task cancellation works.'), false);
});
