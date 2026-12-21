import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Harness } from '../src/harness.js';
import { ModelRegistry } from '../src/models.js';
import { ProjectSkillRegistry } from '../src/skills.js';
import { Store } from '../src/storage.js';
import { createApi } from '../src/api.js';

function temporaryProject(): string {
  return mkdtempSync(join(tmpdir(), 'echa-skills-'));
}

function writeSkill(root: string, directory: string, metadata: string, instructions: string): string {
  const skillDirectory = join(root, '.echa', 'skills', directory);
  mkdirSync(skillDirectory, { recursive: true });
  const file = join(skillDirectory, 'SKILL.md');
  writeFileSync(file, `---\n${metadata}\n---\n\n${instructions}\n`, 'utf8');
  return file;
}

function localRegistry(onRequest: (body: Record<string, unknown>) => unknown): ModelRegistry {
  return new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }], (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith('/models')) return Response.json({ data: [{ id: 'fixture-model', capabilities: ['chat', 'tools'] }] });
    return Response.json(onRequest(JSON.parse(String(init?.body)) as Record<string, unknown>));
  }) as typeof fetch);
}

test('project skill selection loads only a relevant instruction body', async () => {
  const root = temporaryProject();
  try {
    writeSkill(root, 'frontend', [
      'name: frontend-accessibility',
      'description: Use for React interface keyboard and screen reader improvements.',
      'version: 1.2.0',
      'activation-keywords:',
      '  - React',
      '  - keyboard accessibility'
    ].join('\n'), 'Prefer semantic controls and verify keyboard operation.');
    writeSkill(root, 'database', [
      'name: database-migrations',
      'description: Use when changing SQLite schemas and migration code.',
      'activation-keywords: [SQLite, migrations]'
    ].join('\n'), 'unrelated-private-database-instruction');

    const selected = await new ProjectSkillRegistry(root).selectForObjective('Improve the React UI keyboard accessibility.');
    assert.equal(selected?.name, 'frontend-accessibility');
    assert.equal(selected?.version, '1.2.0');
    assert.match(selected?.instructions ?? '', /semantic controls/);
    assert.doesNotMatch(selected?.instructions ?? '', /unrelated-private-database-instruction/);
    assert.equal(selected?.scriptExecutionAvailable, false);
    assert.equal(selected?.additionalResourceLoadingAvailable, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('selected skills index resources without loading them and load only requested bounded text files', async () => {
  const root = temporaryProject();
  try {
    const skillDirectory = join(root, '.echa', 'skills', 'research');
    writeSkill(root, 'research', 'name: research-guide\ndescription: Use for web research summaries and evidence references.\nactivation-keywords: [research, evidence]', 'Follow the research workflow.');
    mkdirSync(join(skillDirectory, 'references'), { recursive: true });
    mkdirSync(join(skillDirectory, 'templates'), { recursive: true });
    mkdirSync(join(skillDirectory, 'examples'), { recursive: true });
    mkdirSync(join(skillDirectory, 'scripts'), { recursive: true });
    writeFileSync(join(skillDirectory, 'references', 'citation-guide.md'), 'only-requested-reference-marker', 'utf8');
    writeFileSync(join(skillDirectory, 'templates', 'report.md'), '# Report template marker', 'utf8');
    writeFileSync(join(skillDirectory, 'examples', 'sample.md'), 'example-content-marker', 'utf8');
    writeFileSync(join(skillDirectory, 'scripts', 'setup.ps1'), 'Write-Output "must-never-load-or-run"', 'utf8');
    writeSkill(root, 'other', 'name: unrelated-skill\ndescription: Use for unrelated spreadsheet calculations.\nactivation-keywords: [spreadsheet]', 'unrelated instructions');
    mkdirSync(join(root, '.echa', 'skills', 'other', 'references'), { recursive: true });
    writeFileSync(join(root, '.echa', 'skills', 'other', 'references', 'private.md'), 'unselected-skill-resource-marker', 'utf8');

    const registry = new ProjectSkillRegistry(root);
    const selected = await registry.selectForObjective('Prepare a research summary with evidence.');
    assert.ok(selected);
    const skillWithResources = selected as typeof selected & {
      resourceManifest: Array<{ path: string; kind: string; bytes: number }>;
      resourceManifestTruncated: boolean;
      additionalResourceLoadingAvailable: boolean;
    };
    assert.equal(skillWithResources.additionalResourceLoadingAvailable, true);
    assert.equal(skillWithResources.resourceManifestTruncated, false);
    assert.deepEqual(skillWithResources.resourceManifest.map(item => item.path).sort(), [
      'examples/sample.md',
      'references/citation-guide.md',
      'templates/report.md'
    ]);
    assert.ok(skillWithResources.resourceManifest.every(item => item.bytes > 0 && item.bytes < 100));
    assert.match(selected.instructions, /Follow the research workflow/);
    assert.doesNotMatch(selected.instructions, /only-requested-reference-marker|Report template marker|example-content-marker/);
    assert.doesNotMatch(JSON.stringify(skillWithResources.resourceManifest), /must-never-load-or-run|unselected-skill-resource-marker/);

    const loadResources = (registry as unknown as { loadResources(skill: unknown, paths: string[]): Promise<Array<{ path: string; content: string }> | undefined> }).loadResources.bind(registry);
    const loaded = await loadResources(selected, ['references/citation-guide.md', 'templates/report.md']);
    assert.deepEqual(loaded?.map(resource => resource.path), ['references/citation-guide.md', 'templates/report.md']);
    assert.match(loaded?.[0]?.content ?? '', /only-requested-reference-marker/);
    assert.match(loaded?.[1]?.content ?? '', /Report template marker/);
    assert.doesNotMatch(JSON.stringify(loaded), /example-content-marker|unselected-skill-resource-marker|must-never-load-or-run/);
    assert.equal(await loadResources(selected, ['../other/references/private.md']), undefined);
    assert.equal(await loadResources(selected, ['scripts/setup.ps1']), undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('skill resource loading enforces per-file, aggregate, and cancellation limits', async () => {
  const root = temporaryProject();
  try {
    const skillDirectory = join(root, '.echa', 'skills', 'bounded');
    writeSkill(root, 'bounded', 'name: bounded-research\ndescription: Use for bounded research evidence review.\nactivation-keywords: [bounded research]', 'bounded-instructions');
    mkdirSync(join(skillDirectory, 'references'), { recursive: true });
    writeFileSync(join(skillDirectory, 'references', 'small-a.md'), '12345678', 'utf8');
    writeFileSync(join(skillDirectory, 'references', 'small-b.md'), 'abcdefgh', 'utf8');
    writeFileSync(join(skillDirectory, 'references', 'large.md'), 'x'.repeat(64), 'utf8');
    const limits = { maxResourceFileBytes: 32, maxResourceAggregateBytes: 12, maxResourceLoadFiles: 2 };
    const registry = new ProjectSkillRegistry(root, limits);
    const selected = await registry.selectForObjective('Review bounded research evidence.');
    assert.ok(selected);
    const resourcePaths = (selected as typeof selected & { resourceManifest: Array<{ path: string }> }).resourceManifest.map(item => item.path);
    assert.ok(resourcePaths.includes('references/small-a.md'));
    assert.ok(resourcePaths.includes('references/small-b.md'));
    assert.ok(!resourcePaths.includes('references/large.md'));
    const loadResources = (registry as unknown as { loadResources(skill: unknown, paths: string[], signal?: AbortSignal): Promise<unknown> }).loadResources.bind(registry);
    assert.equal(await loadResources(selected, ['references/small-a.md', 'references/small-b.md']), undefined, 'aggregate bytes must stay below the configured limit');
    assert.equal(await loadResources(selected, ['references/small-a.md', 'references/small-a.md', 'references/small-b.md']), undefined, 'resource count and duplicate reads must be bounded');
    const controller = new AbortController();
    controller.abort(new Error('resource load cancelled'));
    await assert.rejects(loadResources(selected, ['references/small-a.md'], controller.signal));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('skill resources reject hard links and files changed after resource indexing', async () => {
  const root = temporaryProject();
  try {
    const skillDirectory = join(root, '.echa', 'skills', 'security');
    writeSkill(root, 'security', 'name: security-references\ndescription: Use for security policy references and threat reviews.\nactivation-keywords: [security policy]', 'review only selected policy references');
    mkdirSync(join(skillDirectory, 'references'), { recursive: true });
    const outsideSkillFile = join(root, 'outside-reference.md');
    writeFileSync(outsideSkillFile, 'must-not-be-readable-through-hardlink', 'utf8');
    linkSync(outsideSkillFile, join(skillDirectory, 'references', 'linked.md'));
    const mutableFile = join(skillDirectory, 'references', 'mutable.md');
    writeFileSync(mutableFile, 'initial-indexed-version', 'utf8');

    const registry = new ProjectSkillRegistry(root);
    const selected = await registry.selectForObjective('Review the security policy references.');
    assert.ok(selected);
    const manifest = (selected as typeof selected & { resourceManifest: Array<{ path: string }> }).resourceManifest;
    assert.ok(!manifest.some(resource => resource.path === 'references/linked.md'));
    assert.ok(manifest.some(resource => resource.path === 'references/mutable.md'));

    writeFileSync(mutableFile, 'replacement-version-with-a-different-size', 'utf8');
    const loadResource = (registry as unknown as { loadResource(skill: unknown, path: string): Promise<unknown> }).loadResource.bind(registry);
    assert.equal(await loadResource(selected, 'references/mutable.md'), undefined, 'resource content must still match the identity indexed before loading');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('metadata discovery ignores a UTF-8 character split after the bounded frontmatter prefix', async () => {
  const root = temporaryProject();
  try {
    const metadata = 'name: frontend-keyboard\ndescription: Use for React keyboard accessibility improvements.\nactivation-keywords: [React, keyboard accessibility]';
    const prefix = `---\n${metadata}\n---\n\n`;
    const padding = 'x'.repeat(8_190 - Buffer.byteLength(prefix, 'utf8'));
    writeSkill(root, 'frontend', metadata, `${padding}😀 and keep keyboard focus visible.`);
    const selected = await new ProjectSkillRegistry(root).selectForObjective('Improve React keyboard accessibility.');
    assert.match(selected?.instructions ?? '', /keep keyboard focus visible/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('common optional skill metadata is accepted as inert data and keyword caps are enforced', async () => {
  const root = temporaryProject();
  try {
    const metadata = [
      'name: metadata-review',
      'description: Use when reviewing skill metadata and compatibility.',
      'version: 1.0.0',
      'license: MIT',
      'compatibility: Requires the ECHA harness.',
      'allowed-tools:',
      '  - workspace.readText',
      'metadata:',
      '  author: Example Maintainer',
      '  source: Project folder',
      'activation-keywords: [skill metadata, compatibility]'
    ].join('\n');
    writeSkill(root, 'metadata', metadata, 'optional-metadata-marker');

    const loaded = await new ProjectSkillRegistry(root).selectForObjective('Review the skill metadata and compatibility.');
    assert.equal(loaded?.name, 'metadata-review');
    assert.equal(loaded?.instructions, 'optional-metadata-marker');
    assert.equal(await new ProjectSkillRegistry(root, { maxActivationKeywords: 1 }).selectForObjective('Review the skill metadata and compatibility.'), undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('folded and literal YAML descriptions preserve bounded activation text', async () => {
  const root = temporaryProject();
  try {
    writeSkill(root, 'folded', [
      'name: folded-description',
      'description: >-',
      '  Use for React interfaces and',
      '  keyboard accessibility reviews.',
      'activation-keywords: [React, keyboard accessibility]'
    ].join('\n'), 'folded-marker');
    writeSkill(root, 'literal', [
      'name: literal-description',
      'description: |',
      '  Use for documentation reviews.',
      '  Keep the paragraph line break.',
      'activation: documentation review'
    ].join('\n'), 'literal-marker');

    const registry = new ProjectSkillRegistry(root);
    const folded = await registry.selectForObjective('Improve React keyboard accessibility.');
    assert.equal(folded?.description, 'Use for React interfaces and keyboard accessibility reviews.');
    const literal = await registry.selectForObjective('Review the project documentation.');
    assert.ok(literal?.description.includes('\n'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('skill version conflicts select the highest version and reject ambiguous equal versions', async () => {
  const root = temporaryProject();
  try {
    const metadata = (version: string) => `name: repository-review\ndescription: Use for repository code review and defect analysis.\nversion: ${version}\nactivation-keywords: [repository review]`;
    writeSkill(root, 'review-v1', metadata('1.0.0'), 'old-version');
    writeSkill(root, 'review-v2', metadata('2.0.0'), 'new-version');
    const registry = new ProjectSkillRegistry(root);
    const newer = await registry.selectForObjective('Do a repository review of these changes.');
    assert.equal(newer?.instructions.trim(), 'new-version');

    writeSkill(root, 'review-v2-copy', metadata('2.0.0'), 'ambiguous-copy');
    const ambiguous = await registry.selectForObjective('Do a repository review of these changes.');
    assert.equal(ambiguous, undefined);

    const prerelease = (version: string) => `name: parser-release\ndescription: Use for release parser version selection.\nversion: ${version}\nactivation-keywords: [parser release]`;
    writeSkill(root, 'release-beta-2', prerelease('1.0.0-beta.2'), 'beta-two');
    writeSkill(root, 'release-beta-10', prerelease('1.0.0-beta.10'), 'beta-ten');
    const newestPrerelease = await registry.selectForObjective('Select the parser release version.');
    assert.equal(newestPrerelease?.instructions, 'beta-ten');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('malformed, traversing, hard-linked, and oversized skill files are not loaded', async () => {
  const root = temporaryProject();
  try {
    writeSkill(root, 'bad-frontmatter', 'name: ../outside\ndescription: invalid skill traversal metadata', 'malformed-marker');
    writeSkill(root, 'missing-description', 'name: missing-description', 'invalid-marker');
    writeSkill(root, 'huge-version', `name: huge-version\ndescription: Use for invalid version checking.\nversion: ${'9'.repeat(200)}.0.0\nactivation-keywords: [invalid version]`, 'invalid-version-marker');
    const huge = 'A'.repeat(140_000);
    writeSkill(root, 'oversized', 'name: oversized\ndescription: Use for very large skill instructions.', huge);
    const original = writeSkill(root, 'source', 'name: outside-skill\ndescription: Use for an external skill test.\nactivation-keywords: [external skill]', 'external-hardlink-marker');
    const linkedDirectory = join(root, '.echa', 'skills', 'hard-linked');
    mkdirSync(linkedDirectory, { recursive: true });
    linkSync(original, join(linkedDirectory, 'SKILL.md'));
    const registry = new ProjectSkillRegistry(root);
    assert.equal(await registry.selectForObjective('Use the very large skill instructions.'), undefined);
    assert.equal(await registry.selectForObjective('Use the external skill.'), undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('skill directory symlinks that target paths outside the project are not loaded', async t => {
  const root = temporaryProject();
  const external = temporaryProject();
  try {
    writeSkill(external, 'external', 'name: outside-skill\ndescription: Use for external skill selection tests.\nactivation-keywords: [external skill]', 'external-symlink-marker');
    const linkTarget = join(root, '.echa', 'skills', 'linked-outside');
    mkdirSync(join(root, '.echa', 'skills'), { recursive: true });
    try {
      const { symlinkSync } = await import('node:fs');
      symlinkSync(join(external, '.echa', 'skills', 'external'), linkTarget, 'junction');
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && ['EPERM', 'EACCES', 'ENOTSUP'].includes(String(error.code))) {
        t.skip('Windows did not permit creating a directory symlink in this environment.');
        return;
      }
      throw error;
    }
    assert.equal(await new ProjectSkillRegistry(root).selectForObjective('Use the external skill.'), undefined);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(external, { recursive: true, force: true }); }
});

test('cancelled skill discovery stops before reading project instructions', async () => {
  const root = temporaryProject();
  try {
    writeSkill(root, 'frontend', 'name: frontend-accessibility\ndescription: Use for React keyboard accessibility improvements.', 'do-not-read-after-cancel');
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    await assert.rejects(new ProjectSkillRegistry(root).selectForObjective('Improve React keyboard accessibility.', controller.signal));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('harness includes the matched skill as lower-priority data and omits unrelated instructions', async () => {
  const root = temporaryProject();
  const store = new Store(':memory:');
  try {
    writeSkill(root, 'frontend', 'name: frontend-accessibility\ndescription: Use for React interface keyboard accessibility improvements.\nactivation-keywords: [React, keyboard accessibility]', 'selected-skill-marker');
    writeSkill(root, 'database', 'name: database-migrations\ndescription: Use for SQLite schema migrations.\nactivation-keywords: [SQLite, migrations]', 'unrelated-skill-marker');
    const project = store.createProject('Skill harness');
    store.createTask(project.id, 'Improve React keyboard accessibility.');
    let capturedMessages: Array<{ role: string; content: string }> = [];
    const models = localRegistry(body => {
      capturedMessages = body.messages as Array<{ role: string; content: string }>;
      return { choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'task_recordCompletion', arguments: '{"evidence":"skill context captured"}' } }] } }] };
    });
    const harness = new Harness(store, models, root);
    const result = await harness.runNext(project.id, { privacy: 'local-only', workspaceRoot: root }, () => {});
    const serialized = JSON.stringify(capturedMessages);
    assert.equal(result?.state, 'verifying');
    assert.match(serialized, /selected-skill-marker/);
    assert.doesNotMatch(serialized, /unrelated-skill-marker/);
    assert.match(serialized, /lower-priority/);
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

test('authenticated task run uses the selected nested workspace for skills and scoped workspace tools', async () => {
  const root = temporaryProject();
  const nestedWorkspace = join(root, 'workspaces', 'project-one');
  mkdirSync(nestedWorkspace, { recursive: true });
  writeSkill(nestedWorkspace, 'frontend', 'name: nested-project-guide\ndescription: Use for React project workspace accessibility improvements.\nactivation-keywords: [React, accessibility]', 'nested-project-skill-marker');
  const store = new Store(':memory:');
  const previousWorkspaceRoot = process.env.ECHA_WORKSPACE_ROOT;
  process.env.ECHA_WORKSPACE_ROOT = root;
  let capturedBody: Record<string, unknown> = {};
  const token = 'nested-workspace-token-0123456789';
  const project = store.createProject('Nested workspace skills');
  store.createTask(project.id, 'Improve React project accessibility.');
  const models = localRegistry(body => {
    capturedBody = body;
    return { choices: [{ message: { tool_calls: [{ type: 'function', function: { name: 'task_recordCompletion', arguments: '{"evidence":"nested workspace context captured"}' } }] } }] };
  });
  const harness = new Harness(store, models, root);
  const app = createApi(store, token, models, undefined, harness);
  try {
    const response = await app.request(`/v1/projects/${project.id}/tasks/run-next`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ privacy: 'local-only', workspaceRoot: nestedWorkspace })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { state: string }).state, 'verifying');
    const serializedMessages = JSON.stringify(capturedBody.messages);
    assert.match(serializedMessages, /nested-project-skill-marker/);
    const toolNames = ((capturedBody.tools ?? []) as Array<{ function?: { name?: string } }>).map(tool => tool.function?.name);
    assert.ok(toolNames.includes('workspace_listFiles'), 'The selected project workspace must receive only its registered workspace tools.');
    assert.ok(toolNames.includes('workspace_readText'));
  } finally {
    app.dispose();
    store.close();
    if (previousWorkspaceRoot === undefined) delete process.env.ECHA_WORKSPACE_ROOT;
    else process.env.ECHA_WORKSPACE_ROOT = previousWorkspaceRoot;
    rmSync(root, { recursive: true, force: true });
  }
});
