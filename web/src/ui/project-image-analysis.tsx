import { useEffect, useRef, useState } from 'react';
import { ApiError, type createApi, type LocalVisionModel } from '../api';
import type { ProjectImageAsset } from '../project-image-assets';
import { Button } from './button';
import { ImageObservationMemory } from './image-observation-memory';

type Client = Pick<ReturnType<typeof createApi>, 'visionModels' | 'analyzeProjectImage' | 'createMemory'>;

/** Explicit, ephemeral local analysis of a single saved project image. */
export function ProjectImageAnalysis({ projectId, image, client }: { projectId: string; image: ProjectImageAsset; client: Client }) {
  return <AnalysisForm key={`${projectId}:${image.id}:${image.sha256}`} projectId={projectId} image={image} client={client} />;
}

function AnalysisForm({ projectId, image, client }: { projectId: string; image: ProjectImageAsset; client: Client }) {
  const [models, setModels] = useState<LocalVisionModel[] | null>(null);
  const [selected, setSelected] = useState('');
  const [prompt, setPrompt] = useState('Describe the visible details in this image.');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ text: string; model: string; providerId: string } | null>(null);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => { operation.current?.abort(); operation.current = null; }, []);
  async function discover() {
    if (operation.current) return;
    const controller = new AbortController(); operation.current = controller; setBusy(true); setError('');
    try {
      const response = await client.visionModels(controller.signal);
      if (controller.signal.aborted) return;
      const available = response.models.filter(model => model.kind === 'local' && model.capabilitySource === 'ollama-api-show' && model.capabilities?.includes('vision'));
      setModels(available); setSelected(available.length ? JSON.stringify([available[0]!.id, available[0]!.providerId]) : '');
    } catch { if (!controller.signal.aborted) setError('Could not check local vision models.'); }
    finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  async function analyze() {
    const model = models?.find(item => JSON.stringify([item.id, item.providerId]) === selected);
    if (!model || !consent || !prompt.trim() || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setConsent(false); setError(''); setResult(null);
    try {
      const response = await client.analyzeProjectImage(projectId, image.id, { model: model.id, providerId: model.providerId, prompt: prompt.trim(), consent: true }, controller.signal);
      if (controller.signal.aborted) return;
      if (response.kind !== 'local' || response.model !== model.id || response.providerId !== model.providerId || response.imageSha256 !== image.sha256 ||
          typeof response.text !== 'string' || !response.text.trim() || response.text.length > 12_000) throw new Error('Invalid response');
      setResult(response);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof ApiError && error.code === 'LOCAL_VISION_INVALID_RESPONSE'
        ? 'The local model returned no usable answer. Try a descriptive question or select another vision model.'
        : 'Local image analysis failed. Check the selected model and try again.');
    }
    finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  function cancel() { operation.current?.abort(); operation.current = null; setBusy(false); setConsent(false); }
  return <section className="project-image-analysis" aria-label="Analyze saved image locally">
    <h4>Analyze image locally</h4>
    <p>Choose a verified local vision model. The image and your question are sent to that model only when you consent.</p>
    {!models && <Button type="button" variant="outline" disabled={busy} onClick={() => void discover()}>Find local vision models</Button>}
    {models?.length === 0 && <p role="status">No verified local vision models are available.</p>}
    {models && models.length > 0 && <form onSubmit={event => { event.preventDefault(); void analyze(); }}>
      <fieldset disabled={busy}>
        <legend>Local image analysis</legend>
        <label>Vision model <select value={selected} onChange={event => { setSelected(event.target.value); setConsent(false); setResult(null); }}>
          {models.map(model => <option key={JSON.stringify([model.id, model.providerId])} value={JSON.stringify([model.id, model.providerId])}>{model.id} · {model.providerId}</option>)}
        </select></label>
        <label>Question about image <textarea value={prompt} maxLength={1000} required onChange={event => { setPrompt(event.target.value); setConsent(false); setResult(null); }} /></label>
        <label><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} /> I consent to send this image and question to the selected local model.</label>
      </fieldset>
      <Button type="submit" disabled={busy || !consent || !prompt.trim()}>Analyze image</Button>
    </form>}
    {busy && <Button type="button" variant="outline" onClick={cancel}>Cancel analysis</Button>}
    {error && <p role="alert">{error}</p>}
    {result && <div role="status"><p>Local model observation · {result.model} · {result.providerId}</p><p style={{ whiteSpace: 'pre-wrap' }}>{result.text}</p>
      <p>Model observations may be inaccurate. Verify against the image.</p></div>}
    {result && <ImageObservationMemory projectId={projectId} image={image} result={result} client={client} />}
  </section>;
}
