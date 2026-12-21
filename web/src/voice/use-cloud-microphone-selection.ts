import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CloudMicrophoneCatalog, cloudMicrophoneConstraints, initialCloudMicrophoneState, microphoneChoiceValue } from './cloud-microphone-selection';

/** Device IDs stay in this mounted panel. Call refresh only after opening device settings. */
export function useCloudMicrophoneSelection({ active, onRevoked }: { active: boolean; onRevoked: () => void }) {
  const [state, setState] = useState(initialCloudMicrophoneState);
  const catalog = useRef<CloudMicrophoneCatalog | null>(null);
  const revoked = useRef(onRevoked);
  const activeRef = useRef(active);
  const opened = useRef(false);
  revoked.current = onRevoked;
  activeRef.current = active;

  useEffect(() => {
    const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
    const current = new CloudMicrophoneCatalog(media, setState, () => revoked.current());
    catalog.current = current; current.setActive(activeRef.current);
    const changed = () => { if (opened.current || activeRef.current) current.deviceChanged(); };
    media?.addEventListener?.('devicechange', changed);
    return () => {
      media?.removeEventListener?.('devicechange', changed);
      current.dispose();
      if (catalog.current === current) catalog.current = null;
    };
  }, []);

  useLayoutEffect(() => { catalog.current?.setActive(active); }, [active]);
  const refresh = useCallback(() => { opened.current = true; return catalog.current?.refresh(); }, []);
  const choose = useCallback((value: string) => { catalog.current?.choose(value); }, []);
  const audioConstraints = useCallback(() => catalog.current ? cloudMicrophoneConstraints(catalog.current.getState()) : null, []);
  return { devices: state.devices, choice: microphoneChoiceValue(state.selected, state.needsSelection), needsSelection: state.needsSelection, status: state.status,
    refresh, choose, audioConstraints };
}
