import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type createApi, type Privacy } from '../api';
import { Button } from './button';
import { CloudProcessingDisclosure } from './cloud-processing-disclosure';

export function ProjectPrivacyControl({ client, projectId }: {
  client: ReturnType<typeof createApi> | null; projectId: string;
}) {
  const queryClient = useQueryClient();
  const queryKey = ['projects', projectId, 'privacy'] as const;
  const [notice, setNotice] = useState('');
  const [disclosureRevision, setDisclosureRevision] = useState<number | null>(null);
  const query = useQuery({
    queryKey, enabled: Boolean(client),
    queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.projectPrivacy(projectId, signal);
    }
  });
  const save = useMutation({
    mutationFn: ({ privacy, revision }: { privacy: Privacy; revision: number }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.saveProjectPrivacy(projectId, { privacy, revision });
    },
    onMutate: async () => {
      setNotice('');
      await queryClient.cancelQueries({ queryKey, exact: true });
    },
    onSuccess: policy => {
      queryClient.setQueryData(queryKey, policy);
      setNotice('Project privacy saved.');
    },
    onError: problem => {
      if (problem instanceof ApiError && problem.status === 409) {
        setNotice('Privacy changed elsewhere. Review the latest setting before saving.');
        void query.refetch();
      } else setNotice('Could not save project privacy. Try again.');
    }
  });
  const policy = query.data;
  return <section className="project-privacy" aria-labelledby="project-privacy-title">
    <div className="project-privacy-heading"><div><p className="projects-eyebrow">DATA CONTROLS</p>
      <h3 id="project-privacy-title">Project privacy</h3>
      <p>Limit whether this project’s conversations and tasks can use cloud providers.</p></div></div>
    {query.isLoading && <p role="status">Loading privacy settings…</p>}
    {query.isError && <div role="alert">Could not load privacy settings. <Button variant="outline" onClick={() => void query.refetch()}>Try again</Button></div>}
    {policy && <div className="project-privacy-options">
      <label htmlFor="project-privacy-mode">Allowed processing</label>
      <select id="project-privacy-mode" value={policy.privacy} disabled={save.isPending} onChange={event => {
        const privacy = event.target.value;
        if (privacy === 'cloud-assisted' && policy.privacy === 'local-only') setDisclosureRevision(policy.revision);
        else if (privacy === 'local-only') { setDisclosureRevision(null); save.mutate({ privacy, revision: policy.revision }); }
      }}>
        <option value="local-only">Local only</option>
        <option value="cloud-assisted">Allow cloud when explicitly selected</option>
      </select>
      <p>{policy.privacy === 'local-only' ? 'Cloud requests are blocked for this project. Active cloud chats and tasks are stopped.' :
        'Cloud processing can be selected for this project. New chats default to local processing.'}</p>
    </div>}
    {disclosureRevision !== null && <CloudProcessingDisclosure onCancel={() => setDisclosureRevision(null)} onConfirm={() => {
      save.mutate({ privacy: 'cloud-assisted', revision: disclosureRevision });
      setDisclosureRevision(null);
    }} />}
    {notice && <p role={save.isError ? 'alert' : 'status'}>{notice}</p>}
  </section>;
}
