export type LocalMicrophone = { id: string; label: string };

/** The default input is an explicit choice after a selected device disappears. */
export function microphoneChoiceValue(selected: string, needsSelection: boolean): string {
  return needsSelection ? '' : selected ? `device:${selected}` : 'default';
}

export function parseMicrophoneChoice(value: string, devices: readonly LocalMicrophone[]): string | null {
  if (value === 'default') return '';
  if (!value.startsWith('device:')) return null;
  const id = value.slice(7);
  return devices.some(device => device.id === id) ? id : null;
}

/** A removed input must never remain selected for a subsequent capture. */
export function reconcileMicrophoneSelection(selected: string, devices: readonly LocalMicrophone[]): { selected: string; removed: boolean } {
  const removed = Boolean(selected && !devices.some(device => device.id === selected));
  return { selected: removed ? '' : selected, removed };
}

/** Enumerating devices does not open a microphone. Labels may require prior browser permission. */
export async function listLocalMicrophones(devices: Pick<MediaDevices, 'enumerateDevices'>): Promise<LocalMicrophone[]> {
  const seen = new Set<string>();
  return (await devices.enumerateDevices()).filter(device => {
    if (device.kind !== 'audioinput' || !device.deviceId || device.deviceId.length > 1024 || seen.has(device.deviceId)) return false;
    seen.add(device.deviceId);
    return true;
  }).slice(0, 32).map((device, index) => ({ id: device.deviceId, label: device.label.trim().slice(0, 120) || `Microphone ${index + 1}` }));
}
