import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/storage.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { getProjectModelPreference, setProjectModelPreference } from '../src/project-model-preferences.js';

test('project model preference is durable, scoped, revisioned and resettable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-project-model-'));
  const path = join(dir, 'store.db'); let store = new Store(path);
  try {
    const a = store.createProject('A'), b = store.createProject('B');
    assert.deepEqual(getProjectModelPreference(store.db, a.id), { route: null, revision: 0, updatedAt: null });
    const route = { providerId: 'ollama', model: 'llama3.2:latest' };
    const saved = setProjectModelPreference(store.db, a.id, { revision: 0, route })!;
    assert.equal(saved.revision, 1); assert.deepEqual(saved.route, route);
    assert.equal(setProjectModelPreference(store.db, a.id, { revision: 0, route: null }), null);
    assert.deepEqual(setProjectModelPreference(store.db, a.id, { revision: 1, route }), saved);
    assert.equal(getProjectModelPreference(store.db, b.id)?.route, null);
    store.close(); store = new Store(path);
    assert.deepEqual(getProjectModelPreference(store.db, a.id), saved);
    const reset = setProjectModelPreference(store.db, a.id, { revision: 1, route: null })!;
    assert.equal(reset.revision, 2); assert.equal(reset.route, null);
    assert.equal(getProjectModelPreference(store.db, 'missing'), undefined);
    assert.throws(() => setProjectModelPreference(store.db, 'missing', { revision: 0, route }), /PROJECT_NOT_FOUND/u);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('invalid model references and extra privacy fields fail closed', () => {
  const store = new Store(':memory:');
  try {
    const p = store.createProject('A');
    for (const input of [{ revision: -1, route: null }, { revision: 0, route: { providerId: ' ', model: 'x' } },
      { revision: 0, route: { providerId: 'p', model: 'x\0y' } }, { revision: 0, route: { providerId: 'p', model: 'x'.repeat(257) } },
      { revision: 0, route: null, privacy: 'cloud-assisted' }, { revision: 0, route: { providerId: 'p' } }]) {
      assert.throws(() => setProjectModelPreference(store.db, p.id, input), /INVALID_PROJECT_MODEL_PREFERENCE/u);
    }
    assert.equal(getProjectModelPreference(store.db, p.id)?.revision, 0);
  } finally { store.close(); }
});

test('schema 64 upgrades to 65 without losing projects', () => {
  const dir = mkdtempSync(join(tmpdir(), 'echa-project-model-migration-')), path = join(dir, 'store.db');
  let store = new Store(path);
  try {
    const project = store.createProject('Existing');
    store.db.exec('DROP TABLE project_model_preferences; PRAGMA user_version=64');
    store.close(); store = new Store(path);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getProject(project.id)?.name, 'Existing');
    assert.equal(getProjectModelPreference(store.db, project.id)?.revision, 0);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});
