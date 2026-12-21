import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyIsolatedContainer } from '../src/isolated-container-policy.js';

const expected = { id: 'a'.repeat(64), name: 'echa-test-example', image: 'sha256:' + 'b'.repeat(64), program: 'test program' };
function configuration() {
  const options = 'rw,noexec,nosuid,size=32m,uid=10001,gid=10001,mode=0700';
  return { Id: expected.id, Name: '/' + expected.name, Image: expected.image, Mounts: [],
    Config: { User: '10001:10001', Labels: { 'echa.test-owner': expected.name }, Entrypoint: ['node'], Cmd: ['-e', expected.program] },
    HostConfig: { NetworkMode: 'none', ReadonlyRootfs: true, Privileged: false, CapDrop: ['ALL'], CapAdd: null,
      SecurityOpt: ['no-new-privileges'], Binds: null, Mounts: null, VolumesFrom: null, Devices: [], DeviceRequests: null,
      ExtraHosts: null, PortBindings: {}, PublishAllPorts: false, PidMode: '', IpcMode: 'private', UTSMode: '', UsernsMode: '',
      Memory: 512 * 1024 * 1024, NanoCpus: 1_000_000_000, PidsLimit: 64, Tmpfs: { '/workspace': options, '/tmp': options } } };
}

test('effective container configuration must match the exact approved boundary', () => {
  assert.equal(verifyIsolatedContainer(configuration(), expected), true);
  for (const change of [
    (c: ReturnType<typeof configuration>) => { c.Config.Cmd = ['-e', 'different']; },
    (c: ReturnType<typeof configuration>) => { c.Config.User = '0'; },
    (c: ReturnType<typeof configuration>) => { c.Config.Labels['echa.test-owner'] = 'other'; },
    (c: ReturnType<typeof configuration>) => { c.HostConfig.NetworkMode = 'host'; },
    (c: ReturnType<typeof configuration>) => { c.HostConfig.Privileged = true; },
    (c: ReturnType<typeof configuration>) => { c.HostConfig.ReadonlyRootfs = false; },
    (c: ReturnType<typeof configuration>) => { c.HostConfig.CapAdd = ['SYS_ADMIN']; },
    (c: ReturnType<typeof configuration>) => { c.HostConfig.PidMode = 'host'; },
    (c: ReturnType<typeof configuration>) => { c.HostConfig.Memory = 0; },
    (c: ReturnType<typeof configuration>) => { c.HostConfig.Tmpfs['/workspace'] = 'rw'; },
    (c: ReturnType<typeof configuration>) => { c.Mounts = [{ Source: '/' }]; }
  ]) {
    const value = configuration(); change(value);
    assert.equal(verifyIsolatedContainer(value, expected), false);
  }
  for (const value of [null, [], {}, { Config: {}, HostConfig: null }]) assert.equal(verifyIsolatedContainer(value, expected), false);
});
