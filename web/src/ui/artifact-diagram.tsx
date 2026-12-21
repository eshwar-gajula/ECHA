import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from './button';
import { ArtifactDiagramData } from './artifact-accessible-data';
import { initialArtifactDiagram, validateArtifactDiagram, type ArtifactDiagramInput } from './artifact-diagram-validation';
import './artifact-diagram.css';

export type ArtifactDiagramProps = {
  projectId: string | null;
  onExport: ((projectId: string, diagram: ArtifactDiagramInput, signal: AbortSignal) => Promise<Blob>) | null;
  onExportPng?: ((projectId: string, diagram: ArtifactDiagramInput, signal: AbortSignal) => Promise<Blob>) | null;
  onSave?: ((projectId: string, diagram: ArtifactDiagramInput, signal: AbortSignal) => Promise<void>) | null;
};

export function ArtifactDiagram(props: ArtifactDiagramProps) {
  return <DiagramForm key={props.projectId ?? 'no-project'} {...props} />;
}

function DiagramForm({ projectId, onExport, onExportPng, onSave }: ArtifactDiagramProps) {
  const [draft, setDraft] = useState<ArtifactDiagramInput>(initialArtifactDiagram);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const sequence = useRef(3);
  const operation = useRef<AbortController | null>(null);
  const url = useRef<string | null>(null);
  const validation = validateArtifactDiagram(draft);
  function discard() {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null; setPreview(null);
  }
  useEffect(() => () => {
    operation.current?.abort(); operation.current = null;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
  }, []);
  function update(next: ArtifactDiagramInput) { setDraft(next); setStatus(''); setError(''); discard(); }
  function addNode() {
    if (draft.nodes.length >= 20) return;
    update({ ...draft, nodes: [...draft.nodes, { id: `n${sequence.current++}`, label: '' }] });
  }
  function removeNode(id: string) {
    update({ ...draft, nodes: draft.nodes.filter(node => node.id !== id), edges: draft.edges.filter(edge => edge.from !== id && edge.to !== id) });
  }
  function addEdge() {
    if (draft.nodes.length < 2 || draft.edges.length >= 40) return;
    update({ ...draft, edges: [...draft.edges, { from: '', to: '' }] });
  }
  function changeEdge(index: number, patch: Partial<ArtifactDiagramInput['edges'][number]>) {
    update({ ...draft, edges: draft.edges.map((edge, i) => i === index ? { ...edge, ...patch } : edge) });
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSubmitted(true);
    if (!projectId || !onExport || !validation.input || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setError(''); setStatus('Rendering diagram…'); discard();
    try {
      const blob = await onExport(projectId, validation.input, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (blob.type.split(';')[0]?.trim().toLowerCase() !== 'image/svg+xml' || !blob.size || blob.size > 1_000_000) throw new Error('INVALID_DIAGRAM');
      const objectUrl = URL.createObjectURL(blob); url.current = objectUrl; setPreview(objectUrl);
      setStatus('Diagram ready. Download the SVG to keep a copy.');
    } catch {
      if (!controller.signal.aborted && operation.current === controller) { setStatus(''); setError('Diagram rendering failed. Please try again.'); }
    } finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  function cancel() {
    operation.current?.abort(); operation.current = null;
    setBusy(false); setStatus('Stopped waiting for the diagram.');
  }
  async function save() {
    if (!projectId || !onSave || !validation.input || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setError(''); setStatus('Saving diagram data to the project…');
    try { await onSave(projectId, validation.input, controller.signal); if (!controller.signal.aborted) setStatus('Diagram source saved to the project artifact library as Markdown.'); }
    catch { if (!controller.signal.aborted) setError('Could not confirm saving the diagram. Retry to reuse the same request.'); }
    finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  async function downloadPng() {
    if (!projectId || !onExportPng || !validation.input || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setError(''); setStatus('Preparing diagram PNG…');
    try {
      const blob = await onExportPng(projectId, validation.input, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (blob.type !== 'image/png' || !blob.size || blob.size > 4 * 1024 * 1024) throw new Error('INVALID_PNG');
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = downloadUrl; link.download = 'echa-diagram.png'; link.click();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      setStatus('Diagram PNG downloaded.');
    } catch {
      if (!controller.signal.aborted && operation.current === controller) { setStatus(''); setError('Diagram PNG export failed. Please try again.'); }
    } finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  const nodeName = (id: string) => {
    const node = draft.nodes.find(item => item.id === id);
    return node?.label.trim() || `Node ${draft.nodes.findIndex(item => item.id === id) + 1}`;
  };
  return <section className="artifact-diagram" aria-label="Diagram authoring">
    <h2>Create a diagram</h2><p>Enter nodes and directed connections to render a downloadable SVG.</p>
    {(!projectId || !onExport) && <p role="status">Select a connected project to render diagrams.</p>}
    <form noValidate onSubmit={event => void submit(event)}>
      <fieldset disabled={!projectId || !onExport || busy}>
        <legend>Diagram settings</legend>
        <label>Diagram title<input value={draft.title} maxLength={80} onChange={event => update({ ...draft, title: event.target.value })} /></label>
        <fieldset><legend>Nodes</legend>
          {draft.nodes.map((node, index) => <div className="artifact-diagram-row" key={node.id}>
            <label>Node {index + 1} label<input value={node.label} maxLength={80} onChange={event => update({ ...draft,
              nodes: draft.nodes.map(item => item.id === node.id ? { ...item, label: event.target.value } : item) })} /></label>
            <Button variant="outline" disabled={draft.nodes.length <= 1} onClick={() => removeNode(node.id)} aria-label={`Remove node ${index + 1}`}>Remove</Button>
          </div>)}
          <Button variant="outline" disabled={draft.nodes.length >= 20} onClick={addNode}>Add node</Button>
        </fieldset>
        <fieldset><legend>Directed connections</legend>
          <p>Removing a node also removes its connections.</p>
          {draft.edges.map((edge, index) => <fieldset key={index}><legend>Connection {index + 1}</legend>
            {(['from', 'to'] as const).map(key => <label key={key}>{key === 'from' ? 'From node' : 'To node'}
              <select value={edge[key]} onChange={event => changeEdge(index, { [key]: event.target.value })}>
                <option value="">Choose a node</option>{draft.nodes.map(node => <option key={node.id} value={node.id}>{nodeName(node.id)}</option>)}
              </select></label>)}
            <label>Connection label (optional)<input value={edge.label ?? ''} maxLength={80} onChange={event => changeEdge(index, { label: event.target.value })} /></label>
            <Button variant="outline" onClick={() => update({ ...draft, edges: draft.edges.filter((_, i) => i !== index) })}
              aria-label={`Remove connection ${index + 1}`}>Remove connection</Button>
          </fieldset>)}
          <Button variant="outline" disabled={draft.nodes.length < 2 || draft.edges.length >= 40} onClick={addEdge}>Add connection</Button>
        </fieldset>
      </fieldset>
      <Button type="submit" disabled={!projectId || !onExport || busy}>Render diagram</Button>
      {busy && <Button variant="outline" onClick={cancel}>Cancel rendering</Button>}
    </form>
    {submitted && validation.error && <p role="alert">{validation.error}</p>}
    {error && <p role="alert">{error}</p>}{status && <p role="status">{status}</p>}
    {preview && <div className="artifact-diagram-preview">
      <img src={preview} alt={`Diagram: ${draft.title}`} onError={() => { discard(); setStatus(''); setError('The diagram preview could not be displayed.'); }} />
      <a href={preview} download="echa-diagram.svg">Download SVG</a>
      {onExportPng && <Button variant="outline" disabled={busy} onClick={() => void downloadPng()}>Download PNG</Button>}
      <Button variant="outline" onClick={() => { discard(); setStatus('Diagram discarded.'); }}>Discard diagram</Button>
      {onSave && <Button variant="outline" disabled={busy} onClick={() => void save()}>Save diagram to project</Button>}
      {validation.input && <ArtifactDiagramData diagram={validation.input} />}
    </div>}
  </section>;
}
