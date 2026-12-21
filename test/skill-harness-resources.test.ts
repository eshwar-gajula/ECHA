import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { Store } from '../src/storage.js';

test('harness loads only a requested selected-skill resource through its scoped tool', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-skill-tool-'));
  const skillDirectory = join(root, '.echa', 'skills', 'research');
  mkdirSync(join(skillDirectory, 'references'), { recursive: true });
  mkdirSync(join(skillDirectory, 'examples'), { recursive: true });
  mkdirSync(join(skillDirectory, 'scripts'), { recursive: true });
  writeFileSync(join(skillDirectory, 'SKILL.md'), [
    '---',
    'name: research-workflow',
    'description: Use for research evidence reviews and cited reports.',
    'activation-keywords: [research, evidence]',
    '---',
    'Follow the project research workflow.'
  ].join('\n'), 'utf8');
  writeFileSync(join(skillDirectory, 'references', 'citation-guide.md'), 'selected-reference-only-marker', 'utf8');
  writeFileSync(join(skillDirectory, 'examples', 'report.md'), 'unrequested-example-secret-marker', 'utf8');
  writeFileSync(join(skillDirectory, 'scripts', 'setup.ps1'), 'Write-Output "script-must-not-load-or-run"', 'utf8');

  const store = new Store(':memory:');
  let chatRequest = 0;
  const capturedBodies: Array<Record<string, unknown>> = [];
  const toolCalls = [
    { name: 'skill_loadResources', arguments: JSON.stringify({ paths: ['references/citation-guide.md'] }) },
    { name: 'skill_loadResources', arguments: JSON.stringify({ paths: ['references/citation-guide.md'] }) },
    { name: 'task_recordCompletion', arguments: JSON.stringify({ evidence: 'The selected reference was applied.' }) }
  ];
  const models = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
    (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'skill-test-model', capabilities: ['chat', 'tools'] }] });
      capturedBodies.push(JSON.parse(String(init?.body ?? 'null')) as Record<string, unknown>);
      const tool = toolCalls[chatRequest++];
      return Response.json({ choices: [{ message: { tool_calls: tool ? [{ type: 'function', function: tool }] : [] } }] });
    }) as typeof fetch);
  const project = store.createProject('Skill resources');
  const task = store.createTask(project.id, 'Prepare a research report with evidence.');
  const harness = new Harness(store, models, root);
  try {
    const result = await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: root }, () => {});
    assert.equal(result?.state, 'verifying');
    assert.equal(chatRequest, 3);
    const firstRequest = capturedBodies[0]!;
    const initialContext = JSON.stringify(firstRequest.messages);
    assert.match(initialContext, /references\/citation-guide\.md/);
    assert.doesNotMatch(initialContext, /selected-reference-only-marker/);
    assert.doesNotMatch(initialContext, /unrequested-example-secret-marker/);
    assert.doesNotMatch(JSON.stringify(firstRequest.tools), /scripts\/setup\.ps1/);
    const functions = (firstRequest.tools as Array<{ function?: { name?: string; parameters?: { properties?: { paths?: { items?: { enum?: string[] } } } } } }>);
    const loader = functions.find(tool => tool.function?.name === 'skill_loadResources')?.function;
    assert.ok(loader, 'selected skills with resources expose the scoped loader tool');
    assert.deepEqual(loader.parameters?.properties?.paths?.items?.enum, ['references/citation-guide.md', 'examples/report.md'].sort());
    const secondContext = JSON.stringify(capturedBodies[1]?.messages);
    assert.match(secondContext, /selected-reference-only-marker/);
    assert.doesNotMatch(secondContext, /unrequested-example-secret-marker/);
    assert.doesNotMatch(secondContext, /script-must-not-load-or-run/);
    assert.doesNotMatch(JSON.stringify(capturedBodies[1]?.tools), /references\/citation-guide\.md/,
      'already loaded paths are removed from later model-facing tool schemas');
    const thirdContext = JSON.stringify(capturedBodies[2]?.messages);
    assert.match(thirdContext, /alreadyLoaded/);
    assert.match(thirdContext, /references\/citation-guide\.md/);
    const resourceEffect = store.getToolEffect(task.id, `${task.id}:skill.loadResources:0:0`);
    assert.equal(resourceEffect?.toolId, 'skill.loadResources');
    assert.equal(resourceEffect?.state, 'succeeded');
    const duplicateEffect = store.getToolEffect(task.id, `${task.id}:skill.loadResources:1:0`);
    assert.equal(duplicateEffect?.toolId, 'skill.loadResources');
    assert.equal(duplicateEffect?.state, 'succeeded');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
