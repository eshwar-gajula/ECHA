import { useId, useRef, useState } from 'react';
import type { BrowserPerformanceSample } from './browser-performance';
import { compareBrowserTiming, validateBrowserTiming } from './browser-timing-comparison.mjs';
import { readBrowserTimingFile } from './browser-timing-file';
import { Button } from './button';

const labels = {
  sampleDurationMs: 'Sample duration (ms)', domContentLoadedMs: 'DOM content loaded (ms)', loadMs: 'Page load (ms)',
  eventCount: 'Event timings', eventP50Ms: 'Event p50 (ms)', eventP95Ms: 'Event p95 (ms)',
  longTaskCount: 'Long tasks', longTaskTotalMs: 'Long-task time (ms)', longTaskMsPerMinute: 'Long-task time (ms/min)'
} as const;

type Slot = 'baseline' | 'candidate';
type Selection = { sample: BrowserPerformanceSample | null; error: string; loading: boolean };
const empty = (): Selection => ({ sample: null, error: '', loading: false });

export function BrowserTimingCompare({ current }: { current: BrowserPerformanceSample | null }) {
  const id = useId();
  const [baseline, setBaseline] = useState<Selection>(empty);
  const [candidate, setCandidate] = useState<Selection>(empty);
  const requests = useRef({ baseline: 0, candidate: 0 });
  const update = (slot: Slot, selection: Selection) => (slot === 'baseline' ? setBaseline : setCandidate)(selection);

  async function select(slot: Slot, file: File | undefined) {
    const request = ++requests.current[slot];
    if (!file) { update(slot, empty()); return; }
    update(slot, { ...empty(), loading: true });
    try {
      const sample = await readBrowserTimingFile(file);
      if (requests.current[slot] === request) update(slot, { sample, error: '', loading: false });
    } catch {
      if (requests.current[slot] === request) update(slot, { ...empty(), error: 'Select a valid format 1 timing JSON file up to 64 KiB.' });
    }
  }

  const comparison = baseline.sample && candidate.sample ? compareBrowserTiming(baseline.sample, candidate.sample) : null;
  return <section aria-labelledby={`${id}-heading`}>
    <h4 id={`${id}-heading`}>Compare browser timing samples</h4>
    <p className="help-text">Choose exported JSON files to compare on this device. Files remain in the browser and are never uploaded.</p>
    {(['baseline', 'candidate'] as const).map(slot => {
      const selection = slot === 'baseline' ? baseline : candidate;
      return <div key={slot}>
        <label htmlFor={`${id}-${slot}`}>{slot === 'baseline' ? 'Baseline sample' : 'Candidate sample'}</label>
        <input id={`${id}-${slot}`} type="file" accept=".json,application/json" aria-describedby={`${id}-${slot}-status`}
          onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void select(slot, file); }} />
        <p id={`${id}-${slot}-status`} role={selection.error ? 'alert' : 'status'} className="help-text">
          {selection.error || (selection.loading ? 'Reading local file…' : selection.sample ? `Loaded ${selection.sample.capturedAt}` : 'No sample selected.')}
        </p>
      </div>;
    })}
    {current && <Button variant="outline" onClick={() => {
      requests.current.candidate++;
      try { update('candidate', { sample: validateBrowserTiming(current), error: '', loading: false }); }
      catch { update('candidate', { ...empty(), error: 'The current sample exceeds the supported timing limits. Record a shorter sample.' }); }
    }}>Use current sample as candidate</Button>}
    {(baseline.sample || candidate.sample || baseline.error || candidate.error || baseline.loading || candidate.loading) &&
      <Button variant="ghost" onClick={() => {
        requests.current.baseline++; requests.current.candidate++; setBaseline(empty()); setCandidate(empty());
      }}>Clear comparison</Button>}
    {comparison && <div aria-live="polite">
      <p><strong>Comparison</strong> · comparability unverified</p>
      <div className="timing-comparison-table"><table>
        <caption>Baseline and candidate timing differences</caption>
        <thead><tr><th scope="col">Metric</th><th scope="col">Baseline</th><th scope="col">Candidate</th><th scope="col">Change</th></tr></thead>
        <tbody>{(Object.keys(labels) as (keyof typeof labels)[]).map(key => {
          const metric = comparison.metrics[key];
          return <tr key={key}><th scope="row">{labels[key]}</th><td>{metric?.baseline ?? '—'}</td><td>{metric?.candidate ?? '—'}</td>
            <td>{metric ? `${metric.delta > 0 ? '+' : ''}${metric.delta}${metric.percent === null ? '' : ` (${metric.percent}%)`}` : 'Unavailable'}</td></tr>;
        })}</tbody>
      </table></div>
      <ul className="help-text">{comparison.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
    </div>}
  </section>;
}
