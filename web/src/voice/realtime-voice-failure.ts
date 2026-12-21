/** Translate browser failures to actionable messages without exposing device or service details. */
export function realtimeVoiceFailureMessage(error: unknown): string {
  if (error instanceof Error && error.message === 'VOICE_CAPTURE_BUSY')
    return 'Another voice input is active. Stop it before starting cloud voice, then review consent.';
  const name = error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError': case 'PermissionDeniedError': case 'SecurityError':
      return 'Microphone access was denied. Check browser and device permissions, then review consent before retrying.';
    case 'NotFoundError': case 'DevicesNotFoundError':
      return 'No microphone was available. Connect an input or choose another microphone, then review consent.';
    case 'NotReadableError': case 'TrackStartError':
      return 'The microphone could not be opened. Close other applications using it or choose another input.';
    case 'OverconstrainedError': case 'ConstraintNotSatisfiedError':
      return 'The selected microphone is unavailable. Choose an input again before retrying.';
    case 'TimeoutError':
      return 'The voice connection timed out. Check the connection and review consent before retrying.';
    default:
      return 'Cloud voice could not continue. Check microphone permission and the connection, then review consent before retrying.';
  }
}
