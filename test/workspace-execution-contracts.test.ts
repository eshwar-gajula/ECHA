import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Value } from 'typebox/value';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadNativeWorkspaceAddon } from '../src/native-workspace.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';
import { validateWorkspaceSources } from '../src/workspace-validation.js';
import { parseWorkspaceTestQuery, workspaceBuildResponseSchema, workspaceExecutionOpenApiPaths,
  workspaceTestResponseSchema, workspaceValidateResponseSchema } from '../src/workspace-execution-contracts.js';

const hash = 'a'.repeat(64);
const validation = { diagnostics: [{ path: 'src/index.ts', line: 1, column: 2, code: 2322, message: 'Type mismatch', severity: 'error' }],
  filesChecked: 1, sourceFingerprint: hash, truncated: false, durationMs: 12, mode: 'bounded-typescript' };
const testResult = { exitCode: 0, timedOut: false, files: 2, tests: 1, sourceFingerprint: hash, snapshotFingerprint: hash,
  preparationFingerprint: hash, compilerVersion: '5.9.3',
  scope: 'all', selectedPaths: [], complete: true, truncated: false, output: 'ok', durationMs: 2 };

test('workspace execution schemas validate actual result shapes and reject missing evidence fields', () => {
  const build = { ...validation, build: { success: true, truncated: false, outputs: [{ path: 'index.js', bytes: 20, sha256: hash }] } };
  assert.equal(Value.Check(workspaceValidateResponseSchema, validation), true);
  assert.equal(Value.Check(workspaceBuildResponseSchema, build), true);
  assert.equal(Value.Check(workspaceTestResponseSchema, testResult), true);
  assert.equal(Value.Check(workspaceValidateResponseSchema, build), false);
  assert.equal(Value.Check(workspaceBuildResponseSchema, validation), false);
  assert.equal(Value.Check(workspaceBuildResponseSchema, { ...build, build: { ...build.build, outputs: [{ path: 'index.js', bytes: 1, sha256: 'bad' }] } }), false);
  const { snapshotFingerprint: _snapshot, ...missing } = testResult;
  assert.equal(Value.Check(workspaceTestResponseSchema, missing), false);
  assert.equal(Value.Check(workspaceTestResponseSchema, { ...testResult, scope: 'selected', selectedPaths: ['a.test.ts'], complete: false }), true);
  assert.equal(Value.Check(workspaceTestResponseSchema, { ...testResult, output: 'x'.repeat(16001) }), false);
});

test('test query accepts bounded exact selections and rejects ambiguous or unsafe inputs', () => {
  assert.deepEqual(parseWorkspaceTestQuery(new URLSearchParams()), {});
  assert.deepEqual(parseWorkspaceTestQuery(new URLSearchParams('environment=container&path=src%2Fa.test.ts&path=b.spec.js')),
    { paths: ['src/a.test.ts', 'b.spec.js'] });
  assert.deepEqual(parseWorkspaceTestQuery(new URLSearchParams('path=src%2FA.TEST.TS')), { paths: ['src/A.TEST.TS'] });
  for (const query of ['environment=host', 'environment=container&environment=container', 'path=', 'path=../a.test.ts',
    'path=a.test.ts&path=a.test.ts', 'path=*.test.ts', 'path=a.ts', 'other=1',
    Array.from({ length: 17 }, (_, i) => `path=${i}.test.ts`).join('&')]) {
    assert.throws(() => parseWorkspaceTestQuery(new URLSearchParams(query)), undefined, query);
  }
});

test('published execution paths use the same runtime schemas and document repeated path parameters', () => {
  const paths = workspaceExecutionOpenApiPaths;
  const base = '/v1/projects/{projectId}/tasks/{taskId}/workspace';
  const validate = paths[`${base}/validate`]!, build = paths[`${base}/build`]!, run = paths[`${base}/test`]!;
  assert.equal(validate.post.responses[200].content['application/json'].schema, workspaceValidateResponseSchema);
  assert.equal(build.post.responses[200].content['application/json'].schema, workspaceBuildResponseSchema);
  assert.equal(run.post.responses[200].content['application/json'].schema, workspaceTestResponseSchema);
  assert.ok(run.post.parameters.some(parameter => parameter.name === 'path' && parameter.explode === true));
});

const addon = loadNativeWorkspaceAddon();
test('real compiler validation and build results satisfy published schemas', { skip: !addon }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-execution-contract-'));
  try {
    writeFileSync(join(root, 'index.ts'), 'export const value: number = "wrong";');
    const identity = await captureWorkspaceDirectoryIdentity(root); assert.ok(identity);
    const capability = addon!.openWorkspaceRoot(identity.path, identity.device, identity.inode);
    try {
      const signal = new AbortController().signal;
      const checked = await validateWorkspaceSources(identity, capability, addon!, signal);
      assert.equal(Value.Check(workspaceValidateResponseSchema, checked), true);
      assert.ok(checked.diagnostics.some(item => item.code === 2322));
      writeFileSync(join(root, 'index.ts'), 'export const value: number = 42;');
      const built = await validateWorkspaceSources(identity, capability, addon!, signal, true);
      assert.equal(Value.Check(workspaceBuildResponseSchema, built), true);
      assert.equal(built.build?.success, true);
    } finally { capability.close?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
