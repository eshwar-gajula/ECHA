/** Only index mutations invalidate displayed source versions. */
export function knowledgeIndexChanged(eventType: string): boolean {
  return eventType === 'knowledge.synced' || eventType === 'knowledge.cleared';
}
