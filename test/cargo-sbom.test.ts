import assert from 'node:assert/strict';
import { test } from 'node:test';

const { cargoBom } = await import('../scripts/cargo-sbom.mjs');

test('Cargo inventory preserves resolved dependencies and declared licenses', () => {
  const metadata = {
    packages: [
      { id: 'root', name: 'app', version: '1.0.0', license: 'MIT' },
      { id: 'dep', name: 'dependency', version: '2.0.0', license: 'MIT/Apache-2.0' }
    ],
    resolve: { root: 'root', nodes: [{ id: 'root', dependencies: ['dep'] }, { id: 'dep', dependencies: [] }] }
  };
  const bom = cargoBom(metadata);
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.metadata.component.type, 'application');
  assert.equal(bom.components[0].licenses[0].expression, 'MIT OR Apache-2.0');
  assert.deepEqual(bom.dependencies[0].dependsOn, ['pkg:cargo/dependency@2.0.0']);
  assert.throws(() => cargoBom({ packages: [], resolve: { root: 'missing', nodes: [] } }), /CARGO_PACKAGE_INVALID/);
});

test('Cargo inventory rejects ambiguous package identifiers', () => {
  const metadata = { packages: [
    { id: 'a', name: 'same', version: '1.0.0' }, { id: 'b', name: 'same', version: '1.0.0' }
  ], resolve: { root: 'a', nodes: [{ id: 'a', dependencies: ['b'] }, { id: 'b', dependencies: [] }] } };
  assert.throws(() => cargoBom(metadata), /CARGO_COMPONENT_COLLISION/);
});
