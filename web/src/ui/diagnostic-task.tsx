import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, type createApi, type Task } from '../api';
import { Button } from './button';
import { downloadDiagnosticJson } from './diagnostic-traces';
import { DiagnosticSpanEvents } from './diagnostic-span-events';

/** Task details are requested only for the selected project and task. */
export function DiagnosticTask({ client, projectId, tasks }: {
  client: ReturnType<typeof createApi> | null; projectId: string; tasks: Task[];
}) {
  const [selected, setSelected] = useState('');
  const [notice, setNotice] = useState('');
  const available = tasks.filter(task => task.projectId === projectId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 100);
  const active = available.some(task => task.id === selected) ? selected : '';
  const query = useQuery({ queryKey: ['projects', projectId, 'task-diagnostics', active],
    enabled: !!client && !!active, staleTime: 0, gcTime: 0, retry: false,
    queryFn: ({ signal }) => {
      if (!client || !active) throw new Error('ECHA_TASK_NOT_READY');
      return client.taskDiagnostics(projectId, active, signal);
    }
  });
  return <section aria-labelledby="diagnostic-task-heading">
    <h4 id="diagnostic-task-heading">Task diagnostics</h4>
    <p className="help-text">Inspect retained timing events for a task in this project. Only explicitly selected task runs and reviews are correlated.</p>
    {available.length === 0 ? <p>No tasks in this project.</p> : <>
      <label htmlFor="diagnostic-task-select">Task</label>{' '}
      <select id="diagnostic-task-select" value={active} onChange={event => { setSelected(event.target.value); setNotice(''); }}>
        <option value="">Select a task</option>
        {available.map(task => <option key={task.id} value={task.id}>{task.objective.slice(0, 100)} · {task.state}</option>)}
      </select>
      {tasks.filter(task => task.projectId === projectId).length > 100 && <p className="help-text">Showing the 100 most recently updated tasks.</p>}
    </>}
    {active && query.isLoading && <p role="status">Loading task diagnostics…</p>}
    {active && query.isError && <div role="alert">{query.error instanceof ApiError && query.error.status === 404
      ? 'No diagnostics are retained for this task.' : 'Could not load task diagnostics.'}{' '}
      <Button variant="outline" onClick={() => void query.refetch()}>Retry task diagnostics</Button></div>}
    {active && query.data && !query.isError && <>
      {query.data.possiblyIncomplete && <p role="status">Some local events may have been dropped.</p>}
      <DiagnosticSpanEvents events={query.data.events} label="Task diagnostic events" showTrace />
      <Button variant="outline" disabled={query.isFetching} onClick={async () => {
        try {
          const result = await query.refetch();
          if (result.isError || !result.data) throw new Error('TASK_DIAGNOSTICS_UNAVAILABLE');
          downloadDiagnosticJson(result.data, 'echa-task-diagnostics.json'); setNotice('Task diagnostics download started.');
        } catch { setNotice('Could not download task diagnostics.'); }
      }}>Download task diagnostics JSON</Button>
    </>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
