import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiError, type createApi, type RemoteResearchSource, type ResearchSourceRecheck } from '../api';
import { Button } from './button';
import { isCurrentResearchSourceRecheck } from './research-source-recheck-validation';

export function ResearchSourceRecheck({ client, projectId, source, allowed, onUseUrl }: {
  client: ReturnType<typeof createApi> | null; projectId: string; source: RemoteResearchSource;
  allowed: boolean; onUseUrl: (url: string) => void;
}) {
  return <Recheck key={`${projectId}:${source.sourceId}:${source.sha256}:${allowed}`}
    {...{ client, projectId, source, allowed, onUseUrl }} />;
}

function Recheck({ client, projectId, source, allowed, onUseUrl }: Parameters<typeof ResearchSourceRecheck>[0]) {
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ResearchSourceRecheck | null>(null);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<'confirm' | 'trigger' | 'feedback' | null>(null);
  const [focusSequence, setFocusSequence] = useState(0);
  function requestFocus(target: 'confirm' | 'trigger' | 'feedback') {
    focusTarget.current = target; setFocusSequence(value => value + 1);
  }
  useLayoutEffect(() => {
    const target = focusTarget.current; focusTarget.current = null;
    if (target === 'confirm') confirm.current?.focus();
    else if (target === 'trigger') trigger.current?.focus();
    else if (target === 'feedback') feedback.current?.focus();
  }, [focusSequence]);
  function focusFeedbackIfNeeded() {
    if (document.activeElement === document.body || group.current?.contains(document.activeElement)) requestFocus('feedback');
  }
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  async function check() {
    if (!client || !allowed || !review || pending.current) return;
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setError(''); setResult(null);
    try {
      const response = await client.recheckResearchSource(projectId, source.sourceId, source.sha256, controller.signal);
      if (!controller.signal.aborted) {
        if (!isCurrentResearchSourceRecheck(response, source)) throw new Error('RECHECK_RESPONSE_MISMATCH');
        focusFeedbackIfNeeded(); setResult(response); setReview(false);
      }
    } catch (problem) {
      if (!controller.signal.aborted) {
        focusFeedbackIfNeeded();
        setReview(false);
        setError(problem instanceof ApiError && problem.code === 'RESEARCH_ACCESS_RESTRICTED'
          ? 'The source denied access or requires payment. The saved snapshot is unchanged.'
          : problem instanceof ApiError && problem.code === 'RESEARCH_SOURCE_STALE'
            ? 'The saved source is no longer available. Refresh the source list.'
            : 'The source could not be checked. The saved snapshot is unchanged.');
      }
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  }
  function cancel() {
    pending.current?.abort(); pending.current = null; setBusy(false); setReview(false);
    setError('Source recheck cancelled.'); requestFocus('trigger');
  }
  return <div className="research-source-recheck">
    {!review && <Button ref={trigger} type="button" variant="outline" size="sm" disabled={!client || !allowed} onClick={() => {
      setReview(true); setResult(null); setError(''); requestFocus('confirm');
    }}>Check source freshness</Button>}
    {review && <div ref={group} role="group" aria-label="Confirm source freshness check">
      <p>Contact {source.url} to compare the current content with this saved version? The saved snapshot will remain unchanged.</p>
      <Button ref={confirm} type="button" disabled={busy || !allowed} onClick={() => void check()}>Confirm freshness check</Button>{' '}
      <Button type="button" variant="outline" onClick={cancel}>{busy ? 'Cancel check' : 'Cancel review'}</Button>
    </div>}
    {busy && <p role="status">Checking source…</p>}
    {(error || result) && <div ref={feedback} tabIndex={-1} role={error ? 'alert' : 'status'}>
      {error && <p>{error}</p>}
      {result && <><p>{result.status === 'unchanged'
      ? 'Current content matches the saved snapshot.' : 'The source content has changed. Existing citations still refer to the saved snapshot.'}
      {' '}Checked {Number.isFinite(Date.parse(result.checkedAt)) ? new Date(result.checkedAt).toLocaleString() : 'at an unknown time'}.</p>
      {!!result.metadataChanges?.length && <p>Source metadata changed since this snapshot · {result.metadataChanges.join(', ')}. Existing citations retain the saved metadata.</p>}
      {result.status === 'changed' && <><p className="help-text">Current content SHA-256 {result.observedSha256}</p>
        <Button type="button" variant="outline" onClick={() => onUseUrl(source.url)}>Review current version for saving</Button></>}</>}
    </div>}
  </div>;
}
