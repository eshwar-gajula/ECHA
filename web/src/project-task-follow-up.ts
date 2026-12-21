export const followUpBlockedReasons = ['superseded', 'managed-task', 'task-state', 'unresolved-effects', 'unresolved-patches'] as const;
export type FollowUpBlockedReason = typeof followUpBlockedReasons[number];
export type FollowUpEligibility = { eligible: true; reason: null } | { eligible: false; reason: FollowUpBlockedReason };

export function parseFollowUpEligibility(value: unknown): FollowUpEligibility {
  if (value && typeof value === 'object' && 'eligible' in value && 'reason' in value) {
    if (value.eligible === true && value.reason === null) return { eligible: true, reason: null };
    if (value.eligible === false && typeof value.reason === 'string' &&
        (followUpBlockedReasons as readonly string[]).includes(value.reason))
      return { eligible: false, reason: value.reason as FollowUpBlockedReason };
  }
  throw new Error('Invalid follow-up eligibility response.');
}

export const followUpReasonMessage: Record<FollowUpBlockedReason, string> = {
  superseded: 'A follow-up has already superseded this task. Open the existing follow-up to continue.',
  'managed-task': 'This task is managed by an agent or supervisor. Continue it through its owning workflow.',
  'task-state': 'This task is not in a state that allows a follow-up.',
  'unresolved-effects': 'Resolve the outstanding tool effects in Tasks before creating a follow-up.',
  'unresolved-patches': 'Review or reconcile the outstanding file proposals in Tasks before creating a follow-up.'
};
