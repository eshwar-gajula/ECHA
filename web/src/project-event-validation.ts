import type { ProjectEvent } from './api';

/** Validate project scope and ordering before using event data or a replay cursor. */
export function isProjectEvent(value: unknown, projectId: string): value is ProjectEvent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const event = value as Partial<ProjectEvent>;
  return event.version === 1 && event.scopeId === projectId && Number.isSafeInteger(event.sequence) && (event.sequence ?? 0) > 0 &&
    typeof event.id === 'string' && event.id.length > 0 && typeof event.correlationId === 'string' && event.correlationId.length > 0 &&
    typeof event.type === 'string' && event.type.length > 0 && typeof event.createdAt === 'string' && Number.isFinite(Date.parse(event.createdAt)) &&
    Object.hasOwn(event, 'payload');
}

export function isOrderedProjectEventPage(value: unknown, projectId: string, limit: number, before?: number): value is ProjectEvent[] {
  if (!Array.isArray(value) || value.length > limit) return false;
  const ids = new Set<string>();
  let previous = 0;
  for (const event of value) {
    if (!isProjectEvent(event, projectId) || event.sequence <= previous || ids.has(event.id) ||
        (before !== undefined && event.sequence >= before)) return false;
    previous = event.sequence;
    ids.add(event.id);
  }
  return true;
}
