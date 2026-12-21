import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from './button';
import type { TaskState } from '../api';
import { MAX_VOICE_TASK_OBJECTIVE, validateVoiceTaskObjective } from './voice-task-review-validation';

export type VoiceTaskReviewProps = {
  scopeId: string | null;
  initialTranscript: string;
  onCreate: ((objective: string, idempotencyKey: string) => Promise<string | null>) | null;
  onStart?: (taskId: string) => Promise<TaskState | null>;
  onCancelRun?: (taskId: string) => Promise<boolean>;
  onOpenTask?: (taskId: string) => void;
  startDisabled?: boolean;
  onClose: () => void;
  disabled?: boolean;
};

/** A transcript is always reviewed before any task request is made. */
export function VoiceTaskReview(props: VoiceTaskReviewProps) {
  return <ReviewForm key={JSON.stringify([props.scopeId, props.initialTranscript])} {...props} />;
}

function ReviewForm({ scopeId, initialTranscript, onCreate, onStart, onCancelRun, onOpenTask, startDisabled = false, onClose, disabled = false }: VoiceTaskReviewProps) {
  const id = useId();
  const objectiveInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { objectiveInput.current?.focus(); }, []);
  const [objective, setObjective] = useState(initialTranscript);
  const [busy, setBusy] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [returnedState, setReturnedState] = useState<TaskState | null>(null);
  const started = returnedState !== null;
  const [cancelRequested, setCancelRequested] = useState(false);
  const sent = taskId !== null;
  const [error, setError] = useState('');
  const operation = useRef<object | null>(null);
  const attempt = useRef<{ objective: string; key: string } | null>(null);
  const invalid = validateVoiceTaskObjective(objective);
  const available = Boolean(scopeId && onCreate && !disabled);

  useEffect(() => () => { operation.current = null; }, []);
  useEffect(() => {
    if (disabled && operation.current && !taskId) {
      operation.current = null; setBusy(false);
      setError('Stopped waiting for dispatch. Check Tasks before retrying because the request may have been accepted.');
    }
  }, [disabled, taskId]);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!available || !scopeId || !onCreate || invalid || sent || operation.current) return;
    const reviewed = objective.trim();
    if (attempt.current?.objective !== reviewed) attempt.current = { objective: reviewed, key: crypto.randomUUID() };
    const current = {};
    operation.current = current; setBusy(true); setError('');
    try {
      const created = await onCreate(reviewed, attempt.current.key);
      if (operation.current !== current) return;
      if (!created) throw new Error('DISPATCH_UNCONFIRMED');
      setTaskId(created);
    } catch {
      if (operation.current === current)
        setError('Dispatch could not be confirmed. Check Tasks or retry this reviewed objective safely.');
    } finally {
      if (operation.current === current) { operation.current = null; setBusy(false); }
    }
  }

  async function start() {
    if (!taskId || !onStart || disabled || startDisabled || starting || started || operation.current) return;
    const current = {};
    operation.current = current; setStarting(true); setError('');
    try {
      const state = await onStart(taskId);
      if (operation.current !== current) return;
      if (!state) throw new Error('START_UNCONFIRMED');
      setReturnedState(state);
    } catch {
      if (operation.current === current) setError('The task start could not be confirmed. Check Tasks before trying again.');
    } finally {
      if (operation.current === current) { operation.current = null; setStarting(false); setCancelRequested(false); }
    }
  }

  async function cancelRun() {
    if (!taskId || !onCancelRun || !starting || cancelRequested) return;
    setCancelRequested(true);
    try {
      if (!await onCancelRun(taskId)) throw new Error('CANCEL_UNCONFIRMED');
    } catch {
      setCancelRequested(false);
      setError('Cancellation could not be confirmed. Check the task in Tasks.');
    }
  }

  return <section className="voice-task-review" aria-labelledby={id + '-title'}>
    <h3 id={id + '-title'}>Review spoken task</h3>
    <p id={id + '-help'}>Edit the transcript before creating a project task. Nothing is dispatched until you confirm. A local run starts only when you choose it. You can continue the conversation while it runs.</p>
    <form onSubmit={event => void confirm(event)}>
      <label htmlFor={id + '-objective'}>Task objective</label>
      <textarea ref={objectiveInput} id={id + '-objective'} value={objective} maxLength={MAX_VOICE_TASK_OBJECTIVE}
        aria-describedby={id + '-help'} aria-invalid={Boolean(objective && invalid)} disabled={busy || sent || disabled}
        onChange={event => { setObjective(event.target.value); setError(''); }} />
      {objective && invalid && <p role="alert">{invalid}</p>}
      <div className="voice-task-review-actions">
        <Button type="submit" disabled={!available || Boolean(invalid) || busy || sent}>{busy ? 'Creating task…' : 'Confirm and create task'}</Button>
        {taskId && onStart && !started && <Button type="button" disabled={disabled || startDisabled || starting} onClick={() => void start()}>
          {starting ? 'Local task running…' : 'Start with local model'}</Button>}
        {starting && onCancelRun && <Button type="button" variant="outline" disabled={cancelRequested} onClick={() => void cancelRun()}>
          {cancelRequested ? 'Cancellation requested' : 'Cancel task run'}</Button>}
        {taskId && onOpenTask && <Button type="button" variant="outline" onClick={() => onOpenTask(taskId)}>Open created task</Button>}
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{sent ? 'Close review' : 'Cancel review'}</Button>
      </div>
    </form>
    {!available && <p role="status">Select an available project to create a task.</p>}
    {busy && <p role="status">Creating the reviewed task…</p>}
    {sent && <p role="status">{started ? `Local task run returned · ${returnedState}. Open the task to inspect its details.` : starting
      ? 'Local task is running. You can continue the conversation or close this review.'
      : 'Task created. Start it with a local model when ready, or use Tasks.'}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
