import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { Value } from 'typebox/value';
import { projectExportSchema } from '../src/privacy-contracts.js';
import { ProjectImageAssets } from '../src/project-image-assets.js';
import { DATABASE_SCHEMA_VERSION } from '../src/schema-version.js';
import { Store } from '../src/storage.js';

test('v87 upgrade preserves standalone artifacts and exports new project images after reopening', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'echa-project-upgrade-'));
  const filename = join(directory, 'store.sqlite');
  let store: Store | undefined;
  try {
    store = new Store(filename);
    const project = store.createProject('Workspace'), other = store.createProject('Other');
    const chart = store.createAuthoredProjectArtifact(project.id, 'chart', {
      type: 'bar', title: 'Sales', labels: ['January'], series: [{ name: 'Revenue', values: [5] }]
    }, 'chart')!.artifact;
    // Reproduce a v87 database while retaining data written by that version.
    store.db.exec('DROP TABLE project_image_assets; PRAGMA user_version=87');
    store.close(); store = undefined;
    store = new Store(filename);
    assert.equal(Number(store.db.prepare('PRAGMA user_version').get()?.user_version), DATABASE_SCHEMA_VERSION);
    assert.equal(store.getProjectArtifact(project.id, chart.id)?.sha256, chart.sha256);
    const canvas = createCanvas(16, 12);
    canvas.getContext('2d').fillRect(0, 0, 16, 12);
    const current = store;
    const images = new ProjectImageAssets(current.db, (projectId, action, id) => current.recordProjectImageActivity(projectId, action, id));
    const saved = await images.save(project.id, 'Reference', canvas.toBuffer('image/png'), 'reference', new AbortController().signal);
    store.close(); store = undefined;
    store = new Store(filename);
    const exported = store.exportProject(project.id)!;
    assert.ok(Value.Check(projectExportSchema, exported));
    assert.equal(exported.artifacts[0]?.id, chart.id);
    assert.equal(exported.artifactVersions[0]?.artifactId, chart.id);
    assert.equal(exported.imageAssets[0]?.id, saved.asset.id);
    const bytes = new ProjectImageAssets(store.db).get(project.id, saved.asset.id)!.bytes;
    assert.equal(exported.imageAssets[0]?.dataBase64, Buffer.from(bytes).toString('base64'));
    assert.ok(exported.history.some(event => event.type === 'artifact.created'));
    assert.ok(exported.history.some(event => event.type === 'image-asset.created'));
    assert.ok(exported.history.every(event => !Object.hasOwn(event, 'payload')));
    assert.deepEqual(store.exportProject(other.id)?.imageAssets, []);
    assert.deepEqual(store.exportProject(other.id)?.artifacts, []);
    store.db.prepare('UPDATE project_image_assets SET bytes=? WHERE id=?').run(Buffer.from('corrupt'), saved.asset.id);
    assert.throws(() => store!.exportProject(project.id), /PROJECT_IMAGE_CORRUPT/u);
  } finally {
    store?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
