import { queryOptions } from '@tanstack/react-query';
import type { createApi } from './api';

export type ProjectRepositoryBinding = { configured: boolean; name: string | null; revision: number; updatedAt: string | null };
export type ProjectRepositoryBindingUpdate = { workspaceRoot: string | null; revision: number };

export function parseProjectRepositoryBinding(value: unknown): ProjectRepositoryBinding {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ECHA_INVALID_REPOSITORY_BINDING');
  const { configured, name, revision, updatedAt } = value as Record<string, unknown>;
  if (typeof configured !== 'boolean' ||
      !(configured ? typeof name === 'string' && name.length > 0 && name.length <= 255 && !/[\\/\u0000-\u001f]/u.test(name) : name === null) ||
      !Number.isSafeInteger(revision) || (revision as number) < 0 || (revision as number) > 2_147_483_647 ||
      !(updatedAt === null || typeof updatedAt === 'string' && updatedAt.length <= 64 && Number.isFinite(Date.parse(updatedAt)))) {
    throw new Error('ECHA_INVALID_REPOSITORY_BINDING');
  }
  return { configured, name: name as string | null, revision: revision as number, updatedAt: updatedAt as string | null };
}

export function projectRepositoryBindingQueryOptions(client: ReturnType<typeof createApi> | null, projectId: string, enabled = true) {
  return queryOptions({
    queryKey: ['projects', projectId, 'repository-binding'] as const,
    queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.projectRepositoryBinding(projectId, signal);
    },
    enabled: Boolean(client && projectId && enabled), retry: false, staleTime: 5_000, refetchOnWindowFocus: true
  });
}
