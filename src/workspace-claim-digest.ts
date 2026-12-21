import { createHash } from 'node:crypto';
import type { WorkspaceReadClaim } from './task-contracts.js';
import type { WorkspaceDirectoryIdentity } from './workspace-boundary.js';

export function workspaceIdentityDigest(identity: WorkspaceDirectoryIdentity): string {
  return createHash('sha256').update(JSON.stringify(['echa-workspace-identity-v1', identity.path, identity.device, identity.inode])).digest('hex');
}

export function workspaceClaimsDigest(claims: readonly WorkspaceReadClaim[]): string {
  const canonical = claims.map(claim => JSON.stringify([claim.kind, claim.path.replace(/\\/gu, '/'), claim.sha256.toLowerCase()])).sort();
  return createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}
