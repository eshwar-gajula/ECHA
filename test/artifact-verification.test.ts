import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createApi } from '../src/api.js';
import { Store } from '../src/storage.js';
import { Value } from 'typebox/value';
import { artifactVerificationResponseSchema } from '../src/artifact-verification-contracts.js';
import { generateGatewayOpenApi } from '../src/task-contracts.js';

test('artifact verification records scoped revision evidence and detects corruption', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Verification');
    const foreign = store.createProject('Foreign');
    const conversation = store.createConversation(project.id, 'Source');
    const message = store.addMessage(project.id, conversation.id, 'assistant', '# Saved evidence');
    const artifact = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'create')!.artifact;
    const sessionValue = randomBytes(32).toString('hex');
    const app = createApi(store, sessionValue);
    const headers = { authorization: `Bearer ${sessionValue}` };
    const base = `/v1/projects/${project.id}/artifacts/${artifact.id}/versions/1`;
    assert.equal((await app.request(`${base}/verify`, { method: 'POST' })).status, 401);
    assert.equal((await app.request(`${base.replace(project.id, foreign.id)}/verify`, { method: 'POST', headers })).status, 404);
    assert.equal((await app.request(`${base}/verification`, { headers })).status, 404);
    const response = await app.request(`${base}/verify`, { method: 'POST', headers });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(Value.Check(artifactVerificationResponseSchema, payload), true);
    const { verification } = payload;
    assert.equal(verification.outcome, 'passed');
    assert.deepEqual(verification.checks, { content: true, encoding: true, ancestry: true, current: true });
    assert.equal(verification.actualSha256, artifact.sha256);
    assert.equal((await (await app.request(`${base}/verification`, { headers })).json()).verification.id, verification.id);
    const revision = store.saveProjectArtifactVersion(project.id, artifact.id,
      { content: '# Second revision', expectedVersion: 1, expectedSha256: artifact.sha256 }, 'revision')!.artifact;
    assert.equal(store.verifyProjectArtifactVersion(project.id, artifact.id, 2)?.outcome, 'passed');
    store.db.prepare('UPDATE project_artifacts SET content=? WHERE project_id=? AND id=?')
      .run(Buffer.alloc(revision.byteLength, 0x78), project.id, artifact.id);
    assert.equal(store.verifyProjectArtifactVersion(project.id, artifact.id, 1)?.checks.current, false);
    store.db.prepare('UPDATE project_artifact_versions SET content=? WHERE project_id=? AND artifact_id=? AND version=1')
      .run(Buffer.alloc(artifact.byteLength, 0x78), project.id, artifact.id);
    const corrupt = store.verifyProjectArtifactVersion(project.id, artifact.id, 1)!;
    assert.equal(Value.Check(artifactVerificationResponseSchema, { verification: corrupt }), true);
    assert.equal(corrupt.outcome, 'failed');
    assert.equal(corrupt.checks.content, false);
    assert.equal(store.getLatestArtifactVerification(project.id, artifact.id, 1)?.id, corrupt.id);
    assert.equal(store.getLatestArtifactVerification(foreign.id, artifact.id, 1), undefined);
  } finally { store.close(); }
});

test('artifact verification routes publish the same response schema as the runtime contract', () => {
  const api = generateGatewayOpenApi();
  const prefix = '/v1/projects/{projectId}/artifacts/{artifactId}/versions/{version}';
  const verify = api.paths[`${prefix}/verify` as keyof typeof api.paths];
  const latest = api.paths[`${prefix}/verification` as keyof typeof api.paths];
  assert.ok('post' in verify && 'get' in latest);
  assert.deepEqual(verify.post.responses[200].content['application/json'].schema, artifactVerificationResponseSchema);
  assert.deepEqual(latest.get.responses[200].content['application/json'].schema, artifactVerificationResponseSchema);
});

test('stored verification evidence fails closed when malformed, inconsistent, oversized or misbound', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Receipt integrity'), foreign = store.createProject('Foreign');
    const conversation = store.createConversation(project.id, 'Source');
    const message = store.addMessage(project.id, conversation.id, 'assistant', '# Evidence');
    const artifact = store.createProjectArtifactFromMessage(project.id, conversation.id, message.id, 'create')!.artifact;
    const receipt = store.verifyProjectArtifactVersion(project.id, artifact.id, 1)!;
    const sessionValue = randomBytes(32).toString('hex');
    const app = createApi(store, sessionValue), headers = { authorization: `Bearer ${sessionValue}` };
    const route = `/v1/projects/${project.id}/artifacts/${artifact.id}/versions/1/verification`;
    const update = store.db.prepare('UPDATE artifact_verifications SET receipt=? WHERE id=?');
    // Simulate damaged database pages as well as valid JSON with invalid semantics.
    store.db.exec('PRAGMA ignore_check_constraints=ON');
    const variants = [
      '{', ' '.repeat(4097), JSON.stringify({ ...receipt, projectId: foreign.id }),
      JSON.stringify({ ...receipt, version: 2 }), JSON.stringify({ ...receipt, checkedAt: '2024-01-01T00:00:00.000Z' }),
      JSON.stringify({ ...receipt, outcome: 'failed' }),
      JSON.stringify({ ...receipt, checks: { ...receipt.checks, content: false } }),
      JSON.stringify({ ...receipt, actualSha256: null }),
      JSON.stringify({ ...receipt, extra: 'unexpected' })
    ];
    for (const value of variants) {
      update.run(value, receipt.id);
      assert.throws(() => store.getLatestArtifactVerification(project.id, artifact.id, 1), /ARTIFACT_VERIFICATION_CORRUPT/u);
      const response = await app.request(route, { headers });
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: 'ARTIFACT_VERIFICATION_FAILED' });
    }
    update.run(JSON.stringify(receipt), receipt.id);
    const response = await app.request(route, { headers });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).verification, receipt);
    assert.equal((await app.request(route.replace(project.id, foreign.id), { headers })).status, 404);
  } finally { store.close(); }
});
