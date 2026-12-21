import { useRef } from 'react';
import { ListFilter, Search } from 'lucide-react';
import { Button } from './button';
import { Input } from './input';

export type TaskFilter = 'all' | 'active' | 'paused' | 'review' | 'finished';
export type TaskSort = 'updated-desc' | 'updated-asc' | 'title';

/** Keep keyboard focus on a persistent control when clearing filters removes the clear button. */
export function TaskFilters({ search, filter, onSearch, onFilter, onClear, sort, onSort }: {
  search: string; filter: TaskFilter; onSearch(value: string): void; onFilter(value: TaskFilter): void; onClear(): void;
  sort?: TaskSort; onSort?: (value: TaskSort) => void;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  const applied = filter !== 'all' || Boolean(search.trim()) || Boolean(sort && sort !== 'updated-desc');
  return <div className="tasks-toolbar">
    <label className="tasks-search" htmlFor="task-search"><Search aria-hidden="true" />
      <span className="sr-only">Search tasks</span><Input ref={searchRef} id="task-search" type="search" value={search}
        onChange={event => onSearch(event.target.value)} placeholder="Find by task name or ID" />
    </label>
    {sort && onSort && <label className="tasks-filter"><span className="sr-only">Sort tasks</span>
      <select value={sort} onChange={event => onSort(event.target.value as TaskSort)}>
        <option value="updated-desc">Recently updated</option><option value="updated-asc">Oldest updated</option>
        <option value="title">Task name</option>
      </select>
    </label>}
    <label className="tasks-filter"><ListFilter aria-hidden="true" /><span className="sr-only">Filter tasks</span>
      <select value={filter} onChange={event => onFilter(event.target.value as TaskFilter)}>
        <option value="all">All tasks</option><option value="active">In progress</option><option value="paused">Paused</option>
        <option value="review">Needs review</option><option value="finished">Finished</option>
      </select>
    </label>
    {applied && <Button type="button" variant="outline" size="sm" onClick={() => {
      searchRef.current?.focus();
      onClear();
    }}>Reset search, filters and sort</Button>}
  </div>;
}
