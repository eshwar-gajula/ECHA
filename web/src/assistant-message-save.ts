import { ApiError, type Message } from './api';

/** Retry an uncertain save once with the identical idempotency key and payload.
 * Never retry generation or a definitive validation/authorization failure. */
export async function saveAssistantMessage(
  save: (key: string) => Promise<Message>, expected: { conversationId: string; content: string }, key = crypto.randomUUID()
): Promise<Message> {
  const attempt = async () => {
    const result = await save(key);
    if (!result || typeof result.id !== 'string' || !result.id || result.conversationId !== expected.conversationId ||
        result.role !== 'assistant' || result.content !== expected.content) throw new ApiError(502, 'MESSAGE_RESPONSE_INVALID');
    return result;
  };
  try { return await attempt(); }
  catch (error) {
    const uncertain = error instanceof TypeError || error instanceof ApiError && error.status >= 500;
    if (!uncertain) throw error;
    return attempt();
  }
}
