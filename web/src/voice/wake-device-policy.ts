/** A changed default has no stable identity, so an active capture must stop. */
export function wakeDeviceChangeAction(selected: string, active: boolean): 'stop-and-select' | 'refresh' | 'none' {
  if (active && (!selected || selected === 'default' || selected === 'communications')) return 'stop-and-select';
  return selected || active ? 'refresh' : 'none';
}

/** Failed enumeration cannot establish that the selected input is still present. */
export function wakeDeviceRefreshFailure(selected: string, active: boolean, needsSelection: boolean): boolean {
  return Boolean(selected || active || needsSelection);
}

/** Browser enumeration has no cancellation API. A stalled check must fail closed. */
export async function boundedWakeDeviceCheck<T>(check: Promise<T>, timeoutMs = 3_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([check, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('MICROPHONE_CHECK_TIMEOUT')), timeoutMs);
    })]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}
