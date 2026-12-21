import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiError, type AgentAssignment, type AgentAssignmentBudget, type AgentAssignmentConflict, type AgentAssignmentRole,
  type AgentSupervisorSynthesisView, type createApi, type Task, type Privacy, type WorkspaceReviewAcknowledgment } from '../api';
import { queryKeys } from '../query';
import { WorkspaceReviewCheck } from './workspace-review-check';

const roles: Array<{ id: AgentAssignmentRole; label: string }> = [
  { id: 'research', label: 'Research' }, { id: 'coding', label: 'Coding' }, { id: 'document', label: 'Document' },
  { id: 'security', label: 'Security' }, { id: 'automation', label: 'Automation' }, { id: 'testing', label: 'Testing' },
  { id: 'review', label: 'Review' }, { id: 'personal', label: 'Personal assistance' },
  { id: 'conversation', label: 'Conversation' }, { id: 'architect', label: 'Architecture' },
  { id: 'engineering', label: 'Engineering' }, { id: 'debug', label: 'Debugging' },
  { id: 'qa', label: 'Quality assurance' }, { id: 'devops', label: 'DevOps' }, { id: 'ui-ux', label: 'UI and UX' },
  { id: 'data', label: 'Data' }, { id: 'browser', label: 'Browser' }, { id: 'windows', label: 'Windows interaction' },
  { id: 'memory', label: 'Memory' }, { id: 'voice', label: 'Voice' }, { id: 'verification', label: 'Verification' }
];
const activeStates = new Set<Task['state']>(['queued', 'running', 'waiting', 'verifying', 'recovering']);
const initialBudget: AgentAssignmentBudget = { maxModelCalls: 4, maxToolCalls: 16, timeoutMs: 60_000 };
type AssignmentInput = { specialist: AgentAssignmentRole; objective: string; acceptance: string; budget: AgentAssignmentBudget };
type PendingSubmission = { key: string; input: AssignmentInput };

function errorText(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

function recoveryReason(reason: string | null): string {
  switch (reason) {
    case 'RUN_NOT_REVIEWABLE': return 'This supervisor run cannot be used for parent recovery.';
    case 'PARENT_NOT_QUEUED': return 'Queue the parent task before resuming it.';
    case 'PARENT_ALREADY_ACTIVE': return 'An active parent or supervisor run must finish first.';
    case 'CHILDREN_NOT_SETTLED': return 'Review or stop every active child before resuming the parent.';
    case 'CHILD_PLAN_STALE': return 'A child plan changed after this run. Refresh the supervisor run before resuming.';
    case 'CHILD_EFFECTS_UNREVIEWED': return 'Review pending or uncertain child tool effects before resuming.';
    case 'NO_FAILED_CHILD': return 'This run has no failed child to recover from.';
    case 'RECOVERY_PACKET_TOO_LARGE': return 'The child reports exceed the safe recovery context limit.';
    default: return 'Parent recovery is not currently available.';
  }
}

function synthesisReason(reason: string | null): string {
  switch (reason) {
    case 'RUN_NOT_COMPLETED': return 'Wait for the specialist run to settle successfully.';
    case 'PARENT_NOT_QUEUED': return 'The parent task must be queued before synthesis.';
    case 'PARENT_ALREADY_ACTIVE': return 'An active parent or supervisor run must finish first.';
    case 'CHILDREN_NOT_COMPLETED': return 'Every specialist task needs independent review before synthesis.';
    case 'CHILD_PLAN_STALE': return 'A child plan changed after the run. Start a fresh supervisor run.';
    case 'CHILD_EFFECTS_UNREVIEWED': return 'Review pending or uncertain specialist effects before synthesis.';
    case 'CHILD_REPORT_MISSING': return 'A completed specialist task has no typed report to synthesize.';
    case 'SYNTHESIS_PACKET_TOO_LARGE': return 'The specialist reports exceed the safe synthesis context limit.';
    default: return 'Synthesis is not currently available.';
  }
}

function updateChild(assignments: AgentAssignment[] | undefined, task: Task): AgentAssignment[] | undefined {
  return assignments?.map(assignment => assignment.childTaskId === task.id ? { ...assignment, childTask: task } : assignment);
}

export function AgentAssignmentsPanel({ client, projectId, task, privacy, model, providerId, workspaceRoot, canRun, canRunLocal }: {
  client: ReturnType<typeof createApi>; projectId: string; task: Task; privacy: Privacy;
  model?: string; providerId?: string; workspaceRoot?: string; canRun: boolean; canRunLocal: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<AgentAssignmentRole>('research');
  const [objective, setObjective] = useState('');
  const [acceptance, setAcceptance] = useState('');
  const [budget, setBudget] = useState<AgentAssignmentBudget>(initialBudget);
  const [pending, setPending] = useState<PendingSubmission>();
  const [supervisorKey, setSupervisorKey] = useState<string>();
  const [supervisorRetryKeys, setSupervisorRetryKeys] = useState<Record<string, string>>({});
  const [supervisorRecoveryKeys, setSupervisorRecoveryKeys] = useState<Record<string, string>>({});
  const [recoveryReviewedFingerprint, setRecoveryReviewedFingerprint] = useState('');
  const [supervisorSynthesisKeys, setSupervisorSynthesisKeys] = useState<Record<string, string>>({});
  const [synthesisReviewedFingerprint, setSynthesisReviewedFingerprint] = useState('');
  const [synthesisRunReviewedId, setSynthesisRunReviewedId] = useState('');
  const [verificationEvidence, setVerificationEvidence] = useState<Record<string, string>>({});
  const [conflictSelections, setConflictSelections] = useState<Record<string, string>>({});
  const [conflictNotes, setConflictNotes] = useState<Record<string, string>>({});
  const [verifyingChildId, setVerifyingChildId] = useState<string>();
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const id = useId();
  const queryClient = useQueryClient();
  const queryKey = ['agent-assignments', projectId, task.id] as const;
  const assignmentsQuery = useQuery({
    queryKey, enabled: open, staleTime: 0, refetchInterval: open ? 2_000 : false, refetchIntervalInBackground: false,
    queryFn: ({ signal }) => client.agentAssignments(projectId, task.id, signal)
  });
  const supervisorQuery = useQuery({
    queryKey: ['agent-supervisor-runs', projectId, task.id], enabled: open, staleTime: 0,
    refetchInterval: open ? 2_000 : false, refetchIntervalInBackground: false,
    queryFn: ({ signal }) => client.agentSupervisorRuns(projectId, task.id, signal)
  });
  const latestSupervisorRun = supervisorQuery.data?.runs[0];
  const recoveryCandidateRun = supervisorQuery.data?.runs.find(run => run.state === 'needs-review' &&
    run.children.some(child => child.taskState === 'failed' || child.taskState === 'blocked'));
  const recoveryPreviewQuery = useQuery({
    queryKey: ['agent-supervisor-recovery-preview', projectId, task.id, recoveryCandidateRun?.id],
    enabled: open && Boolean(recoveryCandidateRun), staleTime: 0,
    refetchInterval: open && recoveryCandidateRun ? 2_000 : false, refetchIntervalInBackground: false,
    queryFn: ({ signal }) => client.agentSupervisorRecoveryPreview(projectId, task.id, recoveryCandidateRun!.id, signal)
  });
  const synthesisSourceRun = supervisorQuery.data?.runs.find(run =>
    ['completed', 'needs-review'].includes(run.state) && run.children.length > 0 && run.children.every(child => child.taskState === 'completed'));
  const synthesisQuery = useQuery({
    queryKey: ['agent-supervisor-synthesis', projectId, task.id, synthesisSourceRun?.id],
    enabled: open && Boolean(synthesisSourceRun), staleTime: 0,
    refetchInterval: open && synthesisSourceRun ? 2_000 : false, refetchIntervalInBackground: false,
    queryFn: ({ signal }) => client.agentSupervisorSynthesis(projectId, task.id, synthesisSourceRun!.id, signal)
  });
  const create = useMutation({
    mutationFn: (submission: PendingSubmission) => client.createAgentAssignment(projectId, task.id, submission.input, submission.key),
    onSuccess: async result => {
      setPending(undefined);
      setObjective(''); setAcceptance(''); setRole('research'); setBudget(initialBudget);
      setNotice(result.created ? 'Specialist task created and queued.' : 'The existing specialist task was recovered.');
      setActionError('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
    },
    onError: error => setActionError(errorText(error, 'Could not create the specialist task. Retry the same assignment to avoid creating a duplicate.'))
  });
  const run = useMutation({
    mutationFn: (childTaskId: string) => client.runNextTask(projectId, privacy, model, providerId, workspaceRoot, undefined, childTaskId, undefined, 'native'),
    onSuccess: async child => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setActionError(''); setNotice(`Specialist task finished in state: ${child.state}.`);
    },
    onError: error => setActionError(errorText(error, 'Could not run the specialist task.'))
  });
  const startSupervisor = useMutation({
    mutationFn: (key: string) => client.startAgentSupervisorRun(projectId, task.id, key),
    onSuccess: async result => {
      setSupervisorKey(undefined);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setActionError('');
      setNotice(result.created ? 'Local-only specialist run started.' : 'The existing specialist run was recovered.');
    },
    onError: error => setActionError(errorText(error, 'Could not start the specialist run. Retry to recover the same request.'))
  });
  const cancelSupervisor = useMutation({
    mutationFn: (runId: string) => client.cancelAgentSupervisorRun(projectId, task.id, runId),
    onSuccess: async result => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setActionError('');
      setNotice(result.cancellationRequested ? 'Supervisor cancellation is recorded; active children are stopping.' : 'This supervisor run is no longer active.');
    },
    onError: error => setActionError(errorText(error, 'Could not cancel the specialist run.'))
  });
  const retrySupervisorChild = useMutation({
    mutationFn: ({ runId, assignmentId, key }: { runId: string; assignmentId: string; key: string }) =>
      client.retryAgentSupervisorChild(projectId, task.id, runId, assignmentId, key),
    onSuccess: async (result, variables) => {
      const identity = `${variables.runId}:${variables.assignmentId}`;
      setSupervisorRetryKeys(current => { const next = { ...current }; delete next[identity]; return next; });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setActionError('');
      setNotice(result.created
        ? 'A fresh supervisor run started for this child only. Earlier runs and reports remain available.'
        : 'The existing one-child supervisor retry was recovered. No sibling task was requeued.');
    },
    onError: async error => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setActionError(errorText(error, 'Could not retry this child safely. Review its effects and supervisor status before trying again.'));
    }
  });
  const recoverParent = useMutation({
    mutationFn: async ({ runId, fingerprint, key }: { runId: string; fingerprint: string; key: string }) => {
      const packet = await client.prepareAgentSupervisorParentRecovery(projectId, task.id, runId, fingerprint, key);
      const parent = await client.runNextTask(projectId, 'local-only', undefined, undefined, workspaceRoot, undefined,
        task.id, undefined, 'native', packet.packetId);
      return { packet, parent };
    },
    onSuccess: async ({ packet, parent }, variables) => {
      const identity = `${variables.runId}:${variables.fingerprint}`;
      setSupervisorRecoveryKeys(current => { const next = { ...current }; delete next[identity]; return next; });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-recovery-preview', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setActionError('');
      setNotice(`Parent recovery packet ${packet.created ? 'was saved' : 'was recovered'} and the parent ran locally in state ${parent.state}. Review the parent outcome separately; specialist claims remain unverified.`);
    },
    onError: async (error, variables) => {
      const identity = `${variables.runId}:${variables.fingerprint}`;
      setSupervisorRecoveryKeys(current => { const next = { ...current }; delete next[identity]; return next; });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-recovery-preview', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey })
      ]);
      setActionError(errorText(error, 'Could not resume the parent safely. Refresh the child reports and recovery status before trying again.'));
    }
  });
  const synthesize = useMutation({
    mutationFn: ({ runId, fingerprint, key }: { runId: string; fingerprint: string; key: string }) =>
      client.synthesizeAgentSupervisorReports(projectId, task.id, runId, fingerprint, key),
    onSuccess: async (record, variables) => {
      const identity = `${variables.runId}:${variables.fingerprint}`;
      setSupervisorSynthesisKeys(current => { const next = { ...current }; delete next[identity]; return next; });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-synthesis', projectId, task.id, record.sourceRunId] }),
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] })
      ]);
      setSynthesisReviewedFingerprint(''); setSynthesisRunReviewedId('');
      setActionError('');
      setNotice('Local structured synthesis is saved as an unverified draft with source report IDs and preserved conflicts.');
    },
    onError: async error => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-synthesis', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] })
      ]);
      setActionError(errorText(error, 'Could not synthesize these reports safely. Refresh the report set and try again.'));
    }
  });
  const runSynthesizedParent = useMutation({
    mutationFn: (packetId: string) => client.runNextTask(projectId, 'local-only', undefined, undefined, undefined,
      undefined, task.id, undefined, 'native', undefined, packetId),
    onSuccess: async parent => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-synthesis', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setSynthesisRunReviewedId(''); setActionError('');
      setNotice(`The exact parent task used the local synthesis draft and is now ${parent.state}. Independent parent review is still required.`);
    },
    onError: async error => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-synthesis', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setActionError(errorText(error, 'Could not run the parent with this synthesis. Refresh the task and packet state.'));
    }
  });
  const cancel = useMutation({
    mutationFn: (child: Task) => client.cancelTaskRun(projectId, child.id),
    onSuccess: async (result, child) => {
      if (result.task) queryClient.setQueryData(queryKey,
        (current: Awaited<ReturnType<typeof client.agentAssignments>> | undefined) => current && ({
          ...current, assignments: updateChild(current.assignments, result.task!) ?? current.assignments
        }));
      await queryClient.invalidateQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) });
      setActionError(''); setNotice(result.cancellationRequested ? 'Cancellation requested; waiting for the active operation to stop.' :
        result.task?.state === 'cancelled' ? 'Specialist task cancelled.' : `Specialist task is now ${result.task?.state ?? child.state}.`);
    },
    onError: error => setActionError(errorText(error, 'Could not cancel the specialist task.'))
  });
  const verify = useMutation({
    mutationFn: ({ assignment, child, evidence, decision, review }: { assignment: AgentAssignment; child: Task; evidence: string; decision?: 'accept' | 'reject'; review?: WorkspaceReviewAcknowledgment }) =>
      client.verifyTask(projectId, child.id, evidence, assignment.workspaceClaims, decision, undefined, undefined, review),
    onMutate: variables => setVerifyingChildId(variables.child.id),
    onSuccess: async child => {
      queryClient.setQueryData(queryKey,
        (current: Awaited<ReturnType<typeof client.agentAssignments>> | undefined) => current && ({
          ...current, assignments: updateChild(current.assignments, child) ?? current.assignments
        }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setVerificationEvidence(current => { const next = { ...current }; delete next[child.id]; return next; });
      setActionError('');
      setNotice(child.state === 'completed' ? 'Specialist task review completed. Structured claims remain specialist-reported.' : `Specialist task is now ${child.state}; review the evidence before retrying.`);
    },
    onError: error => setActionError(errorText(error, 'Could not verify the specialist task.')),
    onSettled: () => setVerifyingChildId(undefined)
  });
  const retry = useMutation({
    mutationFn: (assignmentId: string) => client.retryAgentAssignment(projectId, task.id, assignmentId),
    onSuccess: async ({ assignment }) => {
      queryClient.setQueryData(queryKey,
        (current: Awaited<ReturnType<typeof client.agentAssignments>> | undefined) => current && ({
          ...current, assignments: current.assignments.map(item => item.id === assignment.id ? assignment : item)
        }));
      await queryClient.invalidateQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) });
      setActionError(''); setNotice('Specialist task queued for a fresh bounded attempt. Earlier reports are retained.');
    },
    onError: async error => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setActionError(errorText(error, 'Could not retry the specialist task.'));
    }
  });
  const reviewConflict = useMutation({
    mutationFn: ({ conflict, decision, selectedResultId, note, key }: {
      conflict: AgentAssignmentConflict; decision: 'select' | 'keep-unresolved'; selectedResultId?: string; note: string; key: string
    }) => client.reviewAgentAssignmentConflict(projectId, task.id, conflict.key,
      decision === 'select' && selectedResultId
        ? { fingerprint: conflict.fingerprint, decision, selectedResultId, note }
        : { fingerprint: conflict.fingerprint, decision: 'keep-unresolved', note }, key),
    onSuccess: async ({ conflict }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: ['agent-supervisor-runs', projectId, task.id] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
      ]);
      setActionError('');
      setNotice(conflict.status === 'human-selected'
        ? 'A report was selected for the working draft. The claim remains unverified.'
        : 'The conflict remains unresolved.');
    },
    onError: error => setActionError(errorText(error, 'Could not save this conflict review. Refresh the reports and try again.'))
  });

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending || pending || !objective.trim() || !acceptance.trim()) return;
    const submission: PendingSubmission = {
      key: crypto.randomUUID(),
      input: { specialist: role, objective: objective.trim(), acceptance: acceptance.trim(), budget: { ...budget } }
    };
    setPending(submission);
    setActionError(''); setNotice('');
    create.mutate(submission);
  }

  function reviewAssignment(assignment: AgentAssignment, decision?: 'accept' | 'reject', review?: WorkspaceReviewAcknowledgment) {
    const child = assignment.childTask;
    const evidence = (verificationEvidence[child.id] ?? '').trim();
    if (evidence.length < 20 || verify.isPending) return;
    setActionError(''); setNotice('');
    const claims = decision === 'reject' ? [] : assignment.workspaceClaims;
    const effectiveDecision = assignment.workspaceBound ? undefined : decision;
    verify.mutate({ assignment: { ...assignment, workspaceClaims: claims }, child, evidence,
      ...(effectiveDecision ? { decision: effectiveDecision } : {}), ...(review ? { review } : {}) });
  }

  function submitConflictReview(conflict: AgentAssignmentConflict, decision: 'select' | 'keep-unresolved') {
    const note = (conflictNotes[conflict.key] ?? conflict.disposition?.note ?? '').trim();
    const selectedResultId = conflictSelections[conflict.key] ?? conflict.disposition?.selectedResultId ??
      conflict.observations[0]?.resultId;
    if (note.length < 20 || note.length > 1000 || reviewConflict.isPending ||
        (decision === 'select' && !conflict.observations.some(item => item.resultId === selectedResultId))) return;
    setActionError(''); setNotice('');
    reviewConflict.mutate({ conflict, decision, ...(decision === 'select' && selectedResultId ? { selectedResultId } : {}),
      note, key: crypto.randomUUID() });
  }

  const busy = create.isPending || run.isPending || retry.isPending || cancel.isPending || verify.isPending ||
    startSupervisor.isPending || cancelSupervisor.isPending || retrySupervisorChild.isPending || recoverParent.isPending ||
    synthesize.isPending || runSynthesizedParent.isPending || reviewConflict.isPending;
  const retryableFailure = create.isError && pending !== undefined;
  const canCreate = assignmentsQuery.data?.canCreate ?? false;
  const recoveryFingerprint = recoveryPreviewQuery.data?.eligible ? recoveryPreviewQuery.data.fingerprint ?? undefined : undefined;
  const recoveryReviewKey = recoveryCandidateRun && recoveryFingerprint
    ? `${recoveryCandidateRun.id}:${recoveryFingerprint}` : '';
  const recoveryReviewed = Boolean(recoveryReviewKey) && recoveryReviewedFingerprint === recoveryReviewKey;
  const synthesisView: AgentSupervisorSynthesisView | undefined = synthesisQuery.data;
  const synthesisPreview = synthesisView?.preview;
  const synthesisFingerprint = synthesisPreview?.eligible ? synthesisPreview.fingerprint ?? undefined : undefined;
  const synthesisReviewKey = synthesisSourceRun && synthesisFingerprint ? `${synthesisSourceRun.id}:${synthesisFingerprint}` : '';
  const synthesisReviewed = Boolean(synthesisReviewKey) && synthesisReviewedFingerprint === synthesisReviewKey;
  const synthesisRecord = synthesisView?.record;
  const synthesisRecordCurrent = synthesisRecord?.fingerprint === synthesisFingerprint;
  const synthesisRunReviewKey = synthesisRecord?.packetId && synthesisFingerprint
    ? `${synthesisRecord.packetId}:${synthesisFingerprint}` : '';
  const synthesisRunReviewed = Boolean(synthesisRunReviewKey) && synthesisRunReviewedId === synthesisRunReviewKey;
  const activeSupervisorRun = latestSupervisorRun && ['queued', 'running', 'cancelling'].includes(latestSupervisorRun.state)
    ? latestSupervisorRun : undefined;
  const reservedAssignments = new Set(activeSupervisorRun?.children.map(child => child.assignmentId) ?? []);
  const queuedCount = assignmentsQuery.data?.assignments.filter(assignment => assignment.childTask.state === 'queued').length ?? 0;
  const runCounts = latestSupervisorRun?.children.reduce((counts, child) => {
    counts[child.taskState] = (counts[child.taskState] ?? 0) + 1;
    return counts;
  }, {} as Partial<Record<Task['state'], number>>);
  return <section className="agent-assignments" aria-label={`Specialist assignments for ${task.objective}`}>
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Specialist assignments</summary>
      {open && assignmentsQuery.isPending && <p role="status">Loading specialist assignments…</p>}
      {open && assignmentsQuery.isError && <p role="alert">
        Could not load specialist assignments. <button className="text-button" type="button" onClick={() => void assignmentsQuery.refetch()}>Retry</button>
      </p>}
      {open && assignmentsQuery.data && <>
        <p className="help-text">Create a bounded child task for one ECHA specialist. It keeps the parent project’s normal permissions and approvals. Specialist assignments do not grant new access or automatically delegate further.</p>
        {supervisorQuery.isError && <p role="alert">Could not load supervisor run status. <button className="text-button" type="button" onClick={() => void supervisorQuery.refetch()}>Retry</button></p>}
        {latestSupervisorRun && <section className="agent-supervisor-run" aria-label="Specialist supervisor run">
          <h4>Local specialist run · {latestSupervisorRun.state}</h4>
          <p className="help-text">Runs at most {latestSupervisorRun.concurrencyLimit} children at once, local-only, with no inherited workspace, plugin, MCP, or parent conversation context. Every result still requires independent review. Deadline: <time dateTime={latestSupervisorRun.deadlineAt}>{new Date(latestSupervisorRun.deadlineAt).toLocaleString()}</time>.</p>
          <p role="status" aria-live="polite">
            {latestSupervisorRun.children.length} selected · {runCounts?.queued ?? 0} queued · {runCounts?.running ?? 0} running ·
            {' '}{runCounts?.verifying ?? 0} awaiting review · {runCounts?.blocked ?? 0} blocked · {runCounts?.cancelled ?? 0} cancelled
          </p>
          {latestSupervisorRun.state === 'needs-review' && <p className="help-text" role="status">This run stopped for review. Failed or interrupted children and unresolved conflicts need attention. A human-selected report remains unverified.</p>}
          {latestSupervisorRun.state === 'completed' && <p className="help-text" role="status">Every child task passed independent task review. Structured claims remain specialist-reported; human-selected reports are working choices, not verified facts.</p>}
          {activeSupervisorRun && <button className="text-button danger" type="button" disabled={busy}
            onClick={() => cancelSupervisor.mutate(activeSupervisorRun.id)}>Cancel specialist run</button>}
        </section>}
        {queuedCount > 0 && <div className="knowledge-actions">
          <button className="primary-button" type="button" disabled={busy || !canRunLocal || Boolean(activeSupervisorRun)} onClick={() => {
            setActionError(''); setNotice('');
            const key = supervisorKey ?? crypto.randomUUID();
            setSupervisorKey(key);
            startSupervisor.mutate(key);
          }}>Run queued specialists locally</button>
          <p className="help-text">Uses an available local model that advertises tool calling and a server limit of two concurrent tasks. Child tools, workspace access, plugin skills, MCP connections and parent context are not inherited.</p>
          {!canRunLocal && <p className="help-text" role="status">A local tool capable model is not currently available. Choose an installed local model with tool support or declare its capabilities in the local provider settings.</p>}
        </div>}
        {assignmentsQuery.data.conflicts.length > 0 && <section className="agent-assignment-conflicts" aria-label="Potential specialist claim conflicts">
          <h4>Specialists reported conflicting values</h4>
          <p>These exact claim values disagree. ECHA has not selected a correct value; review the unverified support before using them.</p>
          <ul>{assignmentsQuery.data.conflicts.map(conflict => <li key={conflict.key}>
            <strong>{conflict.key}</strong>
            <ul>{conflict.observations.map(observation => {
              const label = roles.find(item => item.id === observation.specialist)?.label ?? observation.specialist;
              return <li key={observation.resultId}>
                <strong>{label}:</strong> {observation.value} <span className="help-text">({observation.claimState}; reported value)</span>
                <details><summary>Specialist-reported support (unverified)</summary><p>{observation.support}</p></details>
              </li>;
            })}</ul>
            {conflict.disposition?.decision === 'select' && <p className="help-text" role="status">
              Human-selected working report: {conflict.observations.find(item => item.resultId === conflict.disposition?.selectedResultId)?.value ?? 'selection unavailable'}. This does not verify that claim.
            </p>}
            {conflict.disposition?.decision === 'keep-unresolved' && <p className="help-text" role="status">A reviewer kept this conflict unresolved: {conflict.disposition.note}</p>}
            <fieldset className="agent-conflict-review" disabled={busy}>
              <legend>Review this exact report snapshot</legend>
              <p className="help-text">Choose a report only as a working value. It stays marked as specialist-reported until separate evidence verifies it.</p>
              {conflict.observations.map((observation, index) => {
                const radioId = `${id}-conflict-${conflict.key}-${index}`;
                const selectedResultId = conflictSelections[conflict.key] ?? conflict.disposition?.selectedResultId ?? conflict.observations[0]?.resultId;
                const roleLabel = roles.find(item => item.id === observation.specialist)?.label ?? observation.specialist;
                return <label className="agent-conflict-choice" htmlFor={radioId} key={`${observation.resultId}:${observation.value}`}>
                  <input id={radioId} type="radio" name={`${id}-conflict-${conflict.key}`} value={observation.resultId}
                    checked={selectedResultId === observation.resultId}
                    onChange={() => setConflictSelections(current => ({ ...current, [conflict.key]: observation.resultId }))} />
                  <span>{roleLabel}: {observation.value}</span>
                </label>;
              })}
              <label htmlFor={`${id}-conflict-note-${conflict.key}`}>Review note (20–1000 characters)
                <textarea id={`${id}-conflict-note-${conflict.key}`} minLength={20} maxLength={1000} rows={3}
                  value={conflictNotes[conflict.key] ?? conflict.disposition?.note ?? ''}
                  onChange={event => setConflictNotes(current => ({ ...current, [conflict.key]: event.target.value }))}
                  placeholder="Explain why this report is being selected or why the conflict should stay open." />
              </label>
              <div className="knowledge-actions">
                <button className="primary-button" type="button" disabled={busy || (conflictNotes[conflict.key] ?? conflict.disposition?.note ?? '').trim().length < 20}
                  onClick={() => submitConflictReview(conflict, 'select')}>
                  {conflict.status === 'human-selected' ? 'Update working selection' : 'Select working report'}
                </button>
                <button className="text-button" type="button" disabled={busy || conflict.status === 'unresolved' && conflict.disposition?.decision === 'keep-unresolved' ||
                  (conflictNotes[conflict.key] ?? conflict.disposition?.note ?? '').trim().length < 20}
                  onClick={() => submitConflictReview(conflict, 'keep-unresolved')}>Keep unresolved</button>
              </div>
            </fieldset>
          </li>)}</ul>
        </section>}
        {assignmentsQuery.data.assignments.length > 0 ? <ol className="agent-assignment-list">
          {assignmentsQuery.data.assignments.map(assignment => {
            const child = assignment.childTask;
            const roleLabel = roles.find(item => item.id === assignment.specialist)?.label ?? assignment.specialist;
            const retrySourceRun = ['failed', 'blocked'].includes(child.state) &&
              !(child.state === 'blocked' && child.evidence?.startsWith('Independent verification failed:'))
              ? supervisorQuery.data?.runs.find(candidate => candidate.state === 'needs-review' &&
                candidate.children.some(item => item.assignmentId === assignment.id && item.childTaskId === child.id && item.taskState === child.state))
              : undefined;
            return <li className="agent-assignment" key={assignment.id}>
              <div className="agent-assignment-heading"><strong>{roleLabel}</strong><span className={`task-state ${child.state}`}>{child.state}</span></div>
              <p>{assignment.objective}</p>
              <p className="help-text">Acceptance: {assignment.acceptance}</p>
              <p className="help-text">Limits: {assignment.budget.maxModelCalls} model calls, {assignment.budget.maxToolCalls} tool calls, {assignment.budget.timeoutMs / 1000} seconds.</p>
              {child.evidence && <details className="agent-assignment-result"><summary>ECHA task state and evidence</summary><pre>{child.evidence}</pre></details>}
              {assignment.results.map(result => <section className="agent-assignment-result" key={result.id}>
                <h4>Specialist claim report · attempt {result.attempt}</h4>
                <p className="help-text">Claim status: specialist-reported and unverified. A task-level review does not independently prove each structured claim.</p>
                <details><summary>Specialist completion evidence (unverified)</summary><pre>{result.evidence}</pre></details>
                {result.claims.length > 0 ? <ul>{result.claims.map(claim => <li key={claim.key}>
                  <strong>{claim.key}:</strong> {claim.value}
                  <details><summary>Specialist-reported support (unverified)</summary><p>{claim.support}</p></details>
                </li>)}</ul> : <p className="help-text">No structured claims were reported.</p>}
              </section>)}
              <div className="knowledge-actions">
                {child.state === 'queued' && <button className="primary-button" type="button" disabled={busy || !canRun || reservedAssignments.has(assignment.id)}
                  onClick={() => { setActionError(''); setNotice(''); run.mutate(child.id); }}>Run specialist task</button>}
                {child.state === 'blocked' && child.evidence?.startsWith('Independent verification failed:') && assignment.results.length > 0 && assignment.attemptsRemaining > 0 && <button className="primary-button" type="button" disabled={busy || !canRun}
                  onClick={() => { setActionError(''); setNotice(''); retry.mutate(assignment.id); }}>Retry specialist task</button>}
                {child.state === 'blocked' && child.evidence?.startsWith('Independent verification failed:') && assignment.results.length > 0 && assignment.attemptsRemaining === 0 && <p className="help-text" role="status">This specialist assignment has reached its retry limit.</p>}
                {child.state === 'failed' && !retrySourceRun && <p className="help-text" role="status">This assignment failed before independent verification. A settled supervisor run may offer a safe one-child retry; otherwise review the failure and create a fresh assignment.</p>}
                {retrySourceRun && <div className="agent-supervisor-child-retry">
                  <p className="help-text">ECHA checks the task lease, plan, attempt limit, and pending or uncertain effects before retrying. The new run contains only this child.</p>
                  {retrySupervisorChild.isPending && retrySupervisorChild.variables?.assignmentId === assignment.id &&
                    <p role="status" aria-live="polite">Starting a fresh supervisor run for this child…</p>}
                  <button className="primary-button" type="button" disabled={busy || !canRunLocal}
                    aria-label={`Retry ${roleLabel} specialist child in a fresh supervisor run`}
                    onClick={() => {
                      setActionError(''); setNotice('');
                      const identity = `${retrySourceRun.id}:${assignment.id}`;
                      const key = supervisorRetryKeys[identity] ?? crypto.randomUUID();
                      setSupervisorRetryKeys(current => ({ ...current, [identity]: key }));
                      retrySupervisorChild.mutate({ runId: retrySourceRun.id, assignmentId: assignment.id, key });
                    }}>Retry child in a new supervisor run</button>
                </div>}
                {activeStates.has(child.state) && child.state !== 'queued' && <button className="text-button danger" type="button" disabled={busy}
                  onClick={() => { setActionError(''); setNotice(''); cancel.mutate(child); }}>Cancel specialist task</button>}
              </div>
              {(child.state === 'verifying' || (child.state === 'blocked' && child.evidence?.startsWith('Independent verification failed:'))) && <section className="agent-assignment-verification" aria-label={`Independent verification for ${roleLabel} specialist task`}>
                <label htmlFor={`${id}-verify-${child.id}`}>{assignment.workspaceBound ? 'Independent verification evidence' : 'Human review statement'}</label>
                <textarea id={`${id}-verify-${child.id}`} rows={3} maxLength={10_000} minLength={20} required
                  value={verificationEvidence[child.id] ?? ''}
                  onChange={event => setVerificationEvidence(current => ({ ...current, [child.id]: event.target.value }))}
                  placeholder="Describe the check and result you independently confirmed." />
                <p className="help-text">A specialist report alone does not complete this task. Describe your check (at least 20 characters); the choice applies to the task outcome, while structured claims remain specialist-reported.</p>
                {assignment.workspaceBound && !assignment.workspaceClaims.length && <p className="help-text">No workspace read evidence is available to verify. Reject this attempt and retry it with a fresh source read.</p>}
                <div className="knowledge-actions">
                  {assignment.workspaceBound && assignment.workspaceClaims.length > 0 && <WorkspaceReviewCheck key={`${projectId}:${child.id}`} client={client} projectId={projectId} taskId={child.id}>
                    {review => <button className="primary-button" type="button" disabled={busy || !review || (verificationEvidence[child.id] ?? '').trim().length < 20}
                      onClick={() => review && reviewAssignment(assignment, undefined, review)}>
                      {verifyingChildId === child.id ? 'Checking workspace…' : 'Verify workspace evidence'}
                    </button>}
                  </WorkspaceReviewCheck>}
                  {!assignment.workspaceBound && <button className="primary-button" type="button" disabled={busy || (verificationEvidence[child.id] ?? '').trim().length < 20}
                    onClick={() => reviewAssignment(assignment, 'accept')}>
                    {verifyingChildId === child.id ? 'Reviewing…' : 'Accept task outcome'}
                  </button>}
                  <button className="text-button danger" type="button" disabled={busy || (verificationEvidence[child.id] ?? '').trim().length < 20}
                    onClick={() => reviewAssignment(assignment, 'reject')}>Reject and retry later</button>
                </div>
              </section>}
              {child.state === 'queued' && !canRun && <p className="help-text">No permitted model is selected for this run mode.</p>}
            </li>;
          })}
        </ol> : <p className="help-text">No specialist tasks have been assigned.</p>}
        {recoveryCandidateRun && <section className="agent-supervisor-parent-recovery" aria-label="Parent recovery after specialist failure">
          <h4>Resume the parent after specialist failure</h4>
          <p className="help-text">Source supervisor run: <time dateTime={recoveryCandidateRun.createdAt}>{new Date(recoveryCandidateRun.createdAt).toLocaleString()}</time>. The one-time packet includes the latest child reports and conflict status shown above, including any reports from a later safe child retry. ECHA sends it only to this exact parent task through a local model. Specialist evidence and selected reports stay unverified; the parent still needs independent review.</p>
          {recoveryPreviewQuery.isPending && <p role="status">Checking whether the parent can resume safely…</p>}
          {recoveryPreviewQuery.isError && <p role="alert">Could not check parent recovery. <button className="text-button" type="button" onClick={() => void recoveryPreviewQuery.refetch()}>Retry</button></p>}
          {recoveryPreviewQuery.data && !recoveryPreviewQuery.data.eligible && <p className="help-text" role="status">{recoveryReason(recoveryPreviewQuery.data.reason)}</p>}
          {recoveryPreviewQuery.data?.eligible && recoveryFingerprint && <>
            <label className="agent-recovery-review" htmlFor={`${id}-recovery-review`}>
              <input id={`${id}-recovery-review`} type="checkbox" checked={recoveryReviewed}
                onChange={event => setRecoveryReviewedFingerprint(event.target.checked ? recoveryReviewKey : '')} />
              I reviewed the child evidence and want to send this packet to the parent locally.
            </label>
            <div className="knowledge-actions">
              <button className="primary-button" type="button" disabled={busy || !recoveryReviewed || task.state !== 'queued' || privacy !== 'local-only' || !canRunLocal || Boolean(activeSupervisorRun)}
                onClick={() => {
                  setActionError(''); setNotice('');
                  const identity = `${recoveryCandidateRun.id}:${recoveryFingerprint}`;
                  const key = supervisorRecoveryKeys[identity] ?? crypto.randomUUID();
                  setSupervisorRecoveryKeys(current => ({ ...current, [identity]: key }));
                  recoverParent.mutate({ runId: recoveryCandidateRun.id, fingerprint: recoveryFingerprint, key });
                }}>Run parent locally with reviewed reports</button>
              {privacy !== 'local-only' && <p className="help-text" role="status">Switch the conversation to Local-only before sending child reports to the parent run.</p>}
              {!canRunLocal && <p className="help-text" role="status">An available local model is required for parent recovery.</p>}
            </div>
          </>}
          {recoverParent.isPending && <p role="status" aria-live="polite">Saving the reviewed recovery packet and starting the parent locally…</p>}
        </section>}
        {synthesisSourceRun && <section className="agent-supervisor-synthesis" aria-label="Synthesize successful specialist reports">
          <h4>Synthesize specialist reports locally</h4>
          <p className="help-text">Source supervisor run: <time dateTime={synthesisSourceRun.createdAt}>{new Date(synthesisSourceRun.createdAt).toLocaleString()}</time>. ECHA sends only the bounded reports, conflicts, and parent objective to a local structured-output model. The synthesis has no tools, cannot change task state, and remains an unverified draft with source report IDs.</p>
          {synthesisQuery.isPending && <p role="status">Checking whether these reports can be synthesized safely…</p>}
          {synthesisQuery.isError && <p role="alert">Could not load synthesis status. <button className="text-button" type="button" onClick={() => void synthesisQuery.refetch()}>Retry</button></p>}
          {synthesisPreview && !synthesisPreview.eligible && <p className="help-text" role="status">{synthesisReason(synthesisPreview.reason)}</p>}
          {synthesisPreview?.eligible && synthesisFingerprint && <>
            {(!synthesisRecord || synthesisRecord.state === 'stale' || synthesisRecord.state === 'prepared' || !synthesisRecordCurrent) && <>
              <label className="agent-recovery-review" htmlFor={`${id}-synthesis-review`}>
                <input id={`${id}-synthesis-review`} type="checkbox" checked={synthesisReviewed}
                  onChange={event => setSynthesisReviewedFingerprint(event.target.checked ? synthesisReviewKey : '')} />
                I reviewed these specialist reports and want a local model to synthesize them.
              </label>
              <div className="knowledge-actions">
                <button className="primary-button" type="button" disabled={busy || !synthesisReviewed || !canRunLocal || task.state !== 'queued' || synthesisRecord?.state === 'generating'}
                  onClick={() => {
                    setActionError(''); setNotice('');
                    const identity = `${synthesisSourceRun.id}:${synthesisFingerprint}`;
                    const key = supervisorSynthesisKeys[identity] ?? crypto.randomUUID();
                    setSupervisorSynthesisKeys(current => ({ ...current, [identity]: key }));
                    synthesize.mutate({ runId: synthesisSourceRun.id, fingerprint: synthesisFingerprint, key });
                  }}>{synthesize.isPending ? 'Synthesizing locally…' : 'Create local synthesis draft'}</button>
                {!canRunLocal && <p className="help-text" role="status">A local model is required to synthesize specialist reports.</p>}
              </div>
            </>}
            {synthesisRecord?.state === 'generating' && <p role="status">A local model is preparing this synthesis…</p>}
            {synthesisRecord?.draft && synthesisRecordCurrent && <div className="agent-synthesis-draft" aria-label="Unverified specialist synthesis draft">
              <h5>Unverified synthesis draft {synthesisRecord.model ? `· ${synthesisRecord.model}` : ''}</h5>
              <p>{synthesisRecord.draft.summary}</p>
              {synthesisRecord.draft.findings.length > 0 && <ul>{synthesisRecord.draft.findings.map((finding, index) =>
                <li key={`${finding.reportIds.join(':')}:${index}`}>
                  {finding.statement} <span className="help-text">Sources: {finding.reportIds.join(', ')} · unverified</span>
                </li>)}</ul>}
              {synthesisRecord.draft.unresolvedConflictKeys.length > 0 && <p className="help-text" role="status">
                Preserved unresolved conflicts: {synthesisRecord.draft.unresolvedConflictKeys.join(', ')}. This draft does not choose which report is correct.
              </p>}
              {synthesisRecord.draft.missingEvidence.length > 0 && <>
                <strong>Missing evidence</strong>
                <ul>{synthesisRecord.draft.missingEvidence.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul>
              </>}
              {synthesisRecord.state === 'ready' && <>
                <label className="agent-recovery-review" htmlFor={`${id}-synthesis-run-review`}>
                  <input id={`${id}-synthesis-run-review`} type="checkbox" checked={synthesisRunReviewed}
                    onChange={event => setSynthesisRunReviewedId(event.target.checked ? synthesisRunReviewKey : '')} />
                  I reviewed this draft and want to send it with its source reports to this parent task locally.
                </label>
                <button className="primary-button" type="button" disabled={busy || !synthesisRunReviewed || !canRunLocal || task.state !== 'queued'}
                  onClick={() => {
                    setActionError(''); setNotice(''); runSynthesizedParent.mutate(synthesisRecord.packetId);
                  }}>Run parent locally with this synthesis</button>
              </>}
              {synthesisRecord.state === 'consumed' && <p role="status">This one-use synthesis was sent to the parent. Review the parent task outcome independently.</p>}
            </div>}
          </>}
        </section>}
        {notice && <p role="status">{notice}</p>}
        {actionError && <p role="alert">{actionError}</p>}
        {canCreate && <form className="agent-assignment-form" aria-label="Create specialist assignment" onSubmit={submit}>
          <fieldset disabled={busy || retryableFailure}>
            <legend>Assign bounded specialist work</legend>
            <label htmlFor={`${id}-role`}>Specialist role</label>
            <select id={`${id}-role`} value={role} onChange={event => setRole(event.target.value as AgentAssignmentRole)}>
              {roles.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          <p className="help-text">The role changes task guidance and tool limits. Choosing Browser, Windows, Memory, or Voice does not enable an unavailable integration; no role grants terminal, background, or deployment access.</p>
            <label htmlFor={`${id}-objective`}>Objective</label>
            <textarea id={`${id}-objective`} rows={3} maxLength={1000} required value={objective}
              onChange={event => setObjective(event.target.value)} placeholder="Describe the separate work this specialist should do." />
            <label htmlFor={`${id}-acceptance`}>Acceptance criteria</label>
            <textarea id={`${id}-acceptance`} rows={2} maxLength={1000} required value={acceptance}
              onChange={event => setAcceptance(event.target.value)} placeholder="State what evidence will show this work is done." />
            <fieldset className="agent-assignment-budget">
              <legend>Execution limits</legend>
              <div className="agent-assignment-budget-grid">
                <label htmlFor={`${id}-models`}>Maximum model calls
                  <input id={`${id}-models`} type="number" min={1} max={12} step={1} required value={budget.maxModelCalls}
                    onChange={event => setBudget(current => ({ ...current, maxModelCalls: Number(event.target.value) }))} />
                </label>
                <label htmlFor={`${id}-tools`}>Maximum tool calls
                  <input id={`${id}-tools`} type="number" min={1} max={64} step={1} required value={budget.maxToolCalls}
                    onChange={event => setBudget(current => ({ ...current, maxToolCalls: Number(event.target.value) }))} />
                </label>
                <label htmlFor={`${id}-timeout`}>Time limit in seconds
                  <input id={`${id}-timeout`} type="number" min={1} max={300} step={1} required value={budget.timeoutMs / 1000}
                    onChange={event => setBudget(current => ({ ...current, timeoutMs: Number(event.target.value) * 1000 }))} />
                </label>
              </div>
              <p className="help-text">Defaults are 4 model calls, 16 tool calls and 60 seconds. Each limit is enforced by the task runner.</p>
            </fieldset>
            <button className="primary-button" type="submit" disabled={busy || !objective.trim() || !acceptance.trim()}>
              {create.isPending ? 'Assigning…' : 'Create specialist task'}
            </button>
          </fieldset>
          {retryableFailure && <div className="knowledge-actions">
            <button className="primary-button" type="button" disabled={busy} onClick={() => { setActionError(''); create.mutate(pending!); }}>Retry the same assignment</button>
            <button className="text-button" type="button" disabled={busy} onClick={() => { setPending(undefined); create.reset(); setActionError(''); }}>Edit before retrying</button>
            <p className="help-text">Retry reuses the same request key so an assignment created before a lost response is not duplicated.</p>
          </div>}
        </form>}
        {!canCreate && assignmentsQuery.data.remaining === 0 && <p className="help-text">This parent task has reached the limit of 8 specialist assignments.</p>}
        {!canCreate && assignmentsQuery.data.remaining > 0 && <p className="help-text">This task cannot create assignments because it is complete, cancelled, or is already a child assignment.</p>}
      </>}
    </details>
  </section>;
}
