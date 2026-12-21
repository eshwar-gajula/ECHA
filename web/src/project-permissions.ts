import { queryOptions } from '@tanstack/react-query';
import type { createApi } from './api';

export type ProjectPermissionValues = {
  workspaceWrites: 'approval-required' | 'disabled';
  terminal: 'enabled' | 'disabled';
};
export type ProjectPermissions = ProjectPermissionValues & { revision: number; updatedAt: string | null };
export type ProjectPermissionsUpdate = ProjectPermissionValues & { revision: number };

export function parseProjectPermissions(value: unknown): ProjectPermissions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ECHA_INVALID_PROJECT_PERMISSIONS');
  const { workspaceWrites, terminal, revision, updatedAt } = value as Record<string, unknown>;
  if ((workspaceWrites !== 'approval-required' && workspaceWrites !== 'disabled') ||
      (terminal !== 'enabled' && terminal !== 'disabled') || !Number.isSafeInteger(revision) ||
      (revision as number) < 0 || (revision as number) > 2_147_483_647 ||
      !(updatedAt === null || typeof updatedAt === 'string' && updatedAt.length <= 64 && Number.isFinite(Date.parse(updatedAt)))) {
    throw new Error('ECHA_INVALID_PROJECT_PERMISSIONS');
  }
  return { workspaceWrites, terminal, revision: revision as number, updatedAt };
}

export function projectPermissionsQueryOptions(client: ReturnType<typeof createApi> | null, projectId: string) {
  return queryOptions({
    queryKey: ['projects', projectId, 'permissions'] as const,
    queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.projectPermissions(projectId, signal);
    },
    enabled: Boolean(client && projectId), retry: false, staleTime: 5_000, refetchOnWindowFocus: true
  });
}
