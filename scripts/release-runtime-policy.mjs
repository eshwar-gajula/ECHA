// The bundled runtime must satisfy package.json's Node >=24 requirement.
// Release manifests deliberately accept stable, exact versions only.
export const MINIMUM_RELEASE_NODE_MAJOR = 24;

export function isSupportedReleaseNodeVersion(version) {
  if (typeof version !== 'string' || version.length > 40) return false;
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  return Number.isSafeInteger(major) && major >= MINIMUM_RELEASE_NODE_MAJOR &&
    Number.isSafeInteger(Number(match[2])) && Number.isSafeInteger(Number(match[3]));
}
