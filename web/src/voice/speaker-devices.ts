export type LocalSpeaker = { id: string; label: string };
export type SpeakerOutput = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };

/** Enumeration requires a user action in the UI. Device identifiers stay in memory. */
export async function listLocalSpeakers(devices: Pick<MediaDevices, 'enumerateDevices'>): Promise<LocalSpeaker[]> {
  const seen = new Set<string>();
  return (await devices.enumerateDevices()).filter(device => {
    if (device.kind !== 'audiooutput' || !device.deviceId || device.deviceId.length > 1024 || seen.has(device.deviceId)) return false;
    seen.add(device.deviceId);
    return true;
  }).slice(0, 32).map((device, index) => ({ id: device.deviceId, label: device.label.trim().slice(0, 120) || `Speaker ${index + 1}` }));
}

/** Route before enabling playback. An unavailable sink must fail closed. */
export async function routeLocalSpeaker(player: SpeakerOutput, id: string): Promise<void> {
  if (typeof id !== 'string' || id.length > 1024) throw new Error('SPEAKER_INVALID');
  if (!player.setSinkId) {
    if (id) throw new Error('SPEAKER_ROUTING_UNAVAILABLE');
    return;
  }
  try { await player.setSinkId(id); } catch { throw new Error('SPEAKER_ROUTING_FAILED'); }
}
