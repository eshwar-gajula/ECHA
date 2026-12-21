import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, type createApi, type PlanAcceptanceCheck, type PlanEvidenceTool, type PlanStepBudget, type Task, type TaskPlan, type TaskPlanStep, type TaskSpecialistRole } from '../api';
import { Button } from './button';
import { Input } from './input';
import { canAddPlanDependency, invalidatePlanReuse } from './task-plan-dependencies';
import { planEvidenceHashResult } from './task-plan-file-evidence';

const MAX_STEPS = 32;
const MAX_STEP_TEXT = 1000;
const evidenceTools: Array<{ id: PlanEvidenceTool; label: string }> = [
  { id: 'mcp.read', label: 'Successful MCP read' },
  { id: 'skill.loadResources', label: 'Successful skill resource load' },
  { id: 'browser.readPage', label: 'Successful browser page read' },
  { id: 'browser.readAccessibilityTree', label: 'Successful browser accessibility read' },
  { id: 'browser.analyzeScreenshotLocally', label: 'Successful local screenshot analysis' }
];

/** Check the same path shape as the API before submitting a file evidence requirement. */
export function hasValidPlanCheck(check: PlanAcceptanceCheck | undefined): boolean {
  if (!check || check.kind === 'tool-succeeded') return true;
  return check.path.length > 0 && check.path.length <= 1000 && !/[\\:\x00-\x1f\x7f]/u.test(check.path) &&
    check.path.split('/').every(part => !!part && part !== '.' && part !== '..') && /^[a-f\d]{64}$/iu.test(check.sha256);
}

function checkSelection(check: PlanAcceptanceCheck | undefined): string {
  return check?.kind === 'tool-succeeded' ? check.toolId : check?.kind ?? '';
}
const specialistOptions: Array<{ id: TaskSpecialistRole; label: string }> = [
  { id: 'general', label: 'General' }, { id: 'supervisor', label: 'Supervisor' }, { id: 'research', label: 'Research' },
  { id: 'coding', label: 'Coding' }, { id: 'document', label: 'Document' }, { id: 'security', label: 'Security' },
  { id: 'automation', label: 'Automation' }, { id: 'testing', label: 'Testing' }, { id: 'review', label: 'Review' },
  { id: 'personal', label: 'Personal assistance' }, { id: 'conversation', label: 'Conversation' },
  { id: 'architect', label: 'Architecture' }, { id: 'engineering', label: 'Engineering' }, { id: 'debug', label: 'Debugging' },
  { id: 'qa', label: 'Quality assurance' }, { id: 'devops', label: 'DevOps' }, { id: 'ui-ux', label: 'UI and UX' },
  { id: 'data', label: 'Data' }, { id: 'browser', label: 'Browser' }, { id: 'windows', label: 'Windows interaction' },
  { id: 'memory', label: 'Memory' }, { id: 'voice', label: 'Voice' }, { id: 'verification', label: 'Verification' }
];
const budgetBounds = {
  maxModelCalls: { min: 1, max: 12 },
  maxToolCalls: { min: 1, max: 64 },
  timeoutMs: { min: 1000, max: 300_000 }
} as const;
type Draft = { revision: number; steps: TaskPlanStep[]; reuseCompletedStepIds: string[] };

function newStep(): TaskPlanStep {
  return { id: `step-${crypto.randomUUID()}`, objective: '', acceptance: '', dependsOn: [], specialist: 'general' };
}

function hasDependencyCycle(steps: TaskPlanStep[]): boolean {
  const dependencies = new Map(steps.map(step => [step.id, step.dependsOn]));
  const complete = new Set<string>();
  const active = new Set<string>();
  function visit(id: string): boolean {
    if (active.has(id)) return true;
    if (complete.has(id)) return false;
    active.add(id);
    if ((dependencies.get(id) ?? []).some(visit)) return true;
    active.delete(id);
    complete.add(id);
    return false;
  }
  return steps.some(step => visit(step.id));
}

function planDraft(plan: TaskPlan | null): Draft {
  return {
    revision: plan?.revision ?? 0,
    steps: plan ? plan.steps.map(step => ({ ...step, dependsOn: [...step.dependsOn],
      specialist: step.specialist ?? 'general',
      ...(step.budget ? { budget: { ...step.budget } } : {}) })) : [newStep()],
    reuseCompletedStepIds: []
  };
}

function hasValidBudget(budget: PlanStepBudget | undefined): boolean {
  if (!budget) return true;
  return Object.entries(budgetBounds).every(([key, bounds]) => {
    const value = budget[key as keyof PlanStepBudget];
    return value === undefined || (Number.isInteger(value) && value >= bounds.min && value <= bounds.max);
  });
}

function formatStepBudget(budget: PlanStepBudget): string {
  const limits: string[] = [];
  if (budget.maxModelCalls !== undefined) limits.push(`${budget.maxModelCalls} model calls`);
  if (budget.maxToolCalls !== undefined) limits.push(`${budget.maxToolCalls} tool calls`);
  if (budget.timeoutMs !== undefined) limits.push(`${budget.timeoutMs / 1000} seconds`);
  return limits.join(', ');
}

export function TaskPlanPanel({ client, projectId, task }: {
  client: ReturnType<typeof createApi>; projectId: string; task: Task;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  const [validation, setValidation] = useState('');
  const [notice, setNotice] = useState('');
  const [focusStep, setFocusStep] = useState<string | null>(null);
  const [restoreEditorFocus, setRestoreEditorFocus] = useState(false);
  const editorButton = useRef<HTMLButtonElement>(null);
  const hashRequests = useRef(new Map<string, AbortController>());
  const [hashFeedback, setHashFeedback] = useState<Record<string, { busy: boolean; message: string; error?: boolean }>>({});
  useEffect(() => () => { for (const request of hashRequests.current.values()) request.abort(); hashRequests.current.clear(); }, [projectId, task.id]);
  const idPrefix = useId();
  const queryClient = useQueryClient();
  const queryKey = ['task-plan', projectId, task.id];
  const query = useQuery({
    queryKey, enabled: open, staleTime: 0,
    refetchInterval: open && ['running', 'recovering'].includes(task.state) ? 2000 : false,
    queryFn: ({ signal }) => client.taskPlan(projectId, task.id, signal)
  });
  const save = useMutation({
    mutationFn: (input: Draft) => client.saveTaskPlan(projectId, task.id, input.revision, input.steps, input.reuseCompletedStepIds),
    onSuccess: result => {
      queryClient.setQueryData(queryKey, result);
      setDraft(null);
      setNotice('Task plan saved.');
      setRestoreEditorFocus(true);
    }
  });
  const editable = task.state === 'queued' || task.state === 'blocked' || task.state === 'failed';
  const conflict = save.error instanceof ApiError && save.error.status === 409;
  const steps = draft?.steps ?? [];
  const originalSteps = new Map(query.data?.plan?.steps.map(step => [step.id, step]) ?? []);
  const reusable = new Set(steps.filter(step => {
    const original = originalSteps.get(step.id);
    return query.data?.readiness?.[step.id] === 'completed' && original &&
      original.objective === step.objective && original.acceptance === step.acceptance &&
      Boolean(original.milestone) === Boolean(step.milestone) &&
      Boolean(original.parallelReadOnly) === Boolean(step.parallelReadOnly) &&
      JSON.stringify(original.dependsOn) === JSON.stringify(step.dependsOn) &&
      (original.specialist ?? 'general') === (step.specialist ?? 'general') &&
      JSON.stringify(original.acceptanceCheck ?? null) === JSON.stringify(step.acceptanceCheck ?? null) &&
      JSON.stringify(original.budget ?? null) === JSON.stringify(step.budget ?? null);
  }).map(step => step.id));
  useEffect(() => {
    if (!open || draft || !restoreEditorFocus) return;
    editorButton.current?.focus();
    setRestoreEditorFocus(false);
  }, [open, draft, restoreEditorFocus]);

  function beginEdit(plan: TaskPlan | null) {
    for (const request of hashRequests.current.values()) request.abort();
    hashRequests.current.clear(); setHashFeedback({});
    const next = planDraft(plan);
    save.reset();
    setNotice('');
    setValidation('');
    setFocusStep(next.steps[0]?.id ?? null);
    setDraft(next);
  }

  function updateStep(id: string, update: (step: TaskPlanStep) => TaskPlanStep) {
    setValidation('');
    setDraft(current => current && { ...current, steps: current.steps.map(step => step.id === id ? update(step) : step),
      reuseCompletedStepIds: invalidatePlanReuse(current.steps, current.reuseCompletedStepIds, id) });
  }

  function clearHashRequest(id: string) {
    hashRequests.current.get(id)?.abort(); hashRequests.current.delete(id);
    setHashFeedback(current => { const next = { ...current }; delete next[id]; return next; });
  }

  async function readEvidenceHash(id: string, path: string) {
    const selected = path.trim();
    if (!selected || hashRequests.current.has(id)) return;
    const initial = draftRef.current?.steps.find(step => step.id === id)?.acceptanceCheck;
    if (initial?.kind !== 'workspace-file-sha256') return;
    const controller = new AbortController(); hashRequests.current.set(id, controller);
    setHashFeedback(current => ({ ...current, [id]: { busy: true, message: 'Reading the bound workspace file…' } }));
    try {
      const file = await client.readWorkspaceFile(projectId, task.id, selected, controller.signal);
      if (controller.signal.aborted) return;
      const currentCheck = draftRef.current?.steps.find(step => step.id === id)?.acceptanceCheck;
      const result = planEvidenceHashResult(initial, currentCheck, file);
      if (result === 'invalid') throw new Error('Invalid file evidence');
      if (result === 'changed') {
        setHashFeedback(current => ({ ...current, [id]: { busy: false, message: 'Evidence fields changed during the read. Read the hash again if needed.' } }));
        return;
      }
      setDraft(current => {
        if (!current) return current;
        const step = current.steps.find(item => item.id === id);
        if (step?.acceptanceCheck?.kind !== 'workspace-file-sha256' || step.acceptanceCheck.path.trim() !== selected) return current;
        return { ...current, steps: current.steps.map(item => item.id === id && item.acceptanceCheck?.kind === 'workspace-file-sha256'
          ? { ...item, acceptanceCheck: { ...item.acceptanceCheck, sha256: file.sha256 } } : item),
          reuseCompletedStepIds: invalidatePlanReuse(current.steps, current.reuseCompletedStepIds, id) };
      });
      setHashFeedback(current => ({ ...current, [id]: { busy: false, message: 'File hash loaded. Review it before saving the plan.' } }));
    } catch {
      if (!controller.signal.aborted) setHashFeedback(current => ({ ...current, [id]: { busy: false, error: true,
        message: 'Could not read this bound workspace file. Check the path and workspace connection, or enter the expected hash manually.' } }));
    } finally { if (hashRequests.current.get(id) === controller) hashRequests.current.delete(id); }
  }

  async function reloadDraft() {
    const latest = await query.refetch();
    if (!latest.isError && latest.data) beginEdit(latest.data.plan);
  }

  return <details className="task-plan" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Task plan</summary>
    {open && query.isPending && <p role="status">Loading task plan…</p>}
    {open && query.isError && <p role="alert">
      Could not load the task plan. <button type="button" onClick={() => void query.refetch()}>Retry</button>
    </p>}
    {open && query.data && <>
      {notice && <p role="status">{notice}</p>}
      {!draft && <>
        {query.data.plan && query.data.readiness && <p className="task-plan-progress" role="status">
          {query.data.plan.steps.filter(step => query.data.readiness?.[step.id] === 'completed').length} of {query.data.plan.steps.length} steps reported complete. Final task verification is separate.
        </p>}
        {!!query.data.milestones?.length && <p className="task-plan-progress" role="status">
          {query.data.milestones.filter(milestone => milestone.state === 'completed').length} of {query.data.milestones.length} milestones reported complete.
        </p>}
        {query.data.plan ? <ol>
          {query.data.plan.steps.map(step => <li key={step.id}>
            <strong>{step.objective}</strong>
            {step.milestone && <span className="task-plan-state">Milestone</span>}
            {step.parallelReadOnly && <span className="task-plan-state">Parallel read-only</span>}
            <p>Specialist: {specialistOptions.find(option => option.id === (step.specialist ?? 'general'))?.label ?? 'General'}</p>
            {query.data.readiness?.[step.id] && <span className={`task-plan-state task-plan-state-${query.data.readiness[step.id]}`}>
              {query.data.readiness[step.id] === 'completed' ? 'reported complete' : query.data.readiness[step.id]}
            </span>}
            <p>Acceptance: {step.acceptance}</p>
            {step.acceptanceCheck?.kind === 'workspace-file-sha256' && <p>Required file evidence
              {' '}<code>{step.acceptanceCheck.path}</code> with SHA-256 <code>{step.acceptanceCheck.sha256}</code>.</p>}
            {step.acceptanceCheck?.kind === 'tool-succeeded' && <p>Required tool evidence
              {' '}<code>{step.acceptanceCheck.toolId}</code>.</p>}
            {(() => {
              const milestone = query.data.milestones?.find(item => item.stepId === step.id);
              return milestone?.evidence ? <p className="help-text">Report fingerprint: <code>{milestone.evidence.reportSha256}</code>.
                {' '}Checked file claims: {milestone.evidence.checkedFileClaims}.
                {milestone.reusedFromRevision && ` Reused from revision ${milestone.reusedFromRevision}.`}
                {' '}The report remains subject to final task verification.</p> : null;
            })()}
            {step.budget && <p>Limits: {formatStepBudget(step.budget)}</p>}
            {step.dependsOn.length > 0 && <p>Depends on steps {step.dependsOn.map(id =>
              (query.data.plan!.steps.findIndex(candidate => candidate.id === id) + 1)).join(', ')}.</p>}
          </li>)}
        </ol> : <p>No plan has been saved for this task.</p>}
        {editable && !query.isError && <button ref={editorButton} className="text-button" type="button"
          onClick={() => beginEdit(query.data.plan)}>{query.data.plan ? 'Edit task plan' : 'Create task plan'}</button>}
      </>}
      {draft && <form aria-label="Task plan editor" onSubmit={event => {
        event.preventDefault();
        if (!editable || save.isPending || conflict || hashRequests.current.size > 0) return;
        const normalized = steps.map(step => ({ ...step, objective: step.objective.trim(), acceptance: step.acceptance.trim(),
          ...(step.acceptanceCheck?.kind === 'workspace-file-sha256' ? { acceptanceCheck: { ...step.acceptanceCheck,
            path: step.acceptanceCheck.path.trim(), sha256: step.acceptanceCheck.sha256.trim().toLowerCase() } } : {}) }));
        if (normalized.length === 0 || normalized.some(step => !step.objective || !step.acceptance)) {
          setValidation('Provide an objective and acceptance criterion for every step.');
          return;
        }
        if (normalized.some(step => !hasValidBudget(step.budget))) {
          setValidation('Resource limits must use whole numbers within the displayed ranges.');
          return;
        }
        if (normalized.some(step => !hasValidPlanCheck(step.acceptanceCheck) ||
          (step.parallelReadOnly && step.acceptanceCheck?.kind === 'tool-succeeded'))) {
          setValidation('File evidence requires a relative workspace path and a 64-character SHA-256. Tool evidence requires serial steps.');
          return;
        }
        if (hasDependencyCycle(normalized)) {
          setValidation('Step dependencies must not form a cycle.');
          return;
        }
        const reuse = draft.reuseCompletedStepIds;
        if (reuse.length === normalized.length || reuse.some(id => !reusable.has(id) ||
          normalized.find(step => step.id === id)?.dependsOn.some(dependency => !reuse.includes(dependency)))) {
          setValidation('Reuse only unchanged reported steps with all their dependencies, and leave at least one step to run.');
          return;
        }
        setValidation('');
        save.mutate({ revision: draft.revision, steps: normalized, reuseCompletedStepIds: reuse });
      }}>
        <fieldset className="task-plan-steps" disabled={!editable || save.isPending}>
          <legend>Plan steps</legend>
          {reusable.size > 0 && <p>Reuse is optional. Previously reported steps are not independently accepted; review them before carrying them into a new plan. Reused dependencies must be selected together, and at least one step must still run.</p>}
          {steps.map((step, index) => <fieldset className="task-plan-step" key={step.id}>
            <legend>Step {index + 1}</legend>
            <div className="inline-form">
              <label htmlFor={`${idPrefix}-${step.id}-objective`}>Objective</label>
              <input id={`${idPrefix}-${step.id}-objective`} required maxLength={MAX_STEP_TEXT}
                ref={node => {
                  if (node && focusStep === step.id) {
                    node.focus();
                    setFocusStep(null);
                  }
                }}
                value={step.objective} onChange={event => {
                  const objective = event.target.value;
                  updateStep(step.id, current => ({ ...current, objective }));
                }} />
              <label htmlFor={`${idPrefix}-${step.id}-acceptance`}>Acceptance criterion</label>
              <textarea id={`${idPrefix}-${step.id}-acceptance`} required maxLength={MAX_STEP_TEXT} rows={2}
                value={step.acceptance} onChange={event => {
                  const acceptance = event.target.value;
                  updateStep(step.id, current => ({ ...current, acceptance }));
                }} />
              <label><input type="checkbox" checked={step.milestone ?? false} onChange={event => {
                const milestone = event.target.checked;
                updateStep(step.id, current => ({ ...current, milestone }));
              }} /> Mark step as a milestone</label>
              <p className="help-text">Milestones highlight reported progress. Final task verification remains separate.</p>
              <label><input id={`${idPrefix}-${step.id}-parallel`} type="checkbox" checked={step.parallelReadOnly ?? false} onChange={event => {
                const parallelReadOnly = event.target.checked;
                updateStep(step.id, current => ({ ...current, parallelReadOnly,
                  ...(parallelReadOnly && current.acceptanceCheck?.kind === 'tool-succeeded' ? { acceptanceCheck: undefined } : {}) }));
              }} /> Allow parallel read-only execution</label>
              <p className="help-text">Eligible local workspace steps may run together. Parallel steps can only list, search, or read files. Final verification remains separate.</p>
              <label htmlFor={`${idPrefix}-${step.id}-specialist`}>Specialist role</label>
              <select id={`${idPrefix}-${step.id}-specialist`} value={step.specialist ?? 'general'} onChange={event => {
                const specialist = specialistOptions.find(option => option.id === event.target.value)?.id ?? 'general';
                updateStep(step.id, current => ({ ...current, specialist }));
              }}>
                {specialistOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
              <p className="help-text">Selecting a role changes task guidance. Available tools depend on the task policy and granted capabilities.</p>
              <p>Role guidance is bounded by the task policy. Read-only roles cannot propose file changes; role selection does not grant new permissions.</p>
              <label htmlFor={`${idPrefix}-${step.id}-check`}>Required acceptance evidence</label>
              <select id={`${idPrefix}-${step.id}-check`} value={checkSelection(step.acceptanceCheck)}
                onChange={event => {
                  const selection = event.target.value;
                  clearHashRequest(step.id);
                  const toolId = evidenceTools.find(tool => tool.id === selection)?.id;
                  updateStep(step.id, current => ({ ...current,
                    acceptanceCheck: selection === 'workspace-file-sha256' ? { kind: 'workspace-file-sha256', path: '', sha256: '' }
                      : toolId ? { kind: 'tool-succeeded', toolId } : undefined }));
                }}>
                <option value="">None</option>
                {evidenceTools.map(tool => <option key={tool.id} value={tool.id} disabled={step.parallelReadOnly === true}>{tool.label} in this step</option>)}
                <option value="workspace-file-sha256">Workspace file with expected SHA-256</option>
              </select>
              <p>{step.parallelReadOnly ? 'Parallel steps support independently verified file hashes. Other tool evidence requires serial execution.' : 'Tool evidence confirms an authorized call succeeded. File evidence also checks the expected content hash against an independent read.'}</p>
              {step.acceptanceCheck?.kind === 'workspace-file-sha256' && <>
                <label htmlFor={`${idPrefix}-${step.id}-evidence-path`}>Workspace file path</label>
                <input id={`${idPrefix}-${step.id}-evidence-path`} required maxLength={1000} value={step.acceptanceCheck.path}
                  onChange={event => {
                    const path = event.target.value;
                    clearHashRequest(step.id);
                    updateStep(step.id, current => current.acceptanceCheck?.kind === 'workspace-file-sha256'
                      ? { ...current, acceptanceCheck: { ...current.acceptanceCheck, path, sha256: '' } } : current);
                  }} />
                <label htmlFor={`${idPrefix}-${step.id}-evidence-hash`}>Expected SHA-256</label>
                <input id={`${idPrefix}-${step.id}-evidence-hash`} required minLength={64} maxLength={64} value={step.acceptanceCheck.sha256}
                  onChange={event => {
                    const sha256 = event.target.value;
                    clearHashRequest(step.id);
                    updateStep(step.id, current => current.acceptanceCheck?.kind === 'workspace-file-sha256'
                      ? { ...current, acceptanceCheck: { ...current.acceptanceCheck, sha256 } } : current);
                  }} />
                <Button type="button" variant="outline" size="sm" disabled={!step.acceptanceCheck.path.trim() || !!hashFeedback[step.id]?.busy}
                  aria-busy={!!hashFeedback[step.id]?.busy} onClick={() => {
                    if (step.acceptanceCheck?.kind === 'workspace-file-sha256') void readEvidenceHash(step.id, step.acceptanceCheck.path);
                  }}>Read hash from workspace</Button>
                {hashFeedback[step.id] && <p role={hashFeedback[step.id]?.error ? 'alert' : 'status'}>{hashFeedback[step.id]?.message}</p>}
                <p className="help-text">Use a project-relative path with forward slashes. Reading the hash requires the task’s bound workspace. Private and ignored paths are rejected by the server.</p>
              </>}
              <fieldset className="task-plan-budget">
                <legend>Resource limits (optional)</legend>
                <p id={`${idPrefix}-${step.id}-budget-help`} className="task-plan-budget-help">
                  Leave a limit blank to use the runner default. Time is measured in seconds; the maximum is 300 seconds.
                </p>
                <div className="task-plan-budget-grid">
                  <label htmlFor={`${idPrefix}-${step.id}-model-calls`}>Maximum model calls
                    <Input id={`${idPrefix}-${step.id}-model-calls`} type="number" min={budgetBounds.maxModelCalls.min}
                      max={budgetBounds.maxModelCalls.max} step={1} inputMode="numeric"
                      aria-describedby={`${idPrefix}-${step.id}-budget-help`}
                      value={step.budget?.maxModelCalls ?? ''} onChange={event => {
                        const raw = event.target.value;
                        updateStep(step.id, current => {
                          const budget = { ...current.budget };
                          if (raw === '') delete budget.maxModelCalls;
                          else budget.maxModelCalls = Number(raw);
                          return { ...current, budget: Object.values(budget).some(value => value !== undefined) ? budget : undefined };
                        });
                      }} />
                  </label>
                  <label htmlFor={`${idPrefix}-${step.id}-tool-calls`}>Maximum tool calls
                    <Input id={`${idPrefix}-${step.id}-tool-calls`} type="number" min={budgetBounds.maxToolCalls.min}
                      max={budgetBounds.maxToolCalls.max} step={1} inputMode="numeric"
                      aria-describedby={`${idPrefix}-${step.id}-budget-help`}
                      value={step.budget?.maxToolCalls ?? ''} onChange={event => {
                        const raw = event.target.value;
                        updateStep(step.id, current => {
                          const budget = { ...current.budget };
                          if (raw === '') delete budget.maxToolCalls;
                          else budget.maxToolCalls = Number(raw);
                          return { ...current, budget: Object.values(budget).some(value => value !== undefined) ? budget : undefined };
                        });
                      }} />
                  </label>
                  <label htmlFor={`${idPrefix}-${step.id}-timeout`}>Time limit (seconds)
                    <Input id={`${idPrefix}-${step.id}-timeout`} type="number" min={budgetBounds.timeoutMs.min / 1000}
                      max={budgetBounds.timeoutMs.max / 1000} step={1} inputMode="numeric"
                      aria-describedby={`${idPrefix}-${step.id}-budget-help`}
                      value={step.budget?.timeoutMs === undefined ? '' : step.budget.timeoutMs / 1000}
                      onChange={event => {
                        const raw = event.target.value;
                        updateStep(step.id, current => {
                          const budget = { ...current.budget };
                          if (raw === '') delete budget.timeoutMs;
                          else budget.timeoutMs = Number(raw) * 1000;
                          return { ...current, budget: Object.values(budget).some(value => value !== undefined) ? budget : undefined };
                        });
                      }} />
                  </label>
                </div>
                {step.budget && <Button type="button" variant="ghost" size="sm" className="w-fit"
                  onClick={() => updateStep(step.id, current => ({
                  ...current, budget: undefined
                }))}>Clear resource limits for step {index + 1}</Button>}
              </fieldset>
              {reusable.has(step.id) && <label>
                <input type="checkbox" checked={draft.reuseCompletedStepIds.includes(step.id)}
                  disabled={!draft.reuseCompletedStepIds.includes(step.id) &&
                    step.dependsOn.some(id => !draft.reuseCompletedStepIds.includes(id))}
                  onChange={event => setDraft(current => current && ({ ...current,
                    reuseCompletedStepIds: event.target.checked
                      ? [...current.reuseCompletedStepIds, step.id]
                      : invalidatePlanReuse(current.steps, current.reuseCompletedStepIds, step.id) }))} />
                Reuse this model-reported step in the new revision
              </label>}
              {steps.length > 1 && <fieldset className="task-plan-dependencies" aria-describedby={`${idPrefix}-${step.id}-dependencies-help`}>
                <legend>Depends on</legend>
                <p className="help-text" id={`${idPrefix}-${step.id}-dependencies-help`}>A step waits for its dependencies. Choices that would create a cycle are unavailable.</p>
                {steps.map((dependency, dependencyIndex) => dependency.id !== step.id && <label key={dependency.id}>
                  <input type="checkbox" checked={step.dependsOn.includes(dependency.id)}
                    disabled={!step.dependsOn.includes(dependency.id) && !canAddPlanDependency(steps, step.id, dependency.id)} onChange={event => {
                    const checked = event.target.checked;
                    updateStep(step.id, current => ({ ...current, dependsOn: checked
                      ? [...current.dependsOn, dependency.id]
                      : current.dependsOn.filter(id => id !== dependency.id) }));
                  }} /> Step {dependencyIndex + 1}{dependency.objective.trim() ? ` · ${dependency.objective.trim()}` : ''}
                  {!step.dependsOn.includes(dependency.id) && !canAddPlanDependency(steps, step.id, dependency.id) && ' (would create a cycle)'}
                </label>)}
              </fieldset>}
              {steps.length > 1 && <button type="button" className="text-button" onClick={() => {
                clearHashRequest(step.id);
                setFocusStep((steps[index + 1] ?? steps[index - 1])?.id ?? null);
                setDraft(current => current && { ...current,
                  reuseCompletedStepIds: invalidatePlanReuse(current.steps, current.reuseCompletedStepIds, step.id),
                  steps: current.steps.filter(item => item.id !== step.id)
                  .map(item => ({ ...item, dependsOn: item.dependsOn.filter(id => id !== step.id) })) });
                setValidation('');
              }}>Remove step {index + 1}</button>}
            </div>
          </fieldset>)}
          <div className="knowledge-actions">
            <button className="text-button" type="button" disabled={steps.length >= MAX_STEPS} onClick={() => {
              const step = newStep();
              setFocusStep(step.id);
              setDraft(current => current && { ...current, steps: [...current.steps, step] });
            }}>Add step</button>
            <button className="primary-button" type="submit" disabled={conflict || Object.values(hashFeedback).some(item => item.busy)}>{save.isPending ? 'Saving…' : 'Save task plan'}</button>
          </div>
        </fieldset>
        <button className="text-button" type="button" disabled={save.isPending} onClick={() => {
          for (const request of hashRequests.current.values()) request.abort();
          hashRequests.current.clear(); setHashFeedback({});
          setDraft(null);
          setValidation('');
          save.reset();
          setRestoreEditorFocus(true);
        }}>Cancel edit</button>
        {!editable && <p role="status">The plan is read-only in this task state.</p>}
        {validation && <p role="alert">{validation}</p>}
        {save.isError && <p role="alert">{conflict
          ? 'The plan changed or the task started. Reload the saved plan before editing again.'
          : 'Could not save the task plan. Check the step text and dependencies, then try again.'}</p>}
        {conflict && editable && <button type="button" className="text-button" disabled={query.isFetching}
          onClick={() => void reloadDraft()}>Discard edits and reload plan</button>}
      </form>}
    </>}
  </details>;
}
