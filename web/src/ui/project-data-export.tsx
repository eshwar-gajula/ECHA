import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { ApiError, type createApi, type WorkspaceExportSection } from '../api';
import { Button } from './button';

const workspaceSections: Array<{ id: WorkspaceExportSection; label: string }> = [
  { id: 'instructions', label: 'Instruction status' }, { id: 'conversations', label: 'Conversation summaries' },
  { id: 'artifacts', label: 'Artifact metadata' }, { id: 'personalAgents', label: 'Personal agent metadata' }, { id: 'personalAgentMemory', label: 'Agent memory metadata' },
  { id: 'imageAssets', label: 'Saved image metadata' },
  { id: 'tasks', label: 'Task status' }, { id: 'memories', label: 'Memory metadata' }, { id: 'knowledge', label: 'Indexed source metadata' },
  { id: 'settings', label: 'Project settings' }, { id: 'history', label: 'Activity history metadata' }, { id: 'attachments', label: 'Conversation file metadata' }
];

function WorkspaceMetadataExport({ client, projectId }: { client: ReturnType<typeof createApi> | null; projectId: string }) {
  const [sections, setSections] = useState<WorkspaceExportSection[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); }, []);
  async function download() {
    if (!client || !sections.length || pending.current) return;
    const controller = new AbortController(); pending.current = controller;
    setBusy(true); setStatus('Preparing workspace metadata…'); setError('');
    try {
      const { blob, fileName } = await client.exportProjectWorkspace(projectId, sections, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = fileName; link.hidden = true; document.body.appendChild(link);
      try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
      setStatus('Workspace metadata download started.');
    } catch (problem) {
      if (controller.signal.aborted) return;
      setStatus(''); setError(problem instanceof ApiError && problem.status === 413 ? 'The selected metadata exceeds the export size limit.' :
        problem instanceof ApiError && problem.status === 401 ? 'Your local ECHA session expired. Reconnect to continue.' : 'Could not export workspace metadata. Try again.');
    } finally { if (pending.current === controller) pending.current = null; if (!controller.signal.aborted) setBusy(false); }
  }
  return <div className="mt-5 space-y-3 border-t border-border pt-4">
    <fieldset disabled={busy} className="space-y-2">
      <legend className="font-semibold">Workspace metadata</legend>
      <p className="text-sm text-muted-foreground">Select the metadata to include. Message, file, artifact, instruction, task objective, memory and agent profile text are excluded. Names, paths and model identifiers may contain personal information.</p>
      {workspaceSections.map(({ id, label }) => <label key={id} className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={sections.includes(id)} onChange={event => {
          const checked = event.currentTarget.checked;
          setSections(current => checked ? [...current, id] : current.filter(item => item !== id));
        }} />{label}
      </label>)}
    </fieldset>
    <Button variant="outline" onClick={() => void download()} disabled={!client || busy || !sections.length} aria-busy={busy}>
      <Download aria-hidden="true" />{busy ? 'Preparing metadata…' : 'Download workspace metadata'}
    </Button>
    {status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
  </div>;
}

export function ProjectDataExport({ client, projectId }: {
  client: ReturnType<typeof createApi> | null; projectId: string;
}) {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => () => { pending.current?.abort(); }, []);

  async function download() {
    if (!client || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setStatus('Preparing project export…'); setError('');
    try {
      const { blob, fileName } = await client.exportProject(projectId, controller.signal);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = fileName; link.hidden = true;
      document.body.appendChild(link);
      try { link.click(); } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
      setStatus('Project export download started.');
    } catch (problem) {
      if (controller.signal.aborted) return;
      setStatus('');
      setError(problem instanceof ApiError && problem.status === 413
        ? 'This project exceeds the export size limit.'
        : problem instanceof ApiError && problem.status === 401
          ? 'Your local ECHA session expired. Reconnect to continue.'
          : 'Could not export this project. Check the connection and try again.');
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="project-privacy" aria-labelledby="project-data-export-title">
    <div className="project-privacy-heading"><div><p className="projects-eyebrow">DATA CONTROLS</p>
      <h3 id="project-data-export-title">Export project data</h3>
      <p>Download project instructions, conversations, branch links, citations, feedback, memories, tasks, personal agent profiles and memory notes, schedules, triggers, execution summaries, settings, artifact versions, attachment metadata, activity summaries, indexed source metadata and saved image data as JSON.</p>
      <p>Trash, temporary chats, attachment files, absolute workspace paths, background execution grants and operational credentials are excluded. An export containing the local session credential is blocked.</p>
      <p>The file is unencrypted. Its contents may include sensitive information you entered. Store it securely.</p>
    </div></div>
    <Button variant="outline" onClick={() => void download()} disabled={!client || busy} aria-busy={busy}>
      <Download aria-hidden="true" />{busy ? 'Preparing export…' : 'Download project JSON'}
    </Button>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    <WorkspaceMetadataExport client={client} projectId={projectId} />
  </section>;
}
