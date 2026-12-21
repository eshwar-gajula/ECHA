import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';

export type HomeTaskDraft = { value: string; onChange: (value: string) => void; confirm: (submitted: string, id: number) => void;
  pending: 'create' | 'start' | null; begin: (kind: 'create' | 'start') => number | null; finish: (id: number) => void };

type Props = {
  projectName: string | null;
  taskDraft?: HomeTaskDraft;
  onCreateTask: (objective: string) => Promise<boolean>;
  onCreateAndStartLocalTask?: (objective: string) => Promise<boolean>;
  localTaskModelName?: string;
  localTaskRunning?: boolean;
  onCancelLocalTask?: () => Promise<boolean>;
  onOpenChat: () => void;
  onOpenProjects?: () => void;
};

/** A false result and a rejected request both leave the draft available for recovery. */
export async function submitHomeTaskDraft(action: (objective: string) => Promise<boolean>, objective: string): Promise<boolean> {
  try { return await action(objective.trim()); } catch { return false; }
}

/** A completed action may remove or disable its trigger while focus is on the page. */
export function shouldRestoreHomeComposerFocus(active: unknown, trigger: unknown, body: unknown): boolean {
  return active === trigger || active === body || active === null;
}

/** Keep plain Enter available for multiline objectives and respect IME composition. */
export function isHomeTaskSubmitShortcut(event: Pick<KeyboardEvent<HTMLTextAreaElement>, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'nativeEvent'>) {
  return event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
    !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
}

export function HomeTaskComposer({ projectName, taskDraft, onCreateTask, onCreateAndStartLocalTask, localTaskModelName,
  localTaskRunning = false, onCancelLocalTask, onOpenChat, onOpenProjects }: Props) {
  const [localObjective, setLocalObjective] = useState('');
  const objective = taskDraft?.value ?? localObjective;
  const setObjective = taskDraft?.onChange ?? setLocalObjective;
  const [localPending, setPending] = useState<'create' | 'start' | null>(null);
  const pending = taskDraft ? taskDraft.pending : localPending;
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'status'; text: string } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const cancelLock = useRef(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  async function submit(kind: 'create' | 'start') {
    const action = kind === 'create' ? onCreateTask : onCreateAndStartLocalTask;
    if (!action || !projectName || !objective.trim() || lock.current || (kind === 'start' && (localTaskRunning || !localTaskModelName))) return;
    const operation = taskDraft?.begin(kind);
    if (taskDraft && operation == null) return;
    lock.current = true;
    const trigger = document.activeElement;
    if (!taskDraft) setPending(kind);
    setFeedback(null);
    const submitted = objective;
    const success = await submitHomeTaskDraft(action, submitted);
    lock.current = false;
    // A workspace can unmount while the request is in flight. Clear only the
    // submitted project draft, and preserve any edits made after submission.
    if (success && taskDraft && operation != null) taskDraft.confirm(submitted, operation);
    if (operation != null) taskDraft?.finish(operation);
    if (!mounted.current) return;
    if (!taskDraft) setPending(null);
    if (success && !taskDraft) setLocalObjective('');
    setFeedback(success ? { kind: 'status', text: kind === 'create' ? 'Task created.' : 'Task saved. Check Tasks for its current status.' }
      : { kind: 'error', text: kind === 'create' ? 'Could not confirm task creation. Your draft is preserved. Check Tasks before retrying.'
        : 'Could not confirm the local task start. Your draft is preserved. Check Tasks before retrying.' });
    window.requestAnimationFrame(() => {
      if (mounted.current && shouldRestoreHomeComposerFocus(document.activeElement, trigger, document.body) && form.current?.isConnected) input.current?.focus();
    });
  }

  async function cancel() {
    if (!onCancelLocalTask || cancelLock.current) return;
    const trigger = document.activeElement;
    cancelLock.current = true;
    setCancelling(true);
    setFeedback(null);
    let success = false;
    try { success = await onCancelLocalTask(); } catch { /* Report the unconfirmed cancellation below. */ }
    finally { cancelLock.current = false; }
    if (!mounted.current) return;
    setCancelling(false);
    setFeedback(success ? { kind: 'status', text: 'Cancellation requested.' }
      : { kind: 'error', text: 'Could not confirm cancellation. Check the task status before retrying.' });
    window.requestAnimationFrame(() => {
      if (mounted.current && form.current?.isConnected && shouldRestoreHomeComposerFocus(document.activeElement, trigger, document.body)) {
        if (input.current && !input.current.disabled) input.current.focus();
        else form.current.focus();
      }
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void submit('create'); }

  return <form ref={form} className="home-task-composer" tabIndex={-1} onSubmit={onSubmit} aria-label="Create a quick task">
    <label className="home-composer-label" htmlFor="home-task-objective">New task</label>
    <textarea ref={input} id="home-task-objective" rows={2} maxLength={10000} value={objective}
      onChange={event => { setObjective(event.target.value); setFeedback(null); }} placeholder="Tell ECHA what you need…"
      onKeyDown={event => { if (isHomeTaskSubmitShortcut(event)) { event.preventDefault(); void submit('create'); } }}
      aria-describedby={feedback ? 'home-task-shortcut home-task-feedback' : 'home-task-shortcut'} disabled={!projectName || Boolean(pending)} />
    <span className="home-muted" id="home-task-shortcut" hidden={!projectName}>Press Ctrl+Enter or Command+Enter to create the task.</span>
    <div className="home-composer-actions">
      {!projectName && <span className="home-muted" id="home-project-required">Choose a project to create a task.</span>}
      {!projectName && onOpenProjects && <button className="home-chat-action" type="button" onClick={onOpenProjects}
        aria-describedby="home-project-required">Choose a project</button>}
      {projectName && onCreateAndStartLocalTask && !localTaskModelName && <span className="home-muted">Connect a local model with tool calling to start immediately.</span>}
      <button className="home-chat-action" type="button" onClick={onOpenChat}>Open conversation</button>
      {onCreateAndStartLocalTask && <button className="home-chat-action" type="button"
        disabled={!projectName || !objective.trim() || Boolean(pending) || localTaskRunning || !localTaskModelName}
        title={localTaskModelName ? `Start with ${localTaskModelName} on this device` : 'Connect a local model with tool calling to start a task'}
        onClick={() => void submit('start')}>{pending === 'start' ? 'Starting locally…' : 'Create and start locally'}</button>}
      {onCancelLocalTask && <button className="home-chat-action" type="button" disabled={cancelling} aria-busy={cancelling}
        onClick={() => void cancel()}>{cancelling ? 'Requesting cancellation…' : 'Cancel local task'}</button>}
      <button className="home-primary-action" type="submit" disabled={!projectName || !objective.trim() || Boolean(pending)}>
        {pending === 'create' ? 'Adding task…' : 'Create task'}</button>
    </div>
    {feedback && <p id="home-task-feedback" className={feedback.kind === 'error' ? 'home-error' : 'home-inline-status'}
      role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.text}</p>}
  </form>;
}
