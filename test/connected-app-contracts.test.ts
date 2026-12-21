import assert from 'node:assert/strict';
import test from 'node:test';
import { Value } from 'typebox/value';
import { connectedAppOpenApiPaths } from '../src/connected-app-contracts.js';

test('connected app contract covers every mounted read-only connector route and bounded input', () => {
  assert.equal(Object.keys(connectedAppOpenApiPaths).length, 7);
  const github = connectedAppOpenApiPaths['/v1/projects/{projectId}/connectors/github/repositories'];
  const calendar = connectedAppOpenApiPaths['/v1/projects/{projectId}/connectors/google-calendar/events'];
  assert.equal(github.get.operationId, 'listGitHubConnectorRepositories');
  assert.equal(calendar.get.operationId, 'listGoogleCalendarConnectorEvents');
  assert.equal(github.parameters[1]?.schema.maximum, 1000);
  assert.equal(calendar.parameters[1]?.schema.maximum, 10);
  const revoke = connectedAppOpenApiPaths['/v1/projects/{projectId}/connectors/google-calendar/revoke'];
  const body = revoke.post.requestBody.content['application/json'].schema;
  assert.equal(Value.Check(body, { confirmGrantRevocation: true }), true);
  assert.equal(Value.Check(body, { confirmGrantRevocation: false }), false);
  assert.equal(Value.Check(body, { confirmGrantRevocation: true, token: 'unsafe' }), false);
});

test('connector response schemas describe safe status, pages and redacted failures', () => {
  const github = connectedAppOpenApiPaths['/v1/projects/{projectId}/connectors/github'];
  const status = github.get.responses[200].content['application/json'].schema;
  assert.equal(Value.Check(status, { configured: false, connected: false, privacy: 'local-only' }), true);
  assert.equal(Value.Check(status, { configured: true, connected: true, privacy: 'cloud-assisted', login: 'sample' }), true);
  assert.equal(Value.Check(status, { configured: true, connected: true, privacy: 'cloud-assisted', token: 'private' }), false);
  const failure = github.get.responses[403].content['application/json'].schema;
  assert.equal(Value.Check(failure, { error: 'GITHUB_LOCAL_ONLY' }), true);
  assert.equal(Value.Check(failure, { error: 'GITHUB_RATE_LIMITED', retryAt: Date.now() }), true);
  assert.equal(Value.Check(failure, { error: 'GITHUB_AUTH_FAILED', credential: 'private' }), false);
  const events = connectedAppOpenApiPaths['/v1/projects/{projectId}/connectors/google-calendar/events'];
  const page = events.get.responses[200].content['application/json'].schema;
  assert.equal(Value.Check(page, { events: [], page: 1, nextPage: null, truncated: false,
    windowStart: '2026-01-01T00:00:00.000Z', windowEnd: '2026-01-08T00:00:00.000Z' }), true);
});
