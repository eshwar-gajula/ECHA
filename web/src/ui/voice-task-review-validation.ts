export const MAX_VOICE_TASK_OBJECTIVE = 10_000;

/** Keep the reviewed text identical to the text sent to the task service. */
export function validateVoiceTaskObjective(value: string): string | null {
  const objective = value.trim();
  if (!objective) return 'Enter a task objective before dispatching.';
  if (objective.length > MAX_VOICE_TASK_OBJECTIVE) return 'The task objective must be 10,000 characters or fewer.';
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(objective))
    return 'Remove control or direction-changing characters before dispatching.';
  return null;
}
