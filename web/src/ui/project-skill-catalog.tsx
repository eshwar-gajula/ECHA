import * as React from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen } from 'lucide-react';
import { ApiError, type createApi } from '../api';
import { Button } from './button';

type CatalogProps = { client: ReturnType<typeof createApi> | null; projectId: string };

/** Reset unsaved source and review state when the selected project changes. */
export function ProjectSkillCatalog(props: CatalogProps) {
  return <ProjectSkillCatalogContent key={props.projectId} {...props} />;
}

function ProjectSkillCatalogContent({ client, projectId }: CatalogProps) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = React.useState('');
  const [workspace, setWorkspace] = React.useState<string | undefined>();
  const [requested, setRequested] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [source, setSource] = React.useState<{ name: string; content: string; sha256: string; workspaceRoot: string; workspaceFingerprint: string } | null>(null);
  const [content, setContent] = React.useState('');
  const [review, setReview] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [newName, setNewName] = React.useState('');
  const [newContent, setNewContent] = React.useState('');
  const [createReview, setCreateReview] = React.useState(false);
  const [reviewedWorkspace, setReviewedWorkspace] = React.useState<{ workspaceRoot: string; fingerprint: string } | null>(null);
  const [createNotice, setCreateNotice] = React.useState('');
  const binding = useQuery({ queryKey: ['project-skill-binding', projectId], enabled: !!client && creating,
    queryFn: ({ signal }) => {
      if (!client) throw new Error('SKILL_SOURCE_UNAVAILABLE');
      return client.projectSkillAuthoringWorkspace(projectId, signal);
    }, staleTime: 0, retry: false });
  const create = useMutation({ mutationFn: () => {
    if (!client || !reviewedWorkspace) throw new Error('SKILL_WORKSPACE_NOT_BOUND');
    return client.createProjectSkillSource(projectId, newName, newContent, reviewedWorkspace.fingerprint);
  }, onSuccess: result => {
    setCreating(false); setCreateReview(false); setReviewedWorkspace(null); setNewName(''); setNewContent('');
    setCreateNotice(`Created ${result.name}. Reload the catalog to inspect the new skill.`);
    void queryClient.invalidateQueries({ queryKey: ['project-skill-catalog', projectId] });
  }, onError: error => {
    setCreateReview(false); setReviewedWorkspace(null);
    if (error instanceof ApiError && error.code === 'SKILL_WORKSPACE_CONFLICT') void binding.refetch();
    setCreateNotice(error instanceof ApiError && error.code === 'SKILL_WORKSPACE_CONFLICT'
      ? 'The bound workspace changed. Review the updated destination before creating the skill.'
      : error instanceof ApiError && error.status === 409
      ? 'Creation was not confirmed. The file may already exist or the workspace may have changed. Inspect the catalog and workspace before trying again.'
      : error instanceof ApiError && error.status === 400
        ? 'Check the skill name and SKILL.md metadata and remove any secrets before trying again.'
        : 'Could not confirm creation. Check the bound workspace and its permissions before trying again.');
  } });
  const validNewName = /^[a-z0-9][a-z0-9-]{0,63}$/u.test(newName);
  const sourceQuery = useQuery({ queryKey: ['project-skill-source', projectId, editing], enabled: !!client && !!editing,
    queryFn: ({ signal }) => {
      if (!client || !editing) throw new Error('SKILL_SOURCE_UNAVAILABLE');
      return client.projectSkillSource(projectId, editing, signal);
    }, staleTime: 0 });
  const save = useMutation({ mutationFn: () => {
    if (!client || !source) throw new Error('SKILL_SOURCE_UNAVAILABLE');
    return client.saveProjectSkillSource(projectId, source.name, source.sha256, content, source.workspaceFingerprint);
  }, onSuccess: () => {
    setEditing(null); setSource(null); setReview(false); setNotice('Skill saved.');
    void queryClient.invalidateQueries({ queryKey: ['project-skill-source', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['project-skill-catalog', projectId] });
  }, onError: error => { setNotice(error instanceof ApiError && error.code === 'SKILL_WORKSPACE_CONFLICT'
    ? 'The workspace changed. Reload the source and review the new destination before saving.' : error instanceof ApiError && error.status === 409
    ? 'This skill changed. Reload it before reviewing another edit.' : 'Could not save the skill. Check the content and workspace permissions.'); setReview(false); } });
  function beginEdit(name: string) {
    setNotice(''); setSource(null); setReview(false); setEditing(name);
    void queryClient.invalidateQueries({ queryKey: ['project-skill-source', projectId, name], exact: true });
  }
  function useLoadedSource() {
    if (!sourceQuery.data) return;
    setSource(sourceQuery.data); setContent(sourceQuery.data.content); setNotice(''); setReview(false);
  }
  const catalog = useQuery({
    queryKey: ['project-skill-catalog', projectId, workspace ?? ''], enabled: !!client && requested,
    queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.projectSkillCatalog(projectId, workspace, signal);
    }, staleTime: 0
  });
  function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = draft.trim() || undefined;
    if (requested && next === workspace) void catalog.refetch();
    else { setWorkspace(next); setRequested(true); }
  }
  return <section className="project-contents" aria-labelledby="project-skills-title">
    <header className="project-contents-heading"><div><p className="projects-eyebrow">SKILLS</p>
      <h3 id="project-skills-title"><BookOpen aria-hidden="true" size={18} /> Skill catalog</h3>
      <p>Inspect available skill metadata for this project. Instructions and resources are loaded only for a selected task.</p></div></header>
    {!creating && <Button variant="outline" disabled={!client || save.isPending} onClick={() => {
      setCreateNotice(''); setEditing(null); setSource(null); setReview(false); setCreating(true);
    }}>Create project skill</Button>}
    {creating && <section aria-labelledby="new-skill-title">
      <h4 id="new-skill-title">Create project skill</h4>
      {binding.isLoading && <p role="status">Checking the bound workspace…</p>}
      {binding.isError && <p role="alert">{binding.error instanceof ApiError && binding.error.code === 'SKILL_WORKSPACE_NOT_BOUND'
        ? 'Bind a workspace in project knowledge first.' : 'Could not check the project workspace.'} <Button variant="outline" onClick={() => void binding.refetch()}>Retry</Button></p>}
      {!binding.isLoading && !binding.isError && !binding.data?.workspaceRoot && <p role="status">Bind a workspace in project knowledge first.</p>}
      {binding.data?.workspaceRoot && <>
        <p>Creates .echa/skills/name/SKILL.md in the bound workspace, including missing skill folders. Existing files are never overwritten.</p>
        <p>Bound workspace <code>{createReview ? reviewedWorkspace?.workspaceRoot : binding.data.workspaceRoot}</code></p>
        <label htmlFor="new-skill-name">Skill name</label>
        <input id="new-skill-name" value={newName} maxLength={64} disabled={createReview || create.isPending}
          onChange={event => { setNewName(event.target.value); setCreateNotice(''); }} aria-describedby="new-skill-name-help" />
        <p id="new-skill-name-help">Use lowercase letters, numbers and hyphens. Start with a letter or number.</p>
        <label htmlFor="new-skill-content">New SKILL.md content</label>
        <textarea id="new-skill-content" value={newContent} maxLength={65_536} disabled={createReview || create.isPending}
          onChange={event => { setNewContent(event.target.value); setCreateNotice(''); }} />
        <p>Include front matter with name, description and version, followed by instructions. Do not include credentials.</p>
        {createReview ? <div role="group" aria-label="Confirm new skill">
          <p>Review the name and full content above. Confirm to create the file in the bound workspace.</p>
          <Button disabled={create.isPending} onClick={() => create.mutate()}>{create.isPending ? 'Creating…' : 'Confirm create'}</Button>
          <Button variant="outline" disabled={create.isPending} onClick={() => { setCreateReview(false); setReviewedWorkspace(null); }}>Back to editing</Button>
        </div> : <Button disabled={!validNewName || !newContent.trim() || create.isPending || binding.isFetching} onClick={() => {
          if (!binding.data || binding.isFetching) return;
          setReviewedWorkspace(binding.data); setCreateReview(true);
        }}>Review new skill</Button>}
      </>}
      <Button variant="outline" disabled={create.isPending} onClick={() => {
        setCreating(false); setCreateReview(false); setReviewedWorkspace(null); setNewName(''); setNewContent(''); setCreateNotice('');
      }}>Cancel creation</Button>
    </section>}
    {createNotice && <p role="status">{createNotice}</p>}
    <form className="projects-create" onSubmit={load}>
      <div><label htmlFor="skill-workspace-root">Workspace folder (optional)</label>
        <input id="skill-workspace-root" value={draft} maxLength={4096} onChange={event => setDraft(event.target.value)}
          placeholder="Folder within the authorized workspace root" autoComplete="off" /></div>
      <Button type="submit" disabled={!client || catalog.isFetching}> {catalog.isFetching ? 'Loading…' : 'Load catalog'} </Button>
    </form>
    {!requested && <p className="project-content-state">Load the catalog to view granted plugin skills and eligible local skills. Enter a folder to include project skills.</p>}
    {requested && catalog.isFetching && <p role="status">Loading skill metadata…</p>}
    {requested && catalog.isError && <div className="project-content-error"><p role="alert">Could not load skills. Check the authorized workspace folder and try again.</p>
      <Button variant="outline" size="sm" onClick={() => void catalog.refetch()}>Try again</Button></div>}
    {requested && !catalog.isFetching && !catalog.isError && catalog.data && (catalog.data.skills.length ?
      <ul aria-label="Available skills">{catalog.data.skills.map(skill => <li key={`${skill.scope}:${skill.sourceId}:${skill.name}`}>
        <strong>{skill.name}</strong> <span>{skill.version} · {skill.scope}{skill.scope === 'plugin' ? ` · ${skill.sourceId}` : ''}</span>
        {skill.scope === 'project' && skill.editable && <Button variant="outline" size="sm" disabled={save.isPending} onClick={() => beginEdit(skill.name)}>Edit {skill.name}</Button>}
      </li>)}</ul> : <p role="status">No eligible skills found for this scope.</p>)}
    {editing && <section aria-label={`Edit ${editing}`}>
      {!source && sourceQuery.isLoading && <p role="status">Loading skill source…</p>}
      {!source && sourceQuery.isError && <p role="alert">Skill source is unavailable. A project workspace must be bound and native workspace access enabled.</p>}
      {!source && !sourceQuery.isFetching && !sourceQuery.isError && sourceQuery.data && <Button onClick={useLoadedSource}>Open loaded source</Button>}
      {source && <><p>Bound workspace <code>{source.workspaceRoot}</code></p><label htmlFor="skill-source-editor">SKILL.md content</label>
        <textarea id="skill-source-editor" value={content} maxLength={65_536} disabled={review || save.isPending}
          onChange={event => { setContent(event.target.value); setNotice(''); }} />
        {review ? <div role="group" aria-label="Confirm skill changes"><p>Review the full replacement above. Saving requires the original file revision.</p>
          <details><summary>Original source</summary><pre>{source.content}</pre></details>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Confirm save'}</Button>
          <Button variant="outline" disabled={save.isPending} onClick={() => setReview(false)}>Back to editing</Button></div>
          : <Button disabled={content === source.content || !content.trim() || save.isPending} onClick={() => setReview(true)}>Review changes</Button>}
      </>}
      <Button variant="outline" disabled={save.isPending} onClick={() => { setEditing(null); setSource(null); setReview(false); setNotice(''); }}>Cancel editing</Button>
      {source && <Button variant="outline" disabled={save.isPending || sourceQuery.isFetching} onClick={async () => {
        const result = await sourceQuery.refetch();
        if (result.data && !result.isError) { setSource(result.data); setContent(result.data.content); setReview(false); setNotice('Latest source loaded.'); }
      }}>Reload latest source</Button>}
    </section>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
