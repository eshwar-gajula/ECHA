import type { Task } from '../api';
import { Button } from './button';

/** Open the saved task in the Tasks workspace, where its review is recorded. */
export function PersonalAgentTaskLink({ task, onOpenTask }: {
  task: Pick<Task, 'id' | 'objective' | 'state'>;
  onOpenTask: (taskId: string) => void;
}) {
  const label = task.state === 'verifying' ? 'Review report' : 'Open task';
  return <Button size="sm" variant="outline" aria-label={`${label}: ${task.objective}`}
    onClick={() => onOpenTask(task.id)}>{label}</Button>;
}
