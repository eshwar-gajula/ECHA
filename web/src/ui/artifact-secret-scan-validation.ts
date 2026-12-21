export type ArtifactSecretScan = {
  projectId: string; artifactId: string; version: number; sha256: string;
  method: 'credential-patterns-v1'; findings: 'credential-pattern'[];
};

export function matchesArtifactSecretScan(value: unknown, expected: {
  projectId: string; artifactId: string; version: number; sha256: string;
}): value is ArtifactSecretScan {
  if (!value || typeof value !== 'object') return false;
  const scan = value as Partial<ArtifactSecretScan>;
  return scan.projectId === expected.projectId && scan.artifactId === expected.artifactId &&
    scan.version === expected.version && scan.sha256 === expected.sha256 && scan.method === 'credential-patterns-v1' &&
    Array.isArray(scan.findings) && scan.findings.length <= 1 && scan.findings.every(finding => finding === 'credential-pattern');
}
