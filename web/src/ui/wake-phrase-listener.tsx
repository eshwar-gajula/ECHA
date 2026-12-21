import { useEffect, useRef, useState } from 'react';
import { createWakeListener, type WakeListenerState } from '../voice/wake-listener';
import { listLocalMicrophones, microphoneChoiceValue, parseMicrophoneChoice, reconcileMicrophoneSelection, type LocalMicrophone } from '../voice/microphone-devices';
import { boundedWakeDeviceCheck, wakeDeviceChangeAction, wakeDeviceRefreshFailure } from '../voice/wake-device-policy';

const listeningStates: ReadonlySet<WakeListenerState> = new Set(['requesting', 'listening', 'checking', 'follow-up', 'transcribing']);

export type WakePhraseListenerProps = {
  apiToken: string;
  disabled?: boolean;
  /** Notification only. The caller decides how to present a new voice input action. */
  onWake(): void;
  /** Enables a separately consented, one-turn follow-up for review. */
  onTranscript?: (text: string) => void;
};

/** Explicitly started foreground listening, with a visible stop control. */
export function WakePhraseListener({ apiToken, disabled = false, onWake, onTranscript }: WakePhraseListenerProps) {
  const [state, setState] = useState<WakeListenerState>('idle');
  const [message, setMessage] = useState('');
  const [followUp, setFollowUp] = useState(false);
  const [devices, setDevices] = useState<LocalMicrophone[]>([]);
  const [device, setDevice] = useState('');
  const [needsSelection, setNeedsSelection] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState('');
  const selected = useRef('');
  const activeRef = useRef(false);
  const needsSelectionRef = useRef(false);
  const request = useRef(0);
  const listener = useRef<ReturnType<typeof createWakeListener> | null>(null);
  const wakeCallback = useRef(onWake);
  wakeCallback.current = onWake;
  const transcriptCallback = useRef(onTranscript);
  transcriptCallback.current = onTranscript;
  useEffect(() => {
    let mounted = true;
    const instance = createWakeListener({ apiToken, onState: (next, detail) => { if (mounted) {
      activeRef.current = listeningStates.has(next); setState(next); setMessage(detail ?? ''); } },
      onWake: () => wakeCallback.current(),
      onTranscript: text => transcriptCallback.current?.(text) });
    listener.current = instance;
    const stopWhenHidden = () => { if (document.visibilityState === 'hidden') instance.stop(); };
    const stopOnPageHide = () => instance.stop();
    document.addEventListener('visibilitychange', stopWhenHidden);
    window.addEventListener('pagehide', stopOnPageHide);
    return () => {
      mounted = false;
      activeRef.current = false; request.current++;
      document.removeEventListener('visibilitychange', stopWhenHidden);
      window.removeEventListener('pagehide', stopOnPageHide);
      listener.current = null;
      instance.dispose();
    };
  }, [apiToken]);
  useEffect(() => { if (disabled) listener.current?.stop(); }, [disabled]);
  async function refreshDevices() {
    const generation = ++request.current;
    try {
      if (!navigator.mediaDevices?.enumerateDevices) throw new Error();
      const available = await boundedWakeDeviceCheck(listLocalMicrophones(navigator.mediaDevices));
      if (request.current !== generation) return;
      setDevices(available);
      if (reconcileMicrophoneSelection(selected.current, available).removed) {
        selected.current = ''; needsSelectionRef.current = true; setDevice(''); setNeedsSelection(true);
        listener.current?.stop();
        setDeviceStatus('Selected microphone was removed. Choose an input before listening.');
      } else setDeviceStatus(available.length ? 'Microphone options updated.' : 'No input options were reported. System default may still work.');
    } catch {
      if (request.current !== generation) return;
      if (wakeDeviceRefreshFailure(selected.current, activeRef.current, needsSelectionRef.current)) {
        selected.current = ''; needsSelectionRef.current = true; setDevice(''); setNeedsSelection(true);
        listener.current?.stop();
        setDeviceStatus('Microphone options could not be verified. Listening stopped. Choose an input before restarting.');
      } else setDeviceStatus('Microphone options are unavailable. Check browser permissions.');
    }
  }
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.addEventListener) return;
    const changed = () => {
      const action = wakeDeviceChangeAction(selected.current, activeRef.current);
      if (action === 'stop-and-select') {
        request.current++; selected.current = ''; needsSelectionRef.current = true;
        setDevice(''); setNeedsSelection(true); listener.current?.stop();
        setDeviceStatus('The default microphone may have changed. Listening stopped. Choose an input before restarting.');
      } else if (action === 'refresh') void refreshDevices();
    };
    media.addEventListener('devicechange', changed);
    return () => { request.current++; media.removeEventListener('devicechange', changed); };
  }, []);
  const active = state === 'requesting' || state === 'listening' || state === 'checking' || state === 'follow-up' || state === 'transcribing';
  const labels: Record<WakeListenerState, string> = {
    idle: 'Microphone off.', requesting: 'Requesting microphone permission…', listening: 'Listening locally for “Hey ECHA”…',
    checking: 'Checking speech on this device…', detected: 'Wake phrase detected. Microphone off.',
    'follow-up': 'Listening for one follow-up on this device…', transcribing: 'Microphone off. Transcribing locally…',
    ready: 'Follow-up ready. Microphone off.', expired: 'Listening ended. Microphone off.', error: 'Listening stopped. Microphone off.'
  };
  return <section aria-label="Wake phrase listening" className="grid gap-2 rounded-xl border border-border p-3 text-sm">
    <strong>Wake phrase</strong>
    <p>Start a 25-second foreground session and say “Hey ECHA”. Audio is processed on this device and discarded.</p>
    <details onToggle={event => { if (event.currentTarget.open) void refreshDevices(); }}>
      <summary>Wake microphone settings</summary>
      <label>Input device <select value={microphoneChoiceValue(device, needsSelection)} disabled={active || disabled} onChange={event => {
        const next = parseMicrophoneChoice(event.target.value, devices);
        if (next === null) return;
        request.current++; selected.current = next; needsSelectionRef.current = false; setDevice(next); setNeedsSelection(false);
        setDeviceStatus('Microphone selection updated.');
      }}>
        {needsSelection && <option value="" disabled>Choose an input</option>}
        <option value="default">System default</option>
        {devices.map(item => <option key={item.id} value={'device:' + item.id}>{item.label}</option>)}
      </select></label>
      <button type="button" disabled={active || disabled} onClick={() => void refreshDevices()}>Refresh wake microphones</button>
      {deviceStatus && <p role="status">{deviceStatus}</p>}
    </details>
    {onTranscript && <label className="flex items-start gap-2">
      <input type="checkbox" checked={followUp} disabled={active || disabled} onChange={event => setFollowUp(event.target.checked)} />
      <span>Listen for one follow-up after the wake phrase. The microphone stops after 15 seconds and the transcript goes to the draft for review.</span>
    </label>}
    <div><button type="button" className="rounded-md border border-border px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2"
      disabled={(disabled || needsSelection) && !active} onClick={() => active ? listener.current?.stop() : void listener.current?.start(followUp, device || undefined)}>
      {active ? 'Stop listening' : 'Listen for wake phrase'}</button></div>
    <p role="status" aria-live="polite">{labels[state]} {message}</p>
  </section>;
}
