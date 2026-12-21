import { useState } from 'react';
import { Button } from './button';

/** Consent belongs to one queued task and one workspace. Mount with a scope key. */
export function TaskIsolatedTestConsent({ taskId, workspaceRoot, disabled, onRun }: {
  taskId: string; workspaceRoot?: string; disabled: boolean; onRun: (taskId: string) => void | boolean | Promise<void | boolean>;
}) {
  const [consent, setConsent] = useState(false);
  return <section className="tasks-browser-access" aria-labelledby="task-isolated-tests-title">
    <h3 id="task-isolated-tests-title">Autonomous isolated tests</h3>
    <p>Authorize this task to run saved Node tests in a temporary Docker container. Network access is disabled, no host folders are mounted, and the runner is limited to 1 CPU, 512 MiB of memory and 64 processes. The run has a 60-second limit. ECHA uses a local model.</p>
    {workspaceRoot ? <>
      <p>Workspace <code>{workspaceRoot}</code></p>
      <label><input type="checkbox" checked={consent} disabled={disabled} onChange={event => setConsent(event.currentTarget.checked)} />
        {' '}I authorize isolated test execution for this task and workspace.</label>
      <Button type="button" variant="outline" disabled={disabled || !consent} onClick={() => {
        if (!consent || disabled) return;
        setConsent(false); void onRun(taskId);
      }}>Run with isolated tests</Button>
    </> : <p role="status">Configure the workspace folder in settings before authorizing isolated tests.</p>}
  </section>;
}
