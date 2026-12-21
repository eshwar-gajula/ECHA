import { useCallback, useRef, useState } from 'react';
import { TaskReviewVault } from './task-review-vault';
import { clearSubmittedTaskReview, updateTaskReviewDraft, type TaskReviewDrafts } from './ui/task-review-drafts';

export type ReviewRecoveryStatus = 'locked' | 'loading' | 'off' | 'on' | 'unavailable' | 'unreadable' | 'save-error';

/** The owner lives above workspace navigation and is reset on every disconnect. */
export function useTaskReviewRecovery() {
  const vault = useRef<TaskReviewVault | null>(null);
  const generation = useRef(0);
  const writeGeneration = useRef(0);
  const enabled = useRef(false);
  const draftsRef = useRef<TaskReviewDrafts>({});
  const [drafts, setDrafts] = useState<TaskReviewDrafts>({});
  const [status, setStatus] = useState<ReviewRecoveryStatus>('locked');

  const unlock = useCallback(async (token: string) => {
    const current = ++generation.current;
    vault.current?.lock();
    enabled.current = false;
    draftsRef.current = {};
    setDrafts({});
    setStatus('loading');
    try {
      const next = new TaskReviewVault(window.sessionStorage, window.crypto);
      vault.current = next;
      const result = await next.unlock(token);
      if (current !== generation.current) return;
      if (result.status === 'restored' || result.status === 'empty') {
        const merged = { ...result.drafts, ...draftsRef.current };
        draftsRef.current = merged;
        setDrafts(merged);
        enabled.current = result.status === 'restored';
        setStatus(enabled.current ? 'on' : 'off');
      } else if (result.status !== 'superseded') setStatus(result.status);
    } catch { if (current === generation.current) setStatus('unavailable'); }
  }, []);

  const persist = useCallback((next: TaskReviewDrafts, enable = false) => {
    const owner = vault.current;
    if (!owner || (!enabled.current && !enable)) return;
    const current = generation.current;
    const write = ++writeGeneration.current;
    void (enable ? owner.enable(next) : owner.save(next)).then(ok => {
      if (current !== generation.current || write !== writeGeneration.current) return;
      setStatus(ok ? 'on' : 'save-error');
    });
  }, []);

  const change = useCallback((key: string, text: string) => {
    const next = updateTaskReviewDraft(draftsRef.current, key, text);
    draftsRef.current = next; setDrafts(next); persist(next);
  }, [persist]);

  const submitted = useCallback((key: string, text: string) => {
    const next = clearSubmittedTaskReview(draftsRef.current, key, text);
    draftsRef.current = next; setDrafts(next); persist(next);
  }, [persist]);

  const enableRecovery = useCallback(() => {
    if (!vault.current) return;
    enabled.current = true;
    persist(draftsRef.current, true);
  }, [persist]);

  const disableRecovery = useCallback(() => {
    ++writeGeneration.current;
    enabled.current = false;
    setStatus(vault.current?.disable() ? 'off' : 'unavailable');
  }, []);

  const disconnect = useCallback(() => {
    ++generation.current; ++writeGeneration.current;
    enabled.current = false;
    const removed = vault.current?.clear() ?? true;
    vault.current = null; draftsRef.current = {}; setDrafts({}); setStatus('locked');
    return removed;
  }, []);

  return { drafts, status, unlock, change, submitted, enableRecovery, disableRecovery, disconnect };
}
