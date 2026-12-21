import { queryOptions } from '@tanstack/react-query';
import type { createApi, Model } from './api';

export type ProjectModelRoute = { providerId: string; model: string };
export type ProjectModelPreference = { route: ProjectModelRoute | null; revision: number; updatedAt: string | null };

const validIdentifier = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && value.trim() === value && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);

/** Reject malformed responses before they can affect model selection or a later write. */
export function parseProjectModelPreference(value: unknown): ProjectModelPreference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ECHA_INVALID_MODEL_PREFERENCE');
  const { route, revision, updatedAt } = value as Record<string, unknown>;
  if (!Number.isSafeInteger(revision) || (revision as number) < 0 || (revision as number) > 2_147_483_647 ||
      !(updatedAt === null || typeof updatedAt === 'string' && updatedAt.length <= 64 && Number.isFinite(Date.parse(updatedAt)))) {
    throw new Error('ECHA_INVALID_MODEL_PREFERENCE');
  }
  if (route === null) return { route: null, revision: revision as number, updatedAt };
  if (!route || typeof route !== 'object' || Array.isArray(route)) throw new Error('ECHA_INVALID_MODEL_PREFERENCE');
  const { providerId, model } = route as Record<string, unknown>;
  if (!validIdentifier(providerId, 128) || !validIdentifier(model, 256)) throw new Error('ECHA_INVALID_MODEL_PREFERENCE');
  return { route: { providerId, model }, revision: revision as number, updatedAt };
}

export const modelSelectionKey = (model: Pick<Model, 'providerId' | 'id'>) => JSON.stringify([model.providerId, model.id]);

/** Only match against the already privacy-filtered catalog. A preference never grants cloud access. */
export function selectProjectModel(models: Model[], manualKey: string, route: ProjectModelRoute | null | undefined): Model | undefined {
  return (manualKey ? models.find(model => modelSelectionKey(model) === manualKey) : undefined) ??
    (route ? models.find(model => model.providerId === route.providerId && model.id === route.model) : undefined) ?? models[0];
}

export function projectModelPreferenceQueryOptions(client: ReturnType<typeof createApi> | null, projectId: string | null) {
  return queryOptions({
    queryKey: ['projects', projectId ?? null, 'model-preference'] as const,
    queryFn: async ({ signal }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.projectModelPreference(projectId, signal);
    },
    enabled: Boolean(client && projectId), retry: false, staleTime: 5_000, refetchOnWindowFocus: true
  });
}
