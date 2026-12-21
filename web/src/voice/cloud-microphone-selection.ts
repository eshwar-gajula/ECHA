import { listLocalMicrophones, microphoneChoiceValue, parseMicrophoneChoice, reconcileMicrophoneSelection, type LocalMicrophone } from './microphone-devices';

export type CloudMicrophoneState = Readonly<{
  devices: readonly LocalMicrophone[]; selected: string; needsSelection: boolean; status: string;
}>;

export const initialCloudMicrophoneState: CloudMicrophoneState = {
  devices: [], selected: '', needsSelection: false, status: ''
};

/** A selected device is never silently replaced by the system default. */
export function reconcileCloudMicrophones(state: CloudMicrophoneState, devices: readonly LocalMicrophone[]): CloudMicrophoneState {
  const selection = reconcileMicrophoneSelection(state.selected, devices);
  if (selection.removed) return { devices, selected: '', needsSelection: true,
    status: 'The selected microphone was removed. Choose an input before starting cloud voice.' };
  return { ...state, devices, status: state.needsSelection ? 'Choose an input before starting cloud voice.' : devices.length ? `${devices.length} microphone option(s) available.`
    : 'No named microphone options are available. The system default may still work.' };
}

export function chooseCloudMicrophone(state: CloudMicrophoneState, value: string): CloudMicrophoneState {
  const selected = parseMicrophoneChoice(value, state.devices);
  if (selected === null) return state;
  return { ...state, selected, needsSelection: false, status: 'Microphone selection updated.' };
}

export function cloudMicrophoneConstraints(state: CloudMicrophoneState): MediaStreamConstraints | null {
  if (state.needsSelection || (state.selected && !state.devices.some(device => device.id === state.selected))) return null;
  return { audio: state.selected ? { deviceId: { exact: state.selected } } : true, video: false };
}

/** Enumeration never requests media permission. A newer operation supersedes older results. */
export class CloudMicrophoneCatalog {
  private state = initialCloudMicrophoneState;
  private generation = 0;
  private disposed = false;
  private active = false;

  constructor(private readonly devices: Pick<MediaDevices, 'enumerateDevices'> | undefined,
    private readonly changed: (state: CloudMicrophoneState) => void, private readonly revoked: () => void) {}

  setActive(active: boolean) { this.active = active; }
  getState() { return this.state; }
  private publish(state: CloudMicrophoneState) { this.state = state; this.changed(state); }

  choose(value: string) {
    if (this.disposed) return;
    const next = chooseCloudMicrophone(this.state, value);
    if (next !== this.state) {
      this.generation++;
      if (this.active && next.selected !== this.state.selected) { this.active = false; this.revoked(); }
      this.publish(next);
    }
  }

  async refresh() {
    if (this.disposed) return;
    const generation = ++this.generation;
    this.publish({ ...this.state, status: 'Checking microphone options…' });
    try {
      if (!this.devices?.enumerateDevices) throw new Error('UNAVAILABLE');
      const devices = await listLocalMicrophones(this.devices);
      if (this.disposed || generation !== this.generation) return;
      const next = reconcileCloudMicrophones(this.state, devices);
      const removed = !this.state.needsSelection && next.needsSelection;
      this.publish(next);
      if (removed && this.active) { this.active = false; this.revoked(); }
    } catch {
      if (this.disposed || generation !== this.generation) return;
      const mustReselect = this.active || Boolean(this.state.selected) || this.state.needsSelection;
      this.publish({ devices: [], selected: '', needsSelection: mustReselect,
        status: 'Microphone options could not be checked. Refresh or explicitly choose the system default.' });
      if (this.active) { this.active = false; this.revoked(); }
    }
  }

  /** The system default can change without a stable device ID. Stop an active default capture. */
  deviceChanged() {
    if (this.disposed) return;
    if (this.active && (!this.state.selected || this.state.selected === 'default' || this.state.selected === 'communications')) {
      this.active = false;
      this.publish({ ...this.state, selected: '', needsSelection: true, status: 'The default microphone may have changed. Choose an input before restarting.' });
      this.revoked();
    }
    void this.refresh();
  }

  dispose() { this.disposed = true; this.generation++; }
}

export { microphoneChoiceValue };
