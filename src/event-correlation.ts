/** Derive a stable workflow correlation from the identifiers already stored in
 * the event payload. Unknown events retain their own identity. */
export function eventCorrelationId(type: string, payload: unknown, eventId: string): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return eventId;
  const fields = payload as Record<string, unknown>;
  const keys = type.startsWith('conversation.') ? ['conversationId', 'id']
    : type.startsWith('message.') ? ['conversationId', 'messageId', 'id']
    : type.startsWith('artifact.') ? ['id', 'artifactId', 'conversationId']
    : type === 'image-asset.created' || type === 'image-asset.deleted' ? ['id']
    : type.startsWith('memory.') ? ['jobId', 'id', 'messageId', 'conversationId']
    : type.startsWith('agent.') ? ['parentTaskId', 'taskId', 'childTaskId', 'runId', 'assignmentId']
    : ['taskId', ...(type.startsWith('task.') ? ['id'] : []), 'agentId', 'runId', 'sessionId'];
  for (const key of keys) {
    const value = fields[key];
    if (typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\x00-\x20\x7f]/u.test(value)) return value;
  }
  return eventId;
}
