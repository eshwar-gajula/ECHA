import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { createApi, TaskState } from '../api';
import { describeCommitObservation } from '../lib/git-commit-reconciliation';
import { WorkspaceGitWorktrees } from './workspace-git-worktrees';
import { WorkspaceGitDivergence } from './workspace-git-divergence';
import { WorkspaceGitLocalFetch } from './workspace-git-local-fetch';

const GitDiffView = lazy(() => import('./monaco-editor-view').then(module => ({ default: module.MonacoDiffView })));

type WorkspaceGitPanelProps = {
  client: ReturnType<typeof createApi>; projectId: string; taskId: string | null; taskState: TaskState | null; scopeGeneration: number;
};

export function WorkspaceGitPanel(props: WorkspaceGitPanelProps) {
  return <WorkspaceGitPanelContent key={JSON.stringify([props.projectId, props.taskId, props.scopeGeneration])} {...props} />;
}

function WorkspaceGitPanelContent({ client, projectId, taskId, taskState, scopeGeneration }: WorkspaceGitPanelProps) {
  const enabled = Boolean(taskId && taskState && !['queued', 'paused'].includes(taskState));
  const status = useQuery({ queryKey: ['workspace-git-status', projectId, taskId, scopeGeneration, taskState],
    queryFn: ({ signal }) => client.workspaceGitStatus(projectId, taskId!, signal), enabled,
    retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  const checkpoints = useQuery({ queryKey: ['workspace-git-patches', projectId, taskId, scopeGeneration],
    queryFn: ({ signal }) => client.workspaceCheckpoints(projectId, taskId!, signal), enabled,
    retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  const [selection, setSelection] = useState<{ scope: string; ids: string[] }>({ scope: '', ids: [] });
  const scope = `${projectId}:${taskId}:${scopeGeneration}`;
  const ids = selection.scope === scope ? selection.ids : [];
  const preparation = useMutation({ mutationFn: (selected: string[]) => client.prepareWorkspaceGitCommit(projectId, taskId!, selected) });
  const [message, setMessage] = useState('');
  const [approval, setApproval] = useState<{ id: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(Date.now);
  const consumed = useRef(false);
  const [observation, setObservation] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [reviewPath, setReviewPath] = useState<string | null>(null);
  const review = useQuery({ queryKey: ['workspace-git-status-review', projectId, taskId, scopeGeneration, reviewPath],
    queryFn: ({ signal }) => client.workspaceGitDiff(projectId, taskId!, reviewPath!, signal),
    enabled: enabled && !!reviewPath, retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  const approve = useMutation({ mutationFn: () => {
    if (!preparation.data) throw new Error('PREPARATION_REQUIRED');
    return client.approveWorkspaceGitCommit(projectId, taskId!, ids, preparation.data.fingerprint, message.trim());
  }, onSuccess: result => { consumed.current = false; setApproval({ id: result.approvalId, expiresAt: Date.now() + result.expiresInSeconds * 1000 }); setNow(Date.now()); } });
  const commit = useMutation({ mutationFn: (id: string) => client.commitWorkspaceGit(projectId, taskId!, id),
    onSettled: () => { setApproval(null); void status.refetch(); void checkpoints.refetch(); } });
  const revoke = useMutation({ mutationFn: (id: string) => client.revokeWorkspaceGitApproval(projectId, taskId!, id),
    onSettled: () => { setApproval(null); approve.reset(); } });
  useEffect(() => {
    if (!approval) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [approval]);
  function resetPreparation() {
    if (approval && !consumed.current) revoke.mutate(approval.id);
    preparation.reset(); approve.reset(); commit.reset(); setApproval(null); consumed.current = false; setObservation(null);
  }
  async function inspectCommit() {
    if (checking) return;
    setChecking(true); setObservation(null);
    try {
      const fresh = await status.refetch();
      if (fresh.isError || !fresh.data) setObservation('Git status could not be refreshed. Inspect the repository manually before retrying.');
      else setObservation(describeCommitObservation(commit.data?.commit, fresh.data));
    } finally { setChecking(false); }
  }
  return <section className="developer-files-panel" aria-labelledby="workspace-git-title">
    <header className="developer-files-heading"><div><p className="home-eyebrow">REPOSITORY</p>
      <h2 id="workspace-git-title">Git status</h2>
      <p className="developer-files-subtitle">Read-only status of this task’s bound workspace. Changes remain untouched.</p></div>
      <button type="button" className="activity-secondary-button" disabled={!enabled || status.isFetching}
        onClick={() => void status.refetch()}>{status.isFetching ? 'Refreshing…' : 'Refresh status'}</button>
    </header>
    {!enabled && <p className="developer-file-state">Select a task with a bound workspace to inspect Git status.</p>}
    {enabled && status.isPending && <p className="developer-file-state" role="status">Loading Git status…</p>}
    {enabled && status.isError && <p className="developer-file-state" role="alert">Git status is unavailable. Check the task workspace and repository configuration.</p>}
    {enabled && status.data && <>
      <p className="developer-files-subtitle" role="status">Branch {status.data.branch ?? 'detached or unavailable'} · {status.data.head?.slice(0, 12) ?? 'No commit'} · {status.data.worktreeCount} worktree(s)</p>
      <details><summary>Local branches ({status.data.branches.length})</summary>
        {status.data.branches.length ? <ul>{status.data.branches.map(branch => <li key={branch}><code>{branch}</code></li>)}</ul> : <p>No local branches found.</p>}
      </details>
      <p>{status.data.conflicts > 0 ? `${status.data.conflicts} merge conflict(s) need attention.` : 'No merge conflicts reported.'}</p>
      {status.data.entries.length ? <ul className="developer-file-results">{status.data.entries.map(entry => <li key={entry.path}>
        <code>{entry.path}</code> <span> · Index {entry.index.trim() || 'clean'} · Working tree {entry.working.trim() || 'clean'}{entry.conflict ? ' · Conflict' : ''}</span>
        {!entry.conflict && <>{' '}<button type="button" className="activity-secondary-button" aria-pressed={reviewPath === entry.path}
          onClick={() => setReviewPath(reviewPath === entry.path ? null : entry.path)}>Review file diff</button></>}
      </li>)}</ul> : <p>No visible changed files.</p>}
      {reviewPath && <section aria-label="Working tree file review">
        <h3>File review · {reviewPath}</h3>
        <button type="button" className="activity-secondary-button" onClick={() => void review.refetch()} disabled={review.isFetching}>Refresh file diff</button>{' '}
        <button type="button" className="activity-secondary-button" onClick={() => setReviewPath(null)}>Close file diff</button>
        {review.isPending && <p role="status">Loading verified file comparison…</p>}
        {review.isError && <p role="alert">The file comparison is unavailable, private, or changed. Refresh the status and review again.</p>}
        {review.data && review.data.path === reviewPath && <>
          <p role="status">{review.data.modifiedSha256 === null ? 'Deleted file compared with committed HEAD' :
            review.data.tracked ? 'Saved workspace file compared with committed HEAD' : 'Untracked file compared with an empty original'}</p>
          <div className="developer-monaco-shell"><Suspense fallback={<p role="status">Loading comparison editor…</p>}>
            <GitDiffView path={review.data.path} original={review.data.original} modified={review.data.modified} />
          </Suspense></div>
        </>}
      </section>}
      {status.data.hiddenEntries > 0 && <p>{status.data.hiddenEntries} private or excess entries withheld.</p>}
    </>}
    {enabled && <WorkspaceGitHistory client={client} projectId={projectId} taskId={taskId!} />}
    {enabled && <WorkspaceGitWorktrees client={client} projectId={projectId} taskId={taskId!} />}
    {enabled && <WorkspaceGitDivergence client={client} projectId={projectId} taskId={taskId!} />}
    {enabled && <WorkspaceGitLocalFetch client={client} projectId={projectId} taskId={taskId!} />}
    {enabled && <details><summary>Prepare agent changes for commit</summary>
      <p>Select up to 16 applied patches. Preparation verifies current file hashes and the Git index without staging anything.</p>
      {checkpoints.isPending && <p role="status">Loading applied patches…</p>}
      {checkpoints.isError && <p role="alert">Applied patches could not be loaded.</p>}
      {checkpoints.data?.checkpoints.length === 0 && <p>No applied patches are available.</p>}
      {checkpoints.data?.checkpoints.map(patch => <label key={patch.id}>
        <input type="checkbox" checked={ids.includes(patch.id)} disabled={preparation.isPending || approve.isPending || commit.isPending || (!ids.includes(patch.id) && ids.length >= 16)}
          onChange={event => { resetPreparation(); setSelection({ scope, ids: event.target.checked ? [...ids, patch.id] : ids.filter(id => id !== patch.id) }); }} />{' '}{patch.path}
      </label>)}
      <button type="button" className="activity-secondary-button" disabled={!ids.length || preparation.isPending || approve.isPending || commit.isPending}
        onClick={() => { resetPreparation(); preparation.mutate(ids); }}>Prepare selected patches</button>
      {preparation.isError && <p role="alert">Preparation failed. Check for staged changes, conflicts or files changed since the patch was applied.</p>}
      {preparation.isSuccess && <div role="status"><p>Prepared {preparation.data.files.length} verified file(s). No files were staged or committed.</p>
        <p>Target branch <code>{preparation.data.branch}</code></p>
        <p>Base commit <code>{preparation.data.head}</code></p><p>Fingerprint <code>{preparation.data.fingerprint}</code></p></div>}
      {preparation.isSuccess && <div>
        <ul aria-label="Files in proposed commit">{preparation.data.files.map(file => <li key={file.patchId}><code>{file.path}</code></li>)}</ul>
        <label htmlFor="git-commit-message">Commit message</label>
        <input id="git-commit-message" value={message} maxLength={200} disabled={approve.isPending || Boolean(approval) || commit.isPending || commit.isSuccess}
          onChange={event => setMessage(event.target.value)} />
        {!approval && !commit.isSuccess && !commit.isError && <button type="button" disabled={!message.trim() || approve.isPending || commit.isPending}
          onClick={() => approve.mutate()}>Approve this exact commit</button>}
        {approve.isError && <p role="alert">Approval failed. Prepare the changes again before retrying.</p>}
        {approval && <><p role="status">Approved for this selection and message. {now >= approval.expiresAt ? 'Approval expired.' : 'Approval expires shortly.'}</p>
          <button type="button" disabled={now >= approval.expiresAt || commit.isPending} onClick={() => {
            if (consumed.current || !approval || Date.now() >= approval.expiresAt) return;
            consumed.current = true; commit.mutate(approval.id);
          }}>Create approved commit</button>
          <button type="button" disabled={commit.isPending || revoke.isPending} onClick={resetPreparation}>Discard approval</button></>}
        {revoke.isError && <p role="alert">Approval revocation could not be confirmed. It expires automatically within five minutes.</p>}
        {commit.isError && <p role="alert">Commit outcome is unknown. Inspect Git status and history before preparing another commit.</p>}
        {commit.isSuccess && <p role="status">{commit.data.status === 'committed' ? 'Commit created.' : 'Commit finalization is uncertain. Inspect Git status and history before retrying.'} {commit.data.commit && <code>{commit.data.commit}</code>}</p>}
        {(commit.isError || commit.data?.status === 'uncertain') && <div>
          <button type="button" disabled={checking || status.isFetching} onClick={() => void inspectCommit()}>{checking ? 'Inspecting…' : 'Inspect current Git status'}</button>
          {observation && <p role="status">{observation}</p>}
          <p>Inspection is read-only. No commit will be retried automatically.</p>
        </div>}
      </div>}
    </details>}
  </section>;
}

function WorkspaceGitHistory({ client, projectId, taskId }: { client: ReturnType<typeof createApi>; projectId: string; taskId: string }) {
  const [open, setOpen] = useState(false);
  const [selectedCommit, setSelectedCommit] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [page, setPage] = useState<{ offset: number; head: string | null }>({ offset: 0, head: null });
  const history = useQuery({ queryKey: ['workspace-git-history', projectId, taskId, page.offset, page.head],
    queryFn: ({ signal }) => client.workspaceGitHistory(projectId, taskId, page.offset, page.head, signal),
    enabled: open, retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  const files = useQuery({ queryKey: ['workspace-git-commit-files', projectId, taskId, history.data?.head, selectedCommit],
    queryFn: ({ signal }) => client.workspaceGitCommitFiles(projectId, taskId, selectedCommit!, history.data!.head, signal),
    enabled: open && !!selectedCommit && !!history.data, retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  const diff = useQuery({ queryKey: ['workspace-git-historical-diff', projectId, taskId, history.data?.head, selectedCommit, selectedPath],
    queryFn: ({ signal }) => client.workspaceGitHistoricalDiff(projectId, taskId, selectedCommit!, history.data!.head, selectedPath!, signal),
    enabled: open && !!selectedCommit && !!selectedPath && !!history.data, retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  function restart() {
    setSelectedCommit(null); setSelectedPath(null);
    if (page.offset === 0 && page.head === null) void history.refetch();
    else setPage({ offset: 0, head: null });
  }
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Repository history</summary>
    <p>Read-only commit history, bound to the current HEAD for each page.</p>
    <button type="button" className="activity-secondary-button" disabled={history.isFetching} onClick={restart}>Refresh history</button>
    {history.isPending && <p role="status">Loading commit history…</p>}
    {history.isError && <p role="alert">History is unavailable or HEAD changed. Refresh to inspect the current repository.</p>}
    {history.data && <>
      <p role="status">Commits {page.offset + 1}–{page.offset + history.data.commits.length} · HEAD <code>{history.data.head.slice(0, 12)}</code></p>
      <ol start={page.offset + 1} aria-label="Repository commits">{history.data.commits.map(commit => <li key={commit.hash}>
        <code title={commit.hash}>{commit.hash.slice(0, 12)}</code> · {commit.subject ?? 'Subject withheld'} · {commit.author ?? 'Author withheld'} · <time dateTime={commit.date}>{commit.date}</time>
        {' '}<button type="button" className="activity-secondary-button" aria-pressed={selectedCommit === commit.hash}
          onClick={() => { setSelectedPath(null); setSelectedCommit(selectedCommit === commit.hash ? null : commit.hash); }}>Inspect changed files</button>
      </li>)}</ol>
      {selectedCommit && files.isPending && <p role="status">Loading changed files…</p>}
      {selectedCommit && files.isError && <p role="alert">Changed files are unavailable or HEAD changed. Refresh history before retrying.</p>}
      {selectedCommit && files.data && files.data.head === history.data.head && files.data.commit === selectedCommit && <section aria-label="Commit changed files">
        <p>Commit <code>{files.data.commit}</code> · {files.data.firstParent ? 'Compared with first parent' : 'Root commit'}</p>
        {files.data.files.length ? <ul>{files.data.files.map(file => <li key={file.path}><code>{file.path}</code> ·
          {{ A: 'Added', D: 'Deleted', M: 'Modified', T: 'Type changed' }[file.status]}{' '}
          {file.status !== 'T' && <button type="button" className="activity-secondary-button" aria-pressed={selectedPath === file.path}
            onClick={() => setSelectedPath(selectedPath === file.path ? null : file.path)}>Inspect historical diff</button>}</li>)}</ul> : <p>No visible changed files.</p>}
        {files.data.withheld > 0 && <p>{files.data.withheld} private or excess paths withheld.</p>}
      </section>}
      {selectedPath && diff.isPending && <p role="status">Loading historical diff…</p>}
      {selectedPath && diff.isError && <p role="alert">Historical diff is unavailable, private, too large, or HEAD changed.</p>}
      {selectedPath && diff.data && diff.data.head === history.data.head && diff.data.commit === selectedCommit && diff.data.path === selectedPath &&
        <section aria-label="Historical file diff"><h3>Historical diff · {diff.data.path}</h3>
          <p>Compared with the first parent. Line endings are shown for each line.</p>
          <ol aria-label="Historical diff lines">{diff.data.lines.map((line, index) => <li key={index}>
            <span>{line.kind} · old {line.oldLine ?? '—'} · new {line.newLine ?? '—'} · {line.ending}</span>{' '}<code style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{line.text}</code>
          </li>)}</ol>
          {diff.data.truncated && <p role="status">Diff limited to 500 lines, prioritizing changes and nearby context.</p>}
        </section>}
      <button type="button" className="activity-secondary-button" disabled={!page.offset || history.isFetching}
        onClick={() => { setSelectedCommit(null); setSelectedPath(null); setPage({ offset: Math.max(0, page.offset - 20), head: history.data!.head }); }}>Previous commits</button>{' '}
      <button type="button" className="activity-secondary-button" disabled={history.data.nextOffset === null || history.isFetching}
        onClick={() => { setSelectedCommit(null); setSelectedPath(null); setPage({ offset: history.data!.nextOffset!, head: history.data!.head }); }}>Next commits</button>
    </>}
  </details>;
}
