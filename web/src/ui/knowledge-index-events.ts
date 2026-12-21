/** Only index mutations invalidate displayed source versions. */
export function knowledgeIndexChanged(eventType: string): boolean {
  return eventType === 'knowledge.synced' || eventType === 'knowledge.cleared';
}

/** Refresh status also depends on approval, scan outcomes and index generation. */
export function knowledgeRefreshChanged(eventType: string): boolean {
  return knowledgeIndexChanged(eventType) || [
    'knowledge.refresh-enabled', 'knowledge.refresh-disabled', 'knowledge.refresh-root-revoked',
    'knowledge.refresh-retrying', 'knowledge.refresh-recovered', 'knowledge.refresh-ready'
  ].includes(eventType);
}
