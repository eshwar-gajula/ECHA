import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { createApi, PluginImportPreview, ProjectPlugin } from '../api';
import { Button } from './button';
import { downloadPluginTemplate } from './plugin-import-template';

const maxManifestBytes = 65_536;

/** Review a server-validated declarative manifest before an explicit project mutation. */
export function PluginImportPanel({ projectId, client, plugins }: {
  projectId: string; client: ReturnType<typeof createApi> | null; plugins: readonly ProjectPlugin[];
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<PluginImportPreview | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef<AbortController | null>(null);
  const revision = useRef(0);
  useEffect(() => () => { revision.current++; pending.current?.abort(); }, []);

  const mutation = useMutation({
    mutationFn: ({ reviewed, action }: { reviewed: PluginImportPreview; action: 'install' | 'update' }) => {
      if (!client) throw new Error('PLUGIN_CLIENT_UNAVAILABLE');
      return client.importPlugin(projectId, reviewed, action);
    },
    onSuccess: async result => {
      setPreview(null); setText(''); setError('');
      setNotice(`${result.name} was ${result.status === 'disabled' ? 'saved with access disabled' : 'saved'}. Review access separately in the plugin directory.`);
      await queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'plugins'] });
    },
    onError: () => { setPreview(null); setError('Import could not be confirmed. Review the manifest again and check the plugin directory before retrying.'); }
  });

  function resetReview() {
    revision.current++; pending.current?.abort(); pending.current = null;
    setChecking(false); setPreview(null); setError(''); setNotice('');
  }
  function edit(value: string) { resetReview(); setText(value); }
  async function readFile(file: File | undefined) {
    if (!file) return;
    resetReview(); setText('');
    const current = revision.current;
    if (file.size > maxManifestBytes) { setError('The manifest must be at most 64 KiB.'); return; }
    try {
      const content = await file.text();
      if (current !== revision.current) return;
      setText(content);
    } catch { if (current === revision.current) setError('The selected file could not be read.'); }
  }
  async function review() {
    if (!client || checking || mutation.isPending) return;
    resetReview();
    if (new TextEncoder().encode(text).byteLength > maxManifestBytes) { setError('The manifest must be at most 64 KiB.'); return; }
    let manifest: unknown;
    try { manifest = JSON.parse(text); } catch { setError('Enter a valid JSON manifest.'); return; }
    const controller = new AbortController(), current = revision.current;
    pending.current = controller; setChecking(true);
    try {
      const result = await client.previewPluginImport(projectId, manifest, controller.signal);
      if (current === revision.current && !controller.signal.aborted) setPreview(result);
    } catch {
      if (current === revision.current && !controller.signal.aborted) setError('The server could not validate this manifest. Check its schema, namespace and contents.');
    } finally { if (current === revision.current) { setChecking(false); pending.current = null; } }
  }
  const existing = preview && plugins.find(plugin => plugin.id === preview.manifest.id);
  const action = existing ? 'update' : 'install';
  return <section className="apps-section" aria-labelledby="plugin-import-title">
    <div className="apps-section-heading"><div><p className="apps-eyebrow">PROJECT PLUGINS</p><h2 id="plugin-import-title">Import a plugin</h2></div></div>
    <p>Review a declarative JSON manifest in the echa.user namespace. Installation and updates require a separate access review before use.</p>
    <div className="grid gap-3">
      <div><Button variant="outline" onClick={downloadPluginTemplate}>Download example manifest</Button></div>
      <label className="grid gap-1">Choose a JSON file (up to 64 KiB)
        <input type="file" accept=".json,application/json" disabled={!client || mutation.isPending} onChange={event => {
          void readFile(event.currentTarget.files?.[0]); event.currentTarget.value = '';
        }} />
      </label>
      <label className="grid gap-1">Plugin manifest JSON
        <textarea className="min-h-36 rounded-lg border border-border bg-background p-3 font-mono text-sm" value={text}
          maxLength={65536} spellCheck={false} disabled={mutation.isPending} onChange={event => edit(event.target.value)} />
      </label>
      <div className="app-actions"><Button onClick={() => void review()} disabled={!client || !text.trim() || checking || mutation.isPending}>
        {checking ? 'Validating…' : 'Review manifest'}</Button></div>
      {error && <p role="alert" className="apps-error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {preview && <article className="browser-connection-card" aria-label="Validated plugin review">
        <h3>{preview.manifest.name} · {preview.manifest.version}</h3>
        <p>{preview.manifest.description}</p>
        <dl className="app-access-summary">
          <div><dt>Identifier</dt><dd>{preview.manifest.id}</dd></div>
          <div><dt>Publisher</dt><dd>{preview.manifest.publisher}</dd></div>
          <div><dt>Requested access</dt><dd>{preview.manifest.permissions.join(', ') || 'None'}</dd></div>
          <div><dt>MCP tools</dt><dd>{preview.manifest.mcpTools.join(', ') || 'None'}</dd></div>
          <div><dt>Manifest SHA-256</dt><dd className="break-all">{preview.sha256}</dd></div>
        </dl>
        {preview.manifest.skills.map(skill => <details key={skill.id}><summary>Skill {skill.id} · {skill.description}</summary>
          <pre className="whitespace-pre-wrap break-words">{skill.instructions}</pre></details>)}
        {preview.manifest.configurationSchema.length > 0 && <details><summary>Configuration fields</summary>
          <ul>{preview.manifest.configurationSchema.map(field => <li key={field.key}>{field.key} ({field.type}) · {field.description}
            {' '}Default: {String(field.defaultValue)}{field.type === 'integer' ? ` · Range ${field.minimum}–${field.maximum}` :
              field.type === 'string' ? ` · Maximum length ${field.maxLength}` : ''}</li>)}</ul></details>}
        {existing?.status === 'revoked' && <p role="status">This installation is revoked and cannot be updated.</p>}
        {existing && existing.status !== 'revoked' && <p>Installed version {existing.version}. Updating resets granted access and disables the plugin until you review it again.</p>}
        <div className="app-actions"><Button variant="outline" disabled={mutation.isPending} onClick={() => setPreview(null)}>Dismiss review</Button>
          <Button disabled={mutation.isPending || existing?.status === 'revoked'} onClick={() => mutation.mutate({ reviewed: preview, action })}>
            {mutation.isPending ? 'Saving…' : action === 'update' ? 'Confirm update' : 'Confirm installation'}</Button></div>
      </article>}
    </div>
  </section>;
}
