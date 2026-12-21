import { queryOptions } from '@tanstack/react-query';
import type { createApi } from './api';

export type ProjectExecutionSettings = { maxSteps: number; revision: number; updatedAt: string | null };
export type ProjectExecutionUpdate = Pick<ProjectExecutionSettings, 'maxSteps' | 'revision'>;

export function parseProjectExecutionSettings(value: unknown): ProjectExecutionSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ECHA_INVALID_EXECUTION_SETTINGS');
  const { maxSteps, revision, updatedAt } = value as Record<string, unknown>;
  if (!Number.isSafeInteger(maxSteps) || (maxSteps as number) < 1 || (maxSteps as number) > 12 ||
      !Number.isSafeInteger(revision) || (revision as number) < 0 || (revision as number) > 2_147_483_647 ||
      !(updatedAt === null || typeof updatedAt === 'string' && updatedAt.length <= 64 && Number.isFinite(Date.parse(updatedAt)))) {
    throw new Error('ECHA_INVALID_EXECUTION_SETTINGS');
  }
  return { maxSteps: maxSteps as number, revision: revision as number, updatedAt };
}

export function projectExecutionSettingsQueryOptions(client: ReturnType<typeof createApi> | null, projectId: string) {
  return queryOptions({ queryKey: ['projects', projectId, 'execution-settings'] as const,
    queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.projectExecutionSettings(projectId, signal);
    }, enabled: Boolean(client && projectId), retry: false, staleTime: 5_000, refetchOnWindowFocus: true });
}
