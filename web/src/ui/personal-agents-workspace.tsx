import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Bot, Pause, Play, Plus, ShieldCheck } from 'lucide-react';
import { ApiError, createApi, type NewPersonalAgent, type NewPersonalAgentEventTrigger, type NewPersonalAgentSchedule, type PersonalAgent, type PersonalAgentEventTrigger, type PersonalAgentSchedule, type PersonalAgentScheduleRecurrence, type Privacy, type Task, type UpdatePersonalAgent } from '../api';
import { personalAgentDaemonQueryOptions, personalAgentEventTriggersQueryOptions, personalAgentSchedulesQueryOptions, personalAgentTasksQueryOptions, personalAgentsQueryOptions, queryKeys } from '../query';
import { Button } from './button';
import { Input } from './input';
import { PersonalAgentTaskLink } from './personal-agent-task-link';
import { PersonalAgentStopControl } from './personal-agent-stop-control';
import { PersonalAgentScheduleHistory } from './personal-agent-schedule-history';
import { PersonalAgentTriggerHistory } from './personal-agent-trigger-history';
import { PersonalAgentTriggerNotifications } from './personal-agent-trigger-notifications';
import { PersonalAgentMemoryPanel } from './personal-agent-memory';

type ApiClient = ReturnType<typeof createApi>;

export type PersonalAgentsWorkspaceProps = {
  client: ApiClient | null;
  projectId: string | null;
  initialAgentId?: string | null;
  onInitialAgentSelected?: (agentId: string | null) => void;
  onTaskCreated: (task: Task) => void;
  onRunTask: (taskId: string, privacy: Privacy) => Promise<boolean>;
  onOpenTask?: (taskId: string) => void;
};

function readableDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
}

function readableScheduleDate(value: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(date); }
  catch { return readableDate(value); }
}

function localDateTimeAfter(minutes: number): string {
  const value = new Date(Date.now() + minutes * 60_000);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}T${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

function browserTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
  catch { return 'UTC'; }
}

const commonTimeZones = ['UTC', 'America/Los_Angeles', 'America/Chicago', 'America/New_York', 'America/Sao_Paulo',
  'Europe/London', 'Europe/Berlin', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney'];
const isoWeekdays = [
  { value: 1, label: 'Monday', short: 'Mon' }, { value: 2, label: 'Tuesday', short: 'Tue' },
  { value: 3, label: 'Wednesday', short: 'Wed' }, { value: 4, label: 'Thursday', short: 'Thu' },
  { value: 5, label: 'Friday', short: 'Fri' }, { value: 6, label: 'Saturday', short: 'Sat' },
  { value: 7, label: 'Sunday', short: 'Sun' }
];

function scheduleErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'ECHA could not save this schedule. Check the connection and try again.';
  const messages: Record<string, string> = {
    SCHEDULE_DST_DISAMBIGUATION_REQUIRED: 'This local time happens twice when clocks change. Choose the earlier or later occurrence, then save again.',
    SCHEDULE_LOCAL_TIME_DOES_NOT_EXIST: 'This local time does not exist because the clocks move forward. Choose another time.',
    INVALID_SCHEDULE_TIME_ZONE: 'Choose a valid IANA time zone, such as Europe/London or America/New_York.',
    INVALID_SCHEDULE_LOCAL_DATETIME: 'Choose a valid date and time.',
    SCHEDULE_BACKGROUND_REQUIRES_LOCAL_ONLY: 'Background scheduling is available only for a local-only agent.',
    PERSONAL_AGENT_NOT_ACTIVE: 'Resume this agent before adding a schedule.',
    IDEMPOTENCY_CONFLICT: 'This schedule request conflicted with an earlier attempt. Change the details and try again.'
  };
  return messages[error.code] ?? 'ECHA could not save this schedule. Check the connection and try again.';
}

function scheduleStateLabel(schedule: PersonalAgentSchedule): string {
  if (schedule.recurrence && schedule.state === 'scheduled') return 'Recurring';
  if (schedule.terminalReason === 'date-range-exhausted') return 'Ended';
  if (schedule.state === 'promoted') return 'Added to tasks';
  if (schedule.state === 'skipped') return 'Skipped while ECHA was offline';
  if (schedule.state === 'disabled') return 'Disabled';
  return 'Scheduled';
}

function recurrenceLabel(recurrence: PersonalAgentScheduleRecurrence | null): string {
  if (!recurrence) return 'One time';
  if (recurrence.frequency === 'daily') return 'Every day';
  const weekdays = new Set(recurrence.weekdays);
  const days = isoWeekdays.filter(day => weekdays.has(day.value)).map(day => day.short);
  return days.length === 7 ? 'Every day' : `Every ${days.join(', ')}`;
}

function eventTriggerStateLabel(trigger: PersonalAgentEventTrigger): string {
  return trigger.state === 'enabled' ? 'Watching this project' : 'Revoked';
}

export function PersonalAgentsWorkspace({ client, projectId, initialAgentId = null, onInitialAgentSelected, onTaskCreated, onRunTask, onOpenTask }: PersonalAgentsWorkspaceProps) {
  const queryClient = useQueryClient();
  const agentsQuery = useQuery(personalAgentsQueryOptions(client, projectId));
  const daemonQuery = useQuery(personalAgentDaemonQueryOptions(client));
  const agents = (agentsQuery.data ?? []).filter(agent => agent.projectId === projectId);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const selectedAgent = agents.find(agent => agent.id === selectedAgentId) ?? null;
  const tasksQuery = useQuery(personalAgentTasksQueryOptions(client, projectId, selectedAgent?.id ?? null));
  const schedulesQuery = useQuery(personalAgentSchedulesQueryOptions(client, projectId, selectedAgent?.id ?? null));
  const eventTriggersQuery = useQuery(personalAgentEventTriggersQueryOptions(client, projectId, selectedAgent?.id ?? null));
  const tasks = (tasksQuery.data ?? []).filter(task => task.projectId === projectId);
  const schedules = schedulesQuery.data ?? [];
  const eventTriggers = eventTriggersQuery.data ?? [];

  const [newName, setNewName] = useState('');
  const [newGoal, setNewGoal] = useState('');
  const [newPersonality, setNewPersonality] = useState('');
  const [newInstructions, setNewInstructions] = useState('');
  const [newPrivacy, setNewPrivacy] = useState<Privacy>('local-only');
  const [editName, setEditName] = useState('');
  const [editGoal, setEditGoal] = useState('');
  const [editPersonality, setEditPersonality] = useState('');
  const [editInstructions, setEditInstructions] = useState('');
  const [editPrivacy, setEditPrivacy] = useState<Privacy>('local-only');
  const [taskDraft, setTaskDraft] = useState('');
  const [scheduleObjective, setScheduleObjective] = useState('');
  const [scheduleFrequency, setScheduleFrequency] = useState<'once' | 'daily' | 'weekly'>('once');
  const [scheduleWeekdays, setScheduleWeekdays] = useState<number[]>([]);
  const [scheduleLocalDateTime, setScheduleLocalDateTime] = useState(() => localDateTimeAfter(60));
  const [scheduleTimeZone, setScheduleTimeZone] = useState(() => browserTimeZone());
  const [scheduleDisambiguation, setScheduleDisambiguation] = useState<'' | 'earlier' | 'later'>('');
  const [scheduleMisfirePolicy, setScheduleMisfirePolicy] = useState<'run_once' | 'skip'>('run_once');
  const [scheduleBackgroundAllowed, setScheduleBackgroundAllowed] = useState(false);
  const [triggerEventType, setTriggerEventType] = useState<'task.failed' | 'task.blocked'>('task.failed');
  const [triggerObjective, setTriggerObjective] = useState('Review the failed work and prepare a recovery recommendation.');
  const [triggerBackgroundAllowed, setTriggerBackgroundAllowed] = useState(false);
  const [triggerNotificationsEnabled, setTriggerNotificationsEnabled] = useState(true);
  const [triggerQuietHoursEnabled, setTriggerQuietHoursEnabled] = useState(false);
  const [triggerQuietHoursStart, setTriggerQuietHoursStart] = useState('22:00');
  const [triggerQuietHoursEnd, setTriggerQuietHoursEnd] = useState('07:00');
  const [triggerTimeZone, setTriggerTimeZone] = useState(() => browserTimeZone());
  const [actionError, setActionError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [archiveConfirmation, setArchiveConfirmation] = useState(false);
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);
  const createTaskKey = useRef<{ objective: string; value: string } | null>(null);
  const createScheduleKey = useRef<{ signature: string; value: string } | null>(null);
  const createEventTriggerKey = useRef<{ signature: string; value: string } | null>(null);

  useEffect(() => {
    if (!agentsQuery.data) return;
    if (initialAgentId) {
      const requestedAgent = agentsQuery.data.find(agent => agent.id === initialAgentId);
      if (requestedAgent) {
        setSelectedAgentId(requestedAgent.id);
        onInitialAgentSelected?.(null);
        return;
      }
      onInitialAgentSelected?.(null);
    }
    if (selectedAgentId && agentsQuery.data.some(agent => agent.id === selectedAgentId)) return;
    setSelectedAgentId(agentsQuery.data.find(agent => agent.state === 'active')?.id ?? agentsQuery.data[0]?.id ?? null);
  }, [agentsQuery.data, initialAgentId, onInitialAgentSelected, selectedAgentId]);

  useEffect(() => {
    setEditName(selectedAgent?.name ?? '');
    setEditGoal(selectedAgent?.goal ?? '');
    setEditPersonality(selectedAgent?.personality ?? '');
    setEditInstructions(selectedAgent?.instructions ?? '');
    setEditPrivacy(selectedAgent?.privacy ?? 'local-only');
    setArchiveConfirmation(false);
    setActionError('');
  }, [selectedAgent?.id, selectedAgent?.updatedAt]);

  const createMutation = useMutation({
    mutationFn: (input: NewPersonalAgent) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.createPersonalAgent(projectId, input);
    },
    onSuccess: ({ agent }) => {
      if (!projectId) return;
      queryClient.setQueryData<PersonalAgent[]>(queryKeys.personalAgents(projectId), current =>
        [agent, ...(current ?? []).filter(item => item.id !== agent.id)].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)));
      setSelectedAgentId(agent.id);
      setNewName(''); setNewGoal(''); setNewPersonality(''); setNewInstructions(''); setNewPrivacy('local-only');
      setStatusMessage(`${agent.name} is ready in this project.`); setActionError('');
    },
    onError: () => setActionError('ECHA could not create this personal agent. Check the connection and try again.')
  });

  const updateMutation = useMutation({
    mutationFn: ({ agentId, input }: { agentId: string; input: UpdatePersonalAgent }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.updatePersonalAgent(projectId, agentId, input);
    },
    onSuccess: ({ agent, cancellationRequested }, { input }) => {
      if (!projectId) return;
      queryClient.setQueryData<PersonalAgent[]>(queryKeys.personalAgents(projectId), current =>
        (current ?? []).map(item => item.id === agent.id ? agent : item).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)));
      setStatusMessage(input.state === 'paused' || input.state === 'archived'
        ? cancellationRequested
          ? `${agent.name} is ${input.state}. ECHA requested cancellation of active work; check task history until it stops. Queued tasks remain saved.`
          : `${agent.name} is ${input.state}. No active-task cancellation was requested. Queued tasks remain saved.`
        : `${agent.name} was updated. Changes apply to new tasks; saved tasks keep their original goal and privacy.`);
      setActionError(''); setArchiveConfirmation(false);
    },
    onError: () => setActionError('ECHA could not update this personal agent. Check the connection and try again.')
  });

  const createTaskMutation = useMutation({
    mutationFn: ({ agent, objective, idempotencyKey }: { agent: PersonalAgent; objective: string; idempotencyKey: string }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.createPersonalAgentTask(projectId, agent.id, objective, idempotencyKey);
    },
    onSuccess: ({ task }, { agent }) => {
      if (!projectId) return;
      queryClient.setQueryData<Task[]>(queryKeys.personalAgentTasks(projectId, agent.id), current =>
        [task, ...(current ?? []).filter(item => item.id !== task.id)]);
      queryClient.setQueryData<Task[]>(queryKeys.tasks(projectId), current =>
        [task, ...(current ?? []).filter(item => item.id !== task.id)]);
      void queryClient.invalidateQueries({ queryKey: queryKeys.recentEvents(projectId) });
      onTaskCreated(task);
      setTaskDraft(''); createTaskKey.current = null;
      setStatusMessage(`Task saved under ${agent.name}. Its goal and privacy setting will travel with this task.`); setActionError('');
    },
    onError: () => setActionError('ECHA could not save this task. It has not been added to the agent history.')
  });

  const createScheduleMutation = useMutation({
    mutationFn: ({ agent, input, idempotencyKey }: { agent: PersonalAgent; input: NewPersonalAgentSchedule; idempotencyKey: string }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.createPersonalAgentSchedule(projectId, agent.id, input, idempotencyKey);
    },
    onSuccess: ({ schedule }, { agent }) => {
      if (!projectId) return;
      queryClient.setQueryData<PersonalAgentSchedule[]>(queryKeys.personalAgentSchedules(projectId, agent.id), current =>
        [schedule, ...(current ?? []).filter(item => item.id !== schedule.id)].sort((left, right) => right.dueAt.localeCompare(left.dueAt)));
      void queryClient.invalidateQueries({ queryKey: queryKeys.recentEvents(projectId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentSchedules(projectId, agent.id) });
      setScheduleObjective(''); setScheduleDisambiguation(''); setScheduleLocalDateTime(localDateTimeAfter(60));
      setScheduleFrequency('once'); setScheduleWeekdays([]);
      createScheduleKey.current = null;
      setStatusMessage(`${schedule.recurrence ? `${recurrenceLabel(schedule.recurrence)} task` : 'One-time task'} scheduled for ${readableDate(schedule.dueAt)} (${schedule.timeZone}).`);
      setActionError('');
    },
    onError: error => setActionError(scheduleErrorMessage(error))
  });

  const disableScheduleMutation = useMutation({
    mutationFn: ({ agentId, scheduleId }: { agentId: string; scheduleId: string }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.disablePersonalAgentSchedule(projectId, agentId, scheduleId);
    },
    onSuccess: ({ schedule }, { agentId }) => {
      if (!projectId) return;
      queryClient.setQueryData<PersonalAgentSchedule[]>(queryKeys.personalAgentSchedules(projectId, agentId), current =>
        (current ?? []).map(item => item.id === schedule.id ? schedule : item));
      void queryClient.invalidateQueries({ queryKey: queryKeys.recentEvents(projectId) });
      setStatusMessage('The scheduled task was disabled.'); setActionError('');
    },
    onError: () => setActionError('ECHA could not disable this schedule. It may already have been added to task history.')
  });

  const createEventTriggerMutation = useMutation({
    mutationFn: ({ agent, input, idempotencyKey }: { agent: PersonalAgent; input: NewPersonalAgentEventTrigger; idempotencyKey: string }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.createPersonalAgentEventTrigger(projectId, agent.id, input, idempotencyKey);
    },
    onSuccess: ({ trigger }, { agent }) => {
      if (!projectId) return;
      queryClient.setQueryData<PersonalAgentEventTrigger[]>(queryKeys.personalAgentEventTriggers(projectId, agent.id), current =>
        [trigger, ...(current ?? []).filter(item => item.id !== trigger.id)].sort((left, right) => right.createdAt.localeCompare(left.createdAt)));
      void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentEventTriggers(projectId, agent.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentTasks(projectId, agent.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.recentEvents(projectId) });
      setTriggerObjective(''); createEventTriggerKey.current = null;
      setStatusMessage(`Trigger saved. ECHA will watch this project while the Background agent is enabled.`);
      setActionError('');
    },
    onError: error => {
      const code = error instanceof ApiError ? error.code : '';
      const message = code === 'EVENT_TRIGGER_BACKGROUND_REQUIRES_LOCAL_ONLY'
        ? 'Unattended event tasks are available only for a local-only agent.'
        : code === 'INVALID_QUIET_HOURS_TIME_ZONE'
          ? 'Choose a valid IANA time zone for quiet hours.'
          : code === 'INVALID_QUIET_HOURS'
            ? 'Choose different quiet-hour start and end times.'
            : code === 'PERSONAL_AGENT_NOT_ACTIVE'
              ? 'Resume this agent before adding an event trigger.'
              : 'ECHA could not save this event trigger. Check the settings and try again.';
      setActionError(message);
    }
  });

  const revokeEventTriggerMutation = useMutation({
    mutationFn: ({ agentId, triggerId }: { agentId: string; triggerId: string }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.revokePersonalAgentEventTrigger(projectId, agentId, triggerId);
    },
    onSuccess: ({ trigger, cancellationRequested }, { agentId }) => {
      if (!projectId) return;
      queryClient.setQueryData<PersonalAgentEventTrigger[]>(queryKeys.personalAgentEventTriggers(projectId, agentId), current =>
        (current ?? []).map(item => item.id === trigger.id ? trigger : item));
      void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentTasks(projectId, agentId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentDaemon });
      void queryClient.invalidateQueries({ queryKey: queryKeys.recentEvents(projectId) });
      setStatusMessage(cancellationRequested
        ? 'Trigger revoked. ECHA stopped queued follow-up work and requested cancellation of active triggered work.'
        : 'Trigger revoked. ECHA stopped queued follow-up work and future notifications.');
      setActionError('');
    },
    onError: () => setActionError('ECHA could not revoke this event trigger. Refresh the list and try again.')
  });

  const backgroundDaemonMutation = useMutation({
    mutationFn: (enabled: boolean) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.setBackgroundDaemonEnabled(enabled);
    },
    onSuccess: status => {
      queryClient.setQueryData(queryKeys.personalAgentDaemon, status);
      void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentDaemon });
      setStatusMessage(status.enabled
        ? 'Background agent is enabled. Only tasks you authorize individually can run, using local models.'
        : status.running
          ? 'Background agent is stopping. Its current task is being cancelled; queued work stays saved.'
          : 'Background agent is off. Queued work stays saved.');
      setActionError('');
    },
    onError: () => setActionError('ECHA could not change the background agent setting. It may be unavailable or still stopping.')
  });

  const backgroundTaskMutation = useMutation({
    mutationFn: ({ agentId, taskId, allowed }: { agentId: string; taskId: string; allowed: boolean }) => {
      if (!client || !projectId) throw new Error('ECHA_PROJECT_NOT_READY');
      return client.setPersonalAgentTaskBackground(projectId, agentId, taskId, allowed);
    },
    onSuccess: ({ cancellationRequested }, { agentId, allowed }) => {
      if (projectId) void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentTasks(projectId, agentId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.personalAgentDaemon });
      if (projectId) void queryClient.invalidateQueries({ queryKey: queryKeys.recentEvents(projectId) });
      setStatusMessage(allowed
        ? 'This task may run in the background when the local agent is enabled.'
        : cancellationRequested
          ? 'Background permission was removed. ECHA is stopping this task; check its saved status shortly.'
          : 'Background permission was removed. The task remains saved.');
      setActionError('');
    },
    onError: () => setActionError('ECHA could not update this task’s background permission. The saved task was not changed.')
  });

  async function createAgent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!projectId || createMutation.isPending) return;
    const input: NewPersonalAgent = { name: newName.trim(), goal: newGoal.trim(), personality: newPersonality.trim(), instructions: newInstructions.trim(), privacy: newPrivacy };
    if (!input.name || !input.goal) return;
    setActionError(''); setStatusMessage('');
    await createMutation.mutateAsync(input).catch(() => undefined);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedAgent || updateMutation.isPending) return;
    const input: UpdatePersonalAgent = {
      name: editName.trim(), goal: editGoal.trim(), personality: editPersonality.trim(), instructions: editInstructions.trim(), privacy: editPrivacy
    };
    if (!input.name || !input.goal) return;
    setActionError(''); setStatusMessage('');
    await updateMutation.mutateAsync({ agentId: selectedAgent.id, input }).catch(() => undefined);
  }

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const objective = taskDraft.trim();
    if (!selectedAgent || selectedAgent.state !== 'active' || !objective || createTaskMutation.isPending) return;
    if (createTaskKey.current?.objective !== objective) createTaskKey.current = { objective, value: crypto.randomUUID() };
    setActionError(''); setStatusMessage('');
    await createTaskMutation.mutateAsync({ agent: selectedAgent, objective, idempotencyKey: createTaskKey.current.value }).catch(() => undefined);
  }

  async function createSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const objective = scheduleObjective.trim();
    if (!selectedAgent || selectedAgent.state !== 'active' || !objective || !scheduleLocalDateTime || createScheduleMutation.isPending) return;
    const input: NewPersonalAgentSchedule = {
      objective, localDateTime: scheduleLocalDateTime, timeZone: scheduleTimeZone.trim(),
      misfirePolicy: scheduleMisfirePolicy, backgroundAllowed: scheduleBackgroundAllowed,
      ...(scheduleFrequency === 'daily' ? { recurrence: { frequency: 'daily' } as const } : {}),
      ...(scheduleFrequency === 'weekly' ? { recurrence: { frequency: 'weekly', weekdays: [...scheduleWeekdays].sort((a, b) => a - b) } as const } : {}),
      ...(scheduleDisambiguation ? { disambiguation: scheduleDisambiguation } : {})
    };
    if (scheduleFrequency !== 'once' && !scheduleDisambiguation) return;
    if (scheduleFrequency === 'weekly' && scheduleWeekdays.length === 0) return;
    const signature = JSON.stringify(input);
    if (createScheduleKey.current?.signature !== signature) createScheduleKey.current = { signature, value: crypto.randomUUID() };
    setActionError(''); setStatusMessage('');
    await createScheduleMutation.mutateAsync({ agent: selectedAgent, input, idempotencyKey: createScheduleKey.current.value }).catch(() => undefined);
  }

  async function createEventTrigger(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const objective = triggerObjective.trim();
    if (!selectedAgent || selectedAgent.state !== 'active' || !objective || createEventTriggerMutation.isPending) return;
    const input: NewPersonalAgentEventTrigger = {
      eventType: triggerEventType, objective, backgroundAllowed: triggerBackgroundAllowed,
      notificationsEnabled: triggerNotificationsEnabled,
      quietHours: triggerNotificationsEnabled && triggerQuietHoursEnabled
        ? { start: triggerQuietHoursStart, end: triggerQuietHoursEnd, timeZone: triggerTimeZone.trim() }
        : null
    };
    const signature = JSON.stringify(input);
    if (createEventTriggerKey.current?.signature !== signature) createEventTriggerKey.current = { signature, value: crypto.randomUUID() };
    setActionError(''); setStatusMessage('');
    await createEventTriggerMutation.mutateAsync({ agent: selectedAgent, input, idempotencyKey: createEventTriggerKey.current.value }).catch(() => undefined);
  }

  async function runTask(task: Task) {
    if (!selectedAgent || selectedAgent.state !== 'active' || task.state !== 'queued' || runningTaskId) return;
    setRunningTaskId(task.id); setActionError(''); setStatusMessage('Starting this saved task with its assigned agent profile…');
    try {
      const started = await onRunTask(task.id, task.personalAgentContextSnapshot?.privacy ?? selectedAgent.privacy);
      if (started) setStatusMessage(`ECHA finished a run attempt for “${task.objective}”. The saved result and state are shown below.`);
      else setStatusMessage('The task remains saved. Check model availability and task state before trying again.');
      await Promise.all([tasksQuery.refetch(), agentsQuery.refetch()]);
    } catch { setActionError('ECHA could not continue this task. Its saved task record is still available.'); }
    finally { setRunningTaskId(null); }
  }

  async function changeState(state: 'active' | 'paused' | 'archived') {
    if (!selectedAgent || updateMutation.isPending) return;
    setActionError(''); setStatusMessage('');
    await updateMutation.mutateAsync({ agentId: selectedAgent.id, input: { state } }).catch(() => undefined);
  }

  return <section className="personal-agents-workspace" aria-labelledby="personal-agents-title">
    <header className="personal-agents-header">
      <div className="personal-agents-title-mark" aria-hidden="true"><Bot /></div>
      <div><p className="personal-agents-eyebrow">PROJECT PERSONAL AGENT</p><h1 id="personal-agents-title">Your agents</h1>
        <p>Give each agent a clear goal and a private task history. Profiles and task records stay in the selected project.</p></div>
      <div className="personal-agents-total"><strong>{agents.length}</strong><span>{agents.length === 1 ? 'agent' : 'agents'}</span></div>
    </header>

    {actionError && <p className="personal-agents-alert" role="alert">{actionError}</p>}
    {statusMessage && <p className="personal-agents-status" role="status" aria-live="polite">{statusMessage}</p>}
    {!projectId && <p className="personal-agents-notice" role="status">Choose a project before creating or managing its agents.</p>}

    <section className="personal-agent-daemon-panel" aria-labelledby="background-agent-title">
      <div><p className="personal-agents-eyebrow">OPTIONAL · LOCAL ONLY</p><h2 id="background-agent-title">Background agent</h2>
        <p>Keep authorized tasks moving while ECHA is closed. Each task needs your permission. Background runs use local models and task completion only; they cannot access your browser, desktop, plugins, MCP servers, or project files.</p></div>
      {daemonQuery.isError
        ? <div className="personal-agent-daemon-state" role="alert">Could not read the background agent status. <Button size="sm" variant="outline" onClick={() => void daemonQuery.refetch()}>Try again</Button></div>
        : daemonQuery.isLoading
          ? <p className="personal-agent-daemon-state" role="status">Checking background agent…</p>
          : <div className="personal-agent-daemon-controls">
            <label><input type="checkbox" checked={daemonQuery.data?.enabled ?? false}
              onChange={event => backgroundDaemonMutation.mutate(event.currentTarget.checked)}
              disabled={!client || backgroundDaemonMutation.isPending || daemonQuery.data?.running === true && daemonQuery.data?.enabled === false} />
              <span>{backgroundDaemonMutation.isPending ? 'Updating…' : daemonQuery.data?.enabled ? 'Enabled' : 'Off'}</span>
            </label>
            <span className="personal-agent-daemon-state" role="status" aria-live="polite">
              {daemonQuery.data?.running
                ? daemonQuery.data.activeTaskId
                  ? `Working on ${tasks.find(task => task.id === daemonQuery.data?.activeTaskId)?.objective ?? 'an authorized task'}`
                  : 'Ready for authorized tasks'
                : daemonQuery.data?.errorCode
                  ? 'Could not start; review local agent configuration'
                  : daemonQuery.data?.enabled ? 'Starting…' : 'Stopped'}
              {daemonQuery.data?.authorizedQueuedTasks ? ` · ${daemonQuery.data.authorizedQueuedTasks} authorized task${daemonQuery.data.authorizedQueuedTasks === 1 ? '' : 's'} waiting` : ''}
            </span>
          </div>}
      {daemonQuery.data?.errorCode && <p className="personal-agent-daemon-error" role="status">Background agent issue: {daemonQuery.data.errorCode.replaceAll('_', ' ').toLowerCase()}.</p>}
    </section>

    <div className="personal-agents-layout">
      <div className="personal-agents-column">
        <section className="personal-agents-panel" aria-labelledby="agent-list-title">
          <div className="personal-agents-panel-heading"><div><p className="personal-agents-eyebrow">WORKSPACE</p><h2 id="agent-list-title">Personal agents</h2></div>
            <span className="personal-agents-count">{agents.filter(agent => agent.state === 'active').length} active</span></div>
          {agentsQuery.isLoading && <p className="personal-agents-empty" role="status">Loading agents…</p>}
          {agentsQuery.isError && <div className="personal-agents-empty" role="alert">Could not load this project’s agents. <Button size="sm" variant="outline" onClick={() => void agentsQuery.refetch()}>Try again</Button></div>}
          {!agentsQuery.isLoading && !agentsQuery.isError && agents.length === 0 && <p className="personal-agents-empty">Create an agent with a dedicated goal. Its tasks will be linked to that profile.</p>}
          <ul className="personal-agent-list" aria-label="Agents in this project">
            {agents.map(agent => <li key={agent.id}>
              <button className={`personal-agent-card${selectedAgent?.id === agent.id ? ' selected' : ''}`} type="button"
                aria-pressed={selectedAgent?.id === agent.id} onClick={() => { setSelectedAgentId(agent.id); setStatusMessage(''); setActionError(''); }}>
                <span className={`personal-agent-avatar ${agent.state}`} aria-hidden="true"><Bot /></span>
                <span className="personal-agent-card-copy"><strong>{agent.name}</strong><small>{agent.goal}</small><span className={`personal-agent-state ${agent.state}`}>{agent.state}</span></span>
              </button>
            </li>)}
          </ul>
        </section>

        <section className="personal-agents-panel" aria-labelledby="create-agent-title">
          <div className="personal-agents-panel-heading"><div><p className="personal-agents-eyebrow">NEW IDENTITY</p><h2 id="create-agent-title">Create an agent</h2></div><Plus aria-hidden="true" /></div>
          <form className="personal-agent-form" onSubmit={event => void createAgent(event)}>
            <label htmlFor="personal-agent-new-name">Name</label>
            <Input id="personal-agent-new-name" value={newName} maxLength={80} onChange={event => setNewName(event.target.value)} placeholder="For example, Research partner" required disabled={!projectId || createMutation.isPending} />
            <label htmlFor="personal-agent-new-goal">Long-term goal</label>
            <textarea id="personal-agent-new-goal" value={newGoal} maxLength={2_000} onChange={event => setNewGoal(event.target.value)} placeholder="What responsibility should this agent keep in view?" required disabled={!projectId || createMutation.isPending} />
            <label htmlFor="personal-agent-new-personality">Personality <span>Optional</span></label>
            <textarea id="personal-agent-new-personality" value={newPersonality} maxLength={1_200} onChange={event => setNewPersonality(event.target.value)} placeholder="Tone, communication style, or preferences" disabled={!projectId || createMutation.isPending} />
            <label htmlFor="personal-agent-new-instructions">Additional instructions <span>Optional</span></label>
            <textarea id="personal-agent-new-instructions" value={newInstructions} maxLength={4_000} onChange={event => setNewInstructions(event.target.value)} placeholder="Project-specific guidance for this identity" disabled={!projectId || createMutation.isPending} />
            <label htmlFor="personal-agent-new-privacy">Task privacy</label>
            <select id="personal-agent-new-privacy" value={newPrivacy} onChange={event => setNewPrivacy(event.target.value as Privacy)} disabled={!projectId || createMutation.isPending}>
              <option value="local-only">Local only</option><option value="cloud-assisted">Cloud assisted</option>
            </select>
            <p className="personal-agent-privacy-note"><ShieldCheck aria-hidden="true" />Local only is the default. Cloud assisted must be selected explicitly for this agent.</p>
            <Button type="submit" disabled={!projectId || createMutation.isPending || !newName.trim() || !newGoal.trim()}>{createMutation.isPending ? 'Creating…' : 'Create personal agent'}</Button>
          </form>
        </section>
      </div>

      <div className="personal-agents-column">
        {selectedAgent ? <>
          <section className="personal-agents-panel personal-agent-profile" aria-labelledby="agent-profile-title">
            <div className="personal-agents-panel-heading"><div><p className="personal-agents-eyebrow">AGENT PROFILE</p><h2 id="agent-profile-title">{selectedAgent.name}</h2></div>
              <span className={`personal-agent-state ${selectedAgent.state}`}>{selectedAgent.state}</span></div>
            <form className="personal-agent-form" onSubmit={event => void saveProfile(event)}>
              <label htmlFor="personal-agent-edit-name">Name</label>
              <Input id="personal-agent-edit-name" value={editName} maxLength={80} onChange={event => setEditName(event.target.value)} required disabled={updateMutation.isPending || selectedAgent.state === 'archived'} />
              <label htmlFor="personal-agent-edit-goal">Long-term goal</label>
              <textarea id="personal-agent-edit-goal" value={editGoal} maxLength={2_000} onChange={event => setEditGoal(event.target.value)} required disabled={updateMutation.isPending || selectedAgent.state === 'archived'} />
              <label htmlFor="personal-agent-edit-personality">Personality</label>
              <textarea id="personal-agent-edit-personality" value={editPersonality} maxLength={1_200} onChange={event => setEditPersonality(event.target.value)} disabled={updateMutation.isPending || selectedAgent.state === 'archived'} />
              <label htmlFor="personal-agent-edit-instructions">Additional instructions</label>
              <textarea id="personal-agent-edit-instructions" value={editInstructions} maxLength={4_000} onChange={event => setEditInstructions(event.target.value)} disabled={updateMutation.isPending || selectedAgent.state === 'archived'} />
              <label htmlFor="personal-agent-edit-privacy">Task privacy</label>
              <select id="personal-agent-edit-privacy" value={editPrivacy} onChange={event => setEditPrivacy(event.target.value as Privacy)} disabled={updateMutation.isPending || selectedAgent.state === 'archived'}>
                <option value="local-only">Local only</option><option value="cloud-assisted">Cloud assisted</option>
              </select>
              {selectedAgent.state !== 'archived' && <Button type="submit" variant="outline" disabled={updateMutation.isPending || !editName.trim() || !editGoal.trim()}>{updateMutation.isPending ? 'Saving…' : 'Save profile'}</Button>}
            </form>
            <div className="personal-agent-controls" aria-label={`${selectedAgent.name} controls`}>
              {selectedAgent.state !== 'archived' && <Button variant="outline" size="sm" disabled={updateMutation.isPending} onClick={() => void changeState(selectedAgent.state === 'paused' ? 'active' : 'paused')}>
                {selectedAgent.state === 'paused' ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}{selectedAgent.state === 'paused' ? 'Resume agent' : 'Pause agent'}
              </Button>}
              {selectedAgent.state !== 'archived' && !archiveConfirmation && <Button variant="ghost" size="sm" disabled={updateMutation.isPending} onClick={() => setArchiveConfirmation(true)}><Archive aria-hidden="true" />Archive</Button>}
              {archiveConfirmation && <div className="personal-agent-confirm" role="group" aria-label="Confirm archive agent"><span>Archive this agent? Tasks stay saved; active work receives a cancellation request.</span>
                <Button size="sm" variant="destructive" disabled={updateMutation.isPending} onClick={() => void changeState('archived')}>{updateMutation.isPending ? 'Archiving…' : 'Confirm archive'}</Button>
                <Button size="sm" variant="outline" onClick={() => setArchiveConfirmation(false)}>Cancel</Button></div>}
              <p>Created {readableDate(selectedAgent.createdAt)} · Updated {readableDate(selectedAgent.updatedAt)}</p>
            </div>
            <p className="personal-agent-profile-note">Profile changes apply to new tasks. Saved tasks keep the goal and privacy they had when created. Pausing or archiving prevents queued tasks from starting and requests cancellation for active work; a provider call may still finish if it cannot be interrupted.</p>
          </section>

          <PersonalAgentMemoryPanel key={`${selectedAgent.projectId}:${selectedAgent.id}`} client={client} projectId={selectedAgent.projectId} agentId={selectedAgent.id} />
          <section className="personal-agents-panel" aria-labelledby="agent-task-title">
            <div className="personal-agents-panel-heading"><div><p className="personal-agents-eyebrow">PERSISTENT TASKS</p><h2 id="agent-task-title">Task history</h2></div><span className="personal-agents-count">{tasks.length} saved</span></div>
            <p className="personal-agent-task-intro">Each task stays attached to this identity. ECHA restores its saved task state after a restart. You can separately allow an eligible local task to run while the app is closed.</p>
            {selectedAgent.state === 'active' ? <form className="personal-agent-task-form" onSubmit={event => void createTask(event)}>
              <label htmlFor="personal-agent-task-draft">Give {selectedAgent.name} a task</label>
              <textarea id="personal-agent-task-draft" value={taskDraft} maxLength={10_000} onChange={event => setTaskDraft(event.target.value)} placeholder="Describe one concrete piece of work" required disabled={createTaskMutation.isPending} />
              <div><small>Goal and privacy are attached by the server when the task is created.</small><Button type="submit" disabled={!taskDraft.trim() || createTaskMutation.isPending}>{createTaskMutation.isPending ? 'Saving…' : 'Save task'}</Button></div>
            </form> : <p className="personal-agents-notice" role="status">{selectedAgent.state === 'paused' ? 'This agent is paused. Resume it to create or run tasks.' : 'Archived agents keep their history, but cannot accept new tasks.'}</p>}
            {tasksQuery.isError && <p className="personal-agents-alert" role="alert">Could not load this agent’s task history. <Button size="sm" variant="outline" onClick={() => void tasksQuery.refetch()}>Try again</Button></p>}
            {tasksQuery.isLoading && <p className="personal-agents-empty" role="status">Loading saved tasks…</p>}
            {!tasksQuery.isLoading && !tasksQuery.isError && tasks.length === 0 && <p className="personal-agents-empty">No saved tasks for this agent yet.</p>}
            <ol className="personal-agent-task-list" aria-label={`${selectedAgent.name} saved task history`}>
              {tasks.map(task => <li key={task.id}>
                <article className="personal-agent-task-card">
                  <div className="personal-agent-task-meta"><span className={`personal-agent-task-state ${task.state}`}>{task.state}</span><time dateTime={task.updatedAt}>{readableDate(task.updatedAt)}</time></div>
                  <h3>{task.objective}</h3>
                  {task.personalAgentContextSnapshot && <details className="personal-agent-context">
                    <summary>Context used for this task</summary>
                    <dl>
                      <dt>Agent</dt><dd>{task.personalAgentContextSnapshot.name}</dd>
                      <dt>Goal</dt><dd>{task.personalAgentContextSnapshot.goal}</dd>
                      <dt>Personality</dt><dd>{task.personalAgentContextSnapshot.personality || 'None provided'}</dd>
                      <dt>Additional instructions</dt><dd>{task.personalAgentContextSnapshot.instructions || 'None provided'}</dd>
                      <dt>Privacy</dt><dd>{task.personalAgentContextSnapshot.privacy === 'local-only' ? 'Local only' : 'Cloud assisted'}</dd>
                    </dl>
                  </details>}
                  {task.evidence && <p>{task.evidence}</p>}
                  {onOpenTask && <PersonalAgentTaskLink task={task} onOpenTask={onOpenTask} />}
                  {task.state === 'queued' && selectedAgent.state === 'active' && <Button size="sm" disabled={runningTaskId !== null} onClick={() => void runTask(task)}>{runningTaskId === task.id ? 'Starting…' : 'Run this saved task'}</Button>}
                  {(task.state === 'queued' || task.state === 'running') && task.personalAgentContextSnapshot?.privacy === 'local-only' && selectedAgent.privacy === 'local-only' && selectedAgent.state === 'active' && <label className="personal-agent-task-background">
                    <input type="checkbox" checked={task.personalAgentBackgroundAllowed === true}
                      onChange={event => backgroundTaskMutation.mutate({ agentId: selectedAgent.id, taskId: task.id, allowed: event.currentTarget.checked })}
                      disabled={!client || backgroundTaskMutation.isPending} />
                    <span>Allow ECHA to work on this task in the background</span>
                  </label>}
                  {runningTaskId === task.id && <p role="status" aria-live="polite">Starting this task with the selected local or cloud-assisted route…</p>}
                </article>
              </li>)}
            </ol>
          </section>

          <section className="personal-agents-panel" aria-labelledby="agent-schedule-title">
            <div className="personal-agents-panel-heading"><div><p className="personal-agents-eyebrow">SCHEDULES</p><h2 id="agent-schedule-title">Plan a task</h2></div>
              <span className="personal-agents-count">{schedules.filter(item => item.state === 'scheduled').length} upcoming</span></div>
            <p className="personal-agent-task-intro">Plan a one-time or repeating task. ECHA uses the wall-clock time in your chosen IANA time zone and keeps the schedule visible here.</p>
            {selectedAgent.state === 'active' ? <form className="personal-agent-task-form personal-agent-schedule-form" onSubmit={event => void createSchedule(event)}>
              <label htmlFor="personal-agent-schedule-objective">What should {selectedAgent.name} do?</label>
              <textarea id="personal-agent-schedule-objective" value={scheduleObjective} maxLength={10_000}
                onChange={event => setScheduleObjective(event.target.value)} placeholder="Describe one concrete task" required disabled={createScheduleMutation.isPending} />
              <div className="personal-agent-schedule-fields">
                <div><label htmlFor="personal-agent-schedule-time">Date and time</label>
                  <Input id="personal-agent-schedule-time" type="datetime-local" value={scheduleLocalDateTime} required
                    onChange={event => { setScheduleLocalDateTime(event.target.value); createScheduleKey.current = null; }} disabled={createScheduleMutation.isPending} /></div>
                <div><label htmlFor="personal-agent-schedule-zone">IANA time zone</label>
                  <Input id="personal-agent-schedule-zone" list="personal-agent-time-zone-options" value={scheduleTimeZone}
                    onChange={event => { setScheduleTimeZone(event.target.value); createScheduleKey.current = null; }} required aria-describedby="personal-agent-timezone-note" />
                  <datalist id="personal-agent-time-zone-options">{[...new Set([browserTimeZone(), ...commonTimeZones])].map(zone => <option key={zone} value={zone} />)}</datalist></div>
              </div>
              <div className="personal-agent-schedule-fields">
                <div><label htmlFor="personal-agent-schedule-frequency">Repeat</label>
                  <select id="personal-agent-schedule-frequency" value={scheduleFrequency}
                    onChange={event => { setScheduleFrequency(event.target.value as 'once' | 'daily' | 'weekly'); createScheduleKey.current = null; }}
                    disabled={createScheduleMutation.isPending}>
                    <option value="once">Once</option><option value="daily">Every day</option><option value="weekly">Weekly</option>
                  </select></div>
              </div>
              {scheduleFrequency === 'weekly' && <p className="personal-agent-schedule-note">The first run is on the first selected weekday on or after the date above. Weekdays use Monday through Sunday.</p>}
              {scheduleFrequency === 'weekly' && <fieldset className="personal-agent-weekdays" disabled={createScheduleMutation.isPending}>
                <legend>Repeat on</legend>
                <div className="personal-agent-weekday-options">
                  {isoWeekdays.map(day => <label key={day.value}>
                    <input type="checkbox" checked={scheduleWeekdays.includes(day.value)}
                      onChange={event => {
                        const checked = event.currentTarget.checked;
                        setScheduleWeekdays(current => checked
                          ? [...current, day.value].sort((a, b) => a - b)
                          : current.filter(value => value !== day.value));
                        createScheduleKey.current = null;
                      }} />
                    <span aria-hidden="true">{day.short}</span><span className="sr-only">{day.label}</span>
                  </label>)}
                </div>
                {scheduleWeekdays.length === 0 && <small role="status">Choose at least one day of the week.</small>}
              </fieldset>}
              <p id="personal-agent-timezone-note" className="personal-agent-schedule-note">The browser time zone is prefilled; you can change it to any valid IANA zone. A spring-forward time gap skips that recurring occurrence and continues to the next matching date. Fall-back repeated times follow your earlier/later choice.</p>
              <div className="personal-agent-schedule-fields">
                <div><label htmlFor="personal-agent-schedule-overlap">If this time occurs twice</label>
                  <select id="personal-agent-schedule-overlap" value={scheduleDisambiguation} onChange={event => { setScheduleDisambiguation(event.target.value as '' | 'earlier' | 'later'); createScheduleKey.current = null; }} disabled={createScheduleMutation.isPending} aria-describedby={scheduleFrequency === 'once' ? undefined : 'personal-agent-overlap-note'}>
                    <option value="">{scheduleFrequency === 'once' ? 'Ask only if needed' : 'Choose earlier or later'}</option><option value="earlier">Use the earlier time</option><option value="later">Use the later time</option>
                  </select></div>
                <div><label htmlFor="personal-agent-schedule-misfire">If ECHA is offline at that time</label>
                  <select id="personal-agent-schedule-misfire" value={scheduleMisfirePolicy} onChange={event => { setScheduleMisfirePolicy(event.target.value as 'run_once' | 'skip'); createScheduleKey.current = null; }} disabled={createScheduleMutation.isPending}>
                    <option value="run_once">Run one overdue occurrence when ECHA returns</option><option value="skip">Skip an occurrence more than one minute late</option>
                  </select></div>
              </div>
              {scheduleFrequency !== 'once' && <p id="personal-agent-overlap-note" className="personal-agent-schedule-note">Choose how ECHA resolves repeated local times at fall-back transitions. Spring-forward gaps are recorded as skipped occurrences; no substitute time is invented.</p>}
              <label className="personal-agent-task-background personal-agent-schedule-consent">
                <input type="checkbox" checked={scheduleBackgroundAllowed} onChange={event => setScheduleBackgroundAllowed(event.currentTarget.checked)}
                  disabled={createScheduleMutation.isPending || selectedAgent.privacy !== 'local-only'} />
                <span>Allow this task to run unattended using local models</span>
              </label>
              {selectedAgent.privacy !== 'local-only' && <p className="personal-agent-schedule-note">This agent uses cloud-assisted routing, so unattended background work is unavailable.</p>}
              <p className="personal-agent-schedule-note">ECHA must be running with the Background agent enabled above before a due schedule is picked up. Without the separate permission above, it will only add a queued task and will not run it unattended. If ECHA misses several dates, it catches up with at most one task and does not create a backlog burst.</p>
              <div><small>{scheduleFrequency === 'once' ? 'Creates one queued task at the selected time.' : scheduleFrequency === 'daily' ? 'Repeats every calendar day in the selected time zone.' : 'Repeats on the selected weekdays in the selected time zone.'}</small>
                <Button type="submit" disabled={!projectId || !scheduleObjective.trim() || !scheduleLocalDateTime || !scheduleTimeZone.trim() ||
                  (scheduleFrequency !== 'once' && !scheduleDisambiguation) || (scheduleFrequency === 'weekly' && scheduleWeekdays.length === 0) || createScheduleMutation.isPending}>
                  {createScheduleMutation.isPending ? 'Saving…' : 'Schedule task'}
                </Button></div>
            </form> : <p className="personal-agents-notice" role="status">Resume this agent to create a schedule. Existing schedules remain saved.</p>}
            {schedulesQuery.isError && <p className="personal-agents-alert" role="alert">Could not load schedules. <Button size="sm" variant="outline" onClick={() => void schedulesQuery.refetch()}>Try again</Button></p>}
            <Button type="button" size="sm" variant="outline" disabled={schedulesQuery.isFetching}
              onClick={() => void schedulesQuery.refetch()}>Refresh schedules</Button>
            {schedulesQuery.isLoading && <p className="personal-agents-empty" role="status">Loading schedules…</p>}
            {!schedulesQuery.isLoading && !schedulesQuery.isError && schedules.length === 0 && <p className="personal-agents-empty">No scheduled tasks yet.</p>}
            <ol className="personal-agent-schedule-list" aria-label={`${selectedAgent.name} schedules`}>
              {schedules.map(schedule => <li key={schedule.id} data-schedule-id={schedule.id}>
                <article className="personal-agent-schedule-card">
                  <div className="personal-agent-task-meta"><span className={`personal-agent-schedule-state ${schedule.state}`}>{scheduleStateLabel(schedule)}</span>
                    <time dateTime={schedule.dueAt}>{readableScheduleDate(schedule.dueAt, schedule.timeZone)} · {schedule.timeZone}</time></div>
                  <p className="personal-agent-schedule-recurrence">{recurrenceLabel(schedule.recurrence)}{schedule.recurrence ? ` · Next occurrence ${schedule.occurrenceIndex + 1}` : ''}</p>
                  <h3 tabIndex={-1}>{schedule.objective}</h3>
                  <p>{schedule.backgroundAllowed ? 'Unattended local run authorized' : 'Will be queued; unattended run is not authorized'} · {schedule.misfirePolicy === 'run_once' ? 'Runs one overdue occurrence after ECHA returns' : 'Overdue occurrences more than one minute late are skipped'}</p>
                  {schedule.recurrence && <p>{schedule.occurrenceCount} occurrence{schedule.occurrenceCount === 1 ? '' : 's'} recorded, including skipped clock changes and coalesced dates. {schedule.lastTaskId ? `Most recent task: ${tasks.find(task => task.id === schedule.lastTaskId)?.objective ?? 'available in task history'}.` : 'No occurrence has created a task yet.'}</p>}
                  {schedule.lastTaskId && onOpenTask && <Button type="button" size="sm" variant="outline"
                    aria-label={`Open most recent task for ${schedule.objective}`} onClick={() => onOpenTask(schedule.lastTaskId!)}>Open most recent task</Button>}
                  <PersonalAgentScheduleHistory client={client} projectId={selectedAgent.projectId} agentId={selectedAgent.id}
                    scheduleId={schedule.id} timeZone={schedule.timeZone} onOpenTask={onOpenTask} />
                  {schedule.state === 'scheduled' && <PersonalAgentStopControl key={schedule.id} kind="schedule" name={schedule.objective}
                    pending={disableScheduleMutation.isPending} onConfirm={async () => {
                      try { await disableScheduleMutation.mutateAsync({ agentId: selectedAgent.id, scheduleId: schedule.id }); return true; }
                      catch { return false; }
                    }} />}
                </article>
              </li>)}
            </ol>
          </section>
          <section className="personal-agents-panel" aria-labelledby="agent-trigger-title">
            <div className="personal-agents-panel-heading"><div><p className="personal-agents-eyebrow">PROJECT ACTIVITY</p><h2 id="agent-trigger-title">Event triggers</h2></div>
              <span className="personal-agents-count">{eventTriggers.filter(trigger => trigger.state === 'enabled').length} active</span></div>
            <p className="personal-agent-task-intro">Choose a project task event for this agent to watch. New triggers start from now and ignore older activity. They monitor only this project’s task state changes.</p>
            {selectedAgent.state === 'active' ? <form className="personal-agent-task-form personal-agent-trigger-form" onSubmit={event => void createEventTrigger(event)}>
              <div className="personal-agent-schedule-fields personal-agent-trigger-fields">
                <div><label htmlFor="personal-agent-trigger-event">When a task</label>
                  <select id="personal-agent-trigger-event" value={triggerEventType} onChange={event => { setTriggerEventType(event.target.value as 'task.failed' | 'task.blocked'); createEventTriggerKey.current = null; }} disabled={createEventTriggerMutation.isPending}>
                    <option value="task.failed">Fails</option><option value="task.blocked">Needs attention</option>
                  </select></div>
              </div>
              <label htmlFor="personal-agent-trigger-objective">What should {selectedAgent.name} do?</label>
              <textarea id="personal-agent-trigger-objective" value={triggerObjective} maxLength={8_000}
                onChange={event => { setTriggerObjective(event.target.value); createEventTriggerKey.current = null; }}
                placeholder="For example, review the failed task and prepare a recovery recommendation" required disabled={createEventTriggerMutation.isPending} />
              <label className="personal-agent-task-background">
                <input type="checkbox" checked={triggerBackgroundAllowed} onChange={event => { setTriggerBackgroundAllowed(event.currentTarget.checked); createEventTriggerKey.current = null; }}
                  disabled={createEventTriggerMutation.isPending || selectedAgent.privacy !== 'local-only'} />
                <span>Allow matching tasks to run unattended using local models</span>
              </label>
              {selectedAgent.privacy !== 'local-only' && <p className="personal-agent-schedule-note">This agent uses cloud-assisted routing, so triggered tasks stay queued for you to review and start.</p>}
              <label className="personal-agent-task-background">
                <input type="checkbox" checked={triggerNotificationsEnabled} onChange={event => { setTriggerNotificationsEnabled(event.currentTarget.checked); createEventTriggerKey.current = null; }} disabled={createEventTriggerMutation.isPending} />
                <span>Show an in-app notification when ECHA creates the follow-up task</span>
              </label>
              <label className="personal-agent-task-background">
                <input type="checkbox" checked={triggerQuietHoursEnabled} onChange={event => { setTriggerQuietHoursEnabled(event.currentTarget.checked); createEventTriggerKey.current = null; }}
                  disabled={!triggerNotificationsEnabled || createEventTriggerMutation.isPending} />
                <span>Respect quiet hours</span>
              </label>
              {triggerQuietHoursEnabled && triggerNotificationsEnabled && <div className="personal-agent-schedule-fields personal-agent-quiet-hours-fields">
                <div><label htmlFor="personal-agent-trigger-quiet-start">Quiet hours begin</label>
                  <Input id="personal-agent-trigger-quiet-start" type="time" value={triggerQuietHoursStart}
                    onChange={event => { setTriggerQuietHoursStart(event.target.value); createEventTriggerKey.current = null; }} disabled={createEventTriggerMutation.isPending} /></div>
                <div><label htmlFor="personal-agent-trigger-quiet-end">Quiet hours end</label>
                  <Input id="personal-agent-trigger-quiet-end" type="time" value={triggerQuietHoursEnd}
                    onChange={event => { setTriggerQuietHoursEnd(event.target.value); createEventTriggerKey.current = null; }} disabled={createEventTriggerMutation.isPending} /></div>
                <div><label htmlFor="personal-agent-trigger-time-zone">IANA time zone</label>
                  <Input id="personal-agent-trigger-time-zone" list="personal-agent-trigger-time-zone-options" value={triggerTimeZone}
                    onChange={event => { setTriggerTimeZone(event.target.value); createEventTriggerKey.current = null; }} disabled={createEventTriggerMutation.isPending} />
                  <datalist id="personal-agent-trigger-time-zone-options">{[...new Set([browserTimeZone(), ...commonTimeZones])].map(zone => <option key={zone} value={zone} />)}</datalist></div>
              </div>}
              <p className="personal-agent-schedule-note">The Background agent above must be enabled for ECHA to detect project events. Unattended runs also need the separate permission above; otherwise, follow-up tasks stay queued in this agent’s history.</p>
              <Button type="submit" disabled={!projectId || !triggerObjective.trim() || createEventTriggerMutation.isPending}>
                {createEventTriggerMutation.isPending ? 'Saving…' : 'Add event trigger'}
              </Button>
            </form> : <p className="personal-agents-notice" role="status">Resume this agent to add an event trigger. Existing triggers remain saved.</p>}
            {eventTriggersQuery.isError && <p className="personal-agents-alert" role="alert">Could not load event triggers. <Button size="sm" variant="outline" onClick={() => void eventTriggersQuery.refetch()}>Try again</Button></p>}
            <Button type="button" size="sm" variant="outline" disabled={eventTriggersQuery.isFetching}
              onClick={() => void eventTriggersQuery.refetch()}>Refresh event triggers</Button>
            {eventTriggersQuery.isLoading && <p className="personal-agents-empty" role="status">Loading event triggers…</p>}
            {!eventTriggersQuery.isLoading && !eventTriggersQuery.isError && eventTriggers.length === 0 && <p className="personal-agents-empty">No event triggers yet.</p>}
            <ol className="personal-agent-schedule-list" aria-label={`${selectedAgent.name} event triggers`}>
              {eventTriggers.map(trigger => <li key={trigger.id}>
                <article className="personal-agent-schedule-card">
                  <div className="personal-agent-task-meta"><span className={`personal-agent-schedule-state ${trigger.state === 'enabled' ? 'scheduled' : 'disabled'}`}>{eventTriggerStateLabel(trigger)}</span>
                    <time dateTime={trigger.createdAt}>Created {readableDate(trigger.createdAt)}</time></div>
                  <h3 tabIndex={-1}>When a task {trigger.eventType === 'task.failed' ? 'fails' : 'needs attention'}</h3>
                  <p>{trigger.objective}</p>
                  <p>{trigger.backgroundAllowed ? 'Unattended local task allowed' : 'New tasks stay queued'} · {trigger.notificationsEnabled ? 'In-app notification on' : 'Notifications off'}
                    {trigger.quietHours ? ` · Quiet ${trigger.quietHours.start}–${trigger.quietHours.end} (${trigger.quietHours.timeZone})` : ''}</p>
                  <PersonalAgentTriggerHistory client={client} projectId={selectedAgent.projectId} agentId={selectedAgent.id}
                    triggerId={trigger.id} onOpenTask={onOpenTask} />
                  {trigger.state === 'enabled' && <PersonalAgentTriggerNotifications client={client} trigger={trigger} />}
                  {trigger.state === 'enabled' && <PersonalAgentStopControl key={trigger.id} kind="trigger"
                    name={`${trigger.eventType === 'task.failed' ? 'task failure' : 'task needs attention'} · ${trigger.objective}`} pending={revokeEventTriggerMutation.isPending}
                    onConfirm={async () => {
                      try { await revokeEventTriggerMutation.mutateAsync({ agentId: selectedAgent.id, triggerId: trigger.id }); return true; }
                      catch { return false; }
                    }} />}
                </article>
              </li>)}
            </ol>
          </section>
        </> : <section className="personal-agents-panel personal-agent-empty-profile" aria-labelledby="agent-empty-title">
          <span className="personal-agent-empty-icon" aria-hidden="true"><Bot /></span><p className="personal-agents-eyebrow">A DISTINCT IDENTITY FOR EACH RESPONSIBILITY</p>
          <h2 id="agent-empty-title">Give ECHA a goal to keep in view</h2>
          <p>Create one or more agents. Their goals and task records remain separate within this project.</p>
        </section>}
      </div>
    </div>
  </section>;
}
