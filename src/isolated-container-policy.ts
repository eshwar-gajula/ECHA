/** Validate the daemon's effective configuration before starting a test container. */
export function verifyIsolatedContainer(value: unknown, expected: {
  id: string; name: string; image: string; program: string;
}): boolean {
  if (!value || typeof value !== 'object') return false;
  const container = value as Record<string, any>;
  const config = container.Config, host = container.HostConfig;
  if (!config || !host || typeof config !== 'object' || typeof host !== 'object') return false;
  const empty = (v: unknown) => v == null || (Array.isArray(v) && v.length === 0);
  const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const noBindings = host.PortBindings == null || (typeof host.PortBindings === 'object' && Object.keys(host.PortBindings).length === 0);
  const tmp = host.Tmpfs;
  const tmpfsOptions = 'rw,noexec,nosuid,size=32m,uid=10001,gid=10001,mode=0700';
  return /^[a-f0-9]{64}$/u.test(expected.id) && container.Id === expected.id && container.Name === '/' + expected.name &&
    container.Image === expected.image && config.User === '10001:10001' &&
    config.Labels?.['echa.test-owner'] === expected.name && equal(config.Entrypoint, ['node']) &&
    equal(config.Cmd, ['-e', expected.program]) && empty(container.Mounts) &&
    host.NetworkMode === 'none' && host.ReadonlyRootfs === true && host.Privileged === false &&
    equal(host.CapDrop, ['ALL']) && empty(host.CapAdd) && equal(host.SecurityOpt, ['no-new-privileges']) &&
    empty(host.Binds) && empty(host.Mounts) && empty(host.VolumesFrom) && empty(host.Devices) && empty(host.DeviceRequests) &&
    empty(host.ExtraHosts) && noBindings && host.PublishAllPorts === false &&
    ['', 'private'].includes(host.PidMode ?? '') && host.IpcMode === 'private' &&
    (host.UTSMode ?? '') === '' && (host.UsernsMode ?? '') === '' &&
    host.Memory === 512 * 1024 * 1024 && host.NanoCpus === 1_000_000_000 && host.PidsLimit === 64 &&
    !!tmp && Object.keys(tmp).length === 2 && tmp['/workspace'] === tmpfsOptions && tmp['/tmp'] === tmpfsOptions;
}
