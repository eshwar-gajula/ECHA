import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';
import { captureWorkspaceDirectoryIdentity } from '../src/workspace-boundary.js';

const steps = [
  { id: 'inspect', objective: 'Inspect source', acceptance: 'Record source findings', dependsOn: [] },
  { id: 'summarize', objective: 'Summarize source', acceptance: 'Report summary', dependsOn: ['inspect'] }
];
const source = 'Original source contents';
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'echa-harness-plan-recovery-'));
  const root = join(dir, 'workspace');
  mkdirSync(root);
  writeFileSync(join(root, 'source.txt'), source);
  const path = join(dir, 'store.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Recovery');
    const task = store.createTask(project.id, 'Inspect and summarize');
    store.saveTaskPlan(project.id, task.id, 0, { steps });
    store.transitionTask(project.id, task.id, task.revision, 'running');
    store.setTaskWorkspaceIdentity(project.id, task.id, await captureWorkspaceDirectoryIdentity(root));
    const claim = { kind: 'workspace.readText' as const, path: 'source.txt', sha256: hash(source) };
    const first = store.claimTaskPlanStep(project.id, task.id, 1, 'inspect');
    store.finishTaskPlanStep(project.id, task.id, first, 'completed', undefined, { text: 'Source inspection findings', claims: [claim] });
    const second = store.claimTaskPlanStep(project.id, task.id, 1, 'summarize');
    store.finishTaskPlanStep(project.id, task.id, second, 'failed');
    const running = store.getTask(project.id, task.id)!;
    store.transitionTask(project.id, task.id, running.revision, 'blocked', 'Review remaining work');
    store.saveTaskPlan(project.id, task.id, 1, { steps }, { reuseCompletedStepIds: ['inspect'] });
    const blocked = store.getTask(project.id, task.id)!;
    const recovering = store.transitionTask(project.id, task.id, blocked.revision, 'recovering');
    store.transitionTask(project.id, task.id, recovering.revision, 'queued');
    store.close();
    store = new Store(path);
    return { dir, root, store, project, task, claim, cleanup() {
      store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } };
  } catch (error) {
    store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    throw error;
  }
}

function scriptedRegistry() {
  const prompts: string[] = [];
  const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'local-model', capabilities: ['chat', 'tools'] }] });
      prompts.push(String(init?.body));
      return Response.json({ choices: [{ message: { tool_calls: [{ type: 'function', function: {
        name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'Summary completed' })
      } }] } }] });
    }) as typeof fetch);
  return { registry, prompts };
}

test('reused completed step is rechecked before inference when its source changed', async () => {
  const fixtureData = await fixture();
  const { root, store, project, task } = fixtureData;
  try {
    writeFileSync(join(root, 'source.txt'), 'Changed source contents');
    const { registry, prompts } = scriptedRegistry();
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'failed');
    assert.match(result?.evidence ?? '', /TASK_PLAN_STEP_EVIDENCE_CHANGED/);
    assert.equal(prompts.length, 0);
    assert.deepEqual(store.getTaskWorkspaceCompletionClaims(project.id, task.id), []);
  } finally { fixtureData.cleanup(); }
});

test('unchanged reused step supplies scoped context and retains claims at independent review', async () => {
  const fixtureData = await fixture();
  const { root, store, project, task, claim } = fixtureData;
  try {
    const { registry, prompts } = scriptedRegistry();
    const result = await new Harness(store, registry, root).runNext(project.id,
      { privacy: 'local-only', workspaceRoot: root, taskId: task.id }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.equal(prompts.length, 1);
    assert.match(prompts[0]!, /Source inspection findings/);
    assert.match(prompts[0]!, /Current plan step summarize/);
    assert.deepEqual(store.getTaskWorkspaceCompletionClaims(project.id, task.id), [claim]);
    assert.match(result?.evidence ?? '', new RegExp(`sha256=${claim.sha256}`));
    assert.deepEqual(store.getCompletedTaskPlanEvidence(project.id, task.id, 2).map(item => item.stepId), ['inspect', 'summarize']);
  } finally { fixtureData.cleanup(); }
});
