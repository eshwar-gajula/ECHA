import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopedSkillRegistry } from '../src/scoped-skills.js';
import { getBundledPlugin } from '../src/plugins.js';
import { Store } from '../src/storage.js';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';

function writeSkill(root: string, folder: string, name: string, version: string, body: string) {
  const directory = join(root, '.echa', 'skills', folder);
  mkdirSync(join(directory, 'references'), { recursive: true });
  writeFileSync(join(directory, 'SKILL.md'), `---\nname: ${name}\ndescription: Research evidence review\nversion: ${version}\nactivation-keywords: [research evidence]\n---\n${body}`);
  writeFileSync(join(directory, 'references', 'guide.md'), body + ' reference');
}

test('scoped skill catalog resolves overrides and versions before selectively loading resources', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-scoped-skills-'));
  const projectRoot = join(root, 'project'), userRoot = join(root, 'user');
  mkdirSync(projectRoot); mkdirSync(userRoot);
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Scoped'), other = store.createProject('Other');
    const manifest = getBundledPlugin('echa.sample.research-tools')!;
    store.installProjectPlugin(project.id, manifest);
    store.setProjectPluginStatus(project.id, manifest.id, 'enabled', ['skills.read']);
    store.installProjectPlugin(other.id, manifest);
    store.setProjectPluginStatus(other.id, manifest.id, 'enabled', ['skills.read']);
    writeSkill(projectRoot, 'old', 'research-brief', '1.0.0', 'old');
    writeSkill(projectRoot, 'new', 'research-brief', '2.0.0', 'project');
    writeSkill(userRoot, 'user', 'research-brief', '9.0.0', 'user override');
    writeSkill(userRoot, 'user-only', 'user-research', '1.0.0', 'user');
    const registry = new ScopedSkillRegistry({ projectId: project.id, projectRoot, userRoot,
      listPlugins: () => [...store.listProjectPlugins(project.id)!, ...store.listProjectPlugins(other.id)!],
      getPlugin: id => store.getProjectPlugin(project.id, id) });
    const catalog = await registry.discover();
    assert.deepEqual(catalog.map(item => [item.name, item.scope, item.version]), [
      ['research-brief', 'project', '2.0.0'], ['user-research', 'user', '1.0.0']
    ]);
    assert.ok(catalog.every(item => !('instructions' in item)));
    const skill = await registry.load(catalog[0]!);
    assert.ok(skill);
    assert.equal(skill.instructions, 'project');
    assert.equal((await registry.loadResources(skill, ['references/guide.md']))?.[0]?.content, 'project reference');
    assert.equal(await registry.load({ ...catalog[0]! }), undefined, 'forged catalog handles are rejected');
    assert.equal(await registry.loadResources({ ...skill }, ['references/guide.md']), undefined);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('plugin skill grant and configuration are rechecked at load, and ambiguous versions fail closed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-scoped-skills-'));
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Scoped');
    const manifest = getBundledPlugin('echa.sample.research-tools')!;
    store.installProjectPlugin(project.id, manifest);
    const registry = new ScopedSkillRegistry({ projectId: project.id, projectRoot: root,
      listPlugins: () => store.listProjectPlugins(project.id)!, getPlugin: id => store.getProjectPlugin(project.id, id) });
    assert.deepEqual(await registry.discover(), []);
    store.setProjectPluginStatus(project.id, manifest.id, 'enabled', ['skills.read']);
    const plugin = (await registry.discover())[0]!;
    assert.equal(plugin.scope, 'plugin');
    const loaded = await registry.load(plugin);
    assert.match(loaded?.instructions ?? '', /at most 8 sources/u);
    store.setProjectPluginConfiguration(project.id, manifest.id, { maxSources: 4 });
    assert.equal(await registry.load(plugin), undefined, 'stale configuration must be rediscovered');
    const current = (await registry.discover())[0]!;
    store.setProjectPluginStatus(project.id, manifest.id, 'revoked');
    assert.equal(await registry.load(current), undefined);
    writeSkill(root, 'one', 'duplicate', '1.0.0', 'one');
    writeSkill(root, 'two', 'duplicate', '1.0.0', 'two');
    assert.deepEqual(await registry.discover(), []);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(registry.discover(controller.signal));
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

function modelFixture(onRequest: (body: Record<string, unknown>) => unknown) {
  return new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }], (async (input, init) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] });
    return Response.json(onRequest(JSON.parse(String(init?.body)) as Record<string, unknown>));
  }) as typeof fetch);
}

const completion = (argumentsText = '{"evidence":"captured"}') => ({ choices: [{ message: { tool_calls: [
  { type: 'function', function: { name: 'task_recordCompletion', arguments: argumentsText } }
] } }] });

test('native harness selects project over user and plugin, and only uses configured user roots', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-scoped-harness-'));
  const projectRoot = join(root, 'project'), userRoot = join(root, 'user');
  mkdirSync(projectRoot); mkdirSync(userRoot);
  const store = new Store(':memory:');
  try {
    writeSkill(projectRoot, 'project', 'research-brief', '1.0.0', 'PROJECT-SKILL-MARKER');
    writeSkill(userRoot, 'user', 'research-brief', '9.0.0', 'USER-SKILL-MARKER');
    const project = store.createProject('Scoped harness');
    const plugin = getBundledPlugin('echa.sample.research-tools')!;
    store.installProjectPlugin(project.id, plugin);
    store.setProjectPluginStatus(project.id, plugin.id, 'enabled', ['skills.read']);
    store.createTask(project.id, 'Research evidence for the brief.');
    let captured = '';
    const models = modelFixture(body => { captured = JSON.stringify(body.messages); return completion(); });
    const harness = new Harness(store, models, root, undefined, undefined, undefined, undefined, undefined, undefined, userRoot);
    assert.equal((await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: projectRoot }, () => {}))?.state, 'verifying');
    assert.match(captured, /PROJECT-SKILL-MARKER/u);
    assert.doesNotMatch(captured, /USER-SKILL-MARKER|For every factual claim/u);
    const other = store.createProject('User skill');
    store.createTask(other.id, 'Research evidence for the brief.');
    assert.equal((await harness.runNext(other.id, { privacy: 'local-only' }, () => {}))?.state, 'verifying');
    assert.match(captured, /USER-SKILL-MARKER/u);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('native harness stops before the next model call when an automatically selected plugin is revoked', async () => {
  const store = new Store(':memory:');
  try {
    const project = store.createProject('Plugin harness');
    const plugin = getBundledPlugin('echa.sample.research-tools')!;
    store.installProjectPlugin(project.id, plugin);
    store.setProjectPluginStatus(project.id, plugin.id, 'enabled', ['skills.read']);
    store.createTask(project.id, 'Prepare a source-grounded research brief.');
    let calls = 0;
    const models = modelFixture(body => {
      calls++;
      assert.match(JSON.stringify(body.messages), /at most 8 sources/u);
      store.setProjectPluginStatus(project.id, plugin.id, 'revoked');
      return completion('{}');
    });
    const harness = new Harness(store, models);
    const result = await harness.runNext(project.id, { privacy: 'local-only' }, () => {});
    assert.equal(calls, 1);
    assert.notEqual(result?.state, 'verifying');
  } finally { store.close(); }
});

test('invalid or unavailable user skill roots skip user discovery without leaking task leases', async () => {
  const root = mkdtempSync(join(tmpdir(), 'echa-invalid-user-skills-'));
  const projectRoot = join(root, 'project');
  mkdirSync(projectRoot);
  writeSkill(projectRoot, 'project', 'project-review', '1.0.0', 'PROJECT-SAFE-MARKER');
  const notDirectory = join(root, 'file');
  writeFileSync(notDirectory, 'not a directory');
  const store = new Store(':memory:');
  try {
    for (const userRoot of ['relative/path', join(root, 'missing'), notDirectory, '']) {
      const project = store.createProject('Invalid root');
      const task = store.createTask(project.id, 'Research evidence for review.');
      let captured = '', skipped = false;
      const harness = new Harness(store, modelFixture(body => { captured = JSON.stringify(body.messages); return completion(); }),
        root, undefined, undefined, undefined, undefined, undefined, undefined, userRoot);
      const result = await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: projectRoot }, event => {
        if (event.detail?.includes('user skills root is unavailable or invalid')) skipped = true;
      });
      assert.equal(result?.state, 'verifying');
      assert.equal(result?.id, task.id);
      assert.match(captured, /PROJECT-SAFE-MARKER/u);
      assert.equal(skipped, true);
      assert.equal(harness.isBackgroundTaskActive(task.id), false);
      assert.equal(harness.cancel(task.id), false);
    }
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});
