import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from './button';
import { SaveProjectImage } from './project-image-library';
import type { createProjectImageAssetsClient } from '../project-image-assets';
import './local-image-generation.css';
import { initialLocalImageDraft, validateLocalImageDraft, type LocalImageGenerationDraft, type LocalImageGenerationInput } from './local-image-generation-validation';

export type LocalImageGenerationProps = {
  projectId: string | null;
  configured: boolean;
  assetClient: ReturnType<typeof createProjectImageAssetsClient> | null;
  generate: ((projectId: string, input: LocalImageGenerationInput, signal: AbortSignal) => Promise<Blob>) | null;
};

/** Remount on scope changes to discard the old project's prompt, consent and image. */
export function LocalImageGeneration(props: LocalImageGenerationProps) {
  return <ImageGenerationForm key={JSON.stringify([props.projectId, props.configured])} {...props} />;
}

function ImageGenerationForm({ projectId, configured, generate, assetClient }: LocalImageGenerationProps) {
  const [draft, setDraft] = useState(initialLocalImageDraft);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [result, setResult] = useState<Blob | null>(null);
  const controller = useRef<AbortController | null>(null);
  const imageUrl = useRef<string | null>(null);
  const validation = validateLocalImageDraft(draft);

  function discardImage() {
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = null;
    setPreview(null);
    setResult(null);
  }
  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
    if (imageUrl.current) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = null;
  }, []);

  function update(field: keyof LocalImageGenerationDraft, value: string) {
    setDraft(previous => ({ ...previous, [field]: value }));
    setConsent(false);
    setError('');
    setStatus('');
  }
  function cancel() {
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setConsent(false);
    setStatus('Stopped waiting for generation. The local service may still be processing.');
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!configured || !projectId || !generate || !consent || !validation.input || controller.current) return;
    const operation = new AbortController();
    controller.current = operation;
    setBusy(true); setError(''); setStatus('Generating locally…');
    setConsent(false); discardImage();
    try {
      const blob = await generate(projectId, validation.input, operation.signal);
      if (operation.signal.aborted || controller.current !== operation) return;
      if (blob.type !== 'image/png' || blob.size < 8 || blob.size > 16 * 1024 * 1024) {
        throw new Error('INVALID_IMAGE');
      }
      const signature = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
      if (operation.signal.aborted || controller.current !== operation) return;
      if (![137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => signature[index] === value)) throw new Error('INVALID_IMAGE');
      const url = URL.createObjectURL(blob);
      imageUrl.current = url; setPreview(url);
      setResult(blob);
      setStatus('Image ready. Save it to the project or download a copy.');
    } catch {
      if (!operation.signal.aborted && controller.current === operation) {
        setStatus(''); setError('Local image generation failed. Check the local service and try again.');
      }
    } finally {
      if (controller.current === operation) { controller.current = null; setBusy(false); }
    }
  }

  const available = Boolean(configured && projectId && generate);
  const fields = [
    { key: 'width', label: 'Width', min: 256, max: 1024, step: 8 },
    { key: 'height', label: 'Height', min: 256, max: 1024, step: 8 },
    { key: 'steps', label: 'Steps', min: 1, max: 50, step: 1 },
    { key: 'seed', label: 'Seed (optional)', min: 0, max: 2147483647, step: 1 }
  ] as const;
  return <section className="local-image-generation" aria-labelledby="local-image-generation-title">
    <h2 id="local-image-generation-title">Generate a local image</h2>
    <p>Generate one PNG using the configured local image service. The prompt is sent to that service. The preview stays in this browser until you download or discard it.</p>
    {!available && <p role="status">{!projectId ? 'Select a project to generate an image.' : 'Local image generation is unavailable. Configure the local image service to enable it.'}</p>}
    <form onSubmit={event => void submit(event)} noValidate>
      <fieldset disabled={!available || busy}>
        <legend>Image settings</legend>
        <label htmlFor="local-image-prompt">Prompt</label>
        <textarea id="local-image-prompt" value={draft.prompt} maxLength={2000} rows={4}
          onChange={event => update('prompt', event.target.value)} aria-invalid={Boolean(submitted && validation.errors.prompt)}
          aria-describedby={submitted && validation.errors.prompt ? 'local-image-prompt-error' : undefined} />
        {submitted && validation.errors.prompt && <p id="local-image-prompt-error" role="alert">{validation.errors.prompt}</p>}
        <div className="local-image-generation-fields">{fields.map(field => <div key={field.key}>
          <label htmlFor={`local-image-${field.key}`}>{field.label}</label>
          <input id={`local-image-${field.key}`} type="number" min={field.min} max={field.max} step={field.step}
            value={draft[field.key]} onChange={event => update(field.key, event.target.value)}
            aria-invalid={Boolean(submitted && validation.errors[field.key])}
            aria-describedby={submitted && validation.errors[field.key] ? `local-image-${field.key}-error` : undefined} />
          {submitted && validation.errors[field.key] && <p id={`local-image-${field.key}-error`} role="alert">{validation.errors[field.key]}</p>}
        </div>)}</div>
        <label><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
          I consent to send this prompt to the local image service.</label>
      </fieldset>
      <Button type="submit" disabled={!available || busy || !consent}>Generate image</Button>
      {busy && <Button variant="outline" onClick={cancel}>Cancel generation</Button>}
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {preview && <div className="local-image-generation-preview">
      <img src={preview} alt="Locally generated image preview" onError={() => { discardImage(); setStatus(''); setError('The generated image could not be displayed.'); }} />
      <a href={preview} download="echa-generated-image.png">Download PNG</a>
      <Button variant="outline" onClick={() => { discardImage(); setStatus('Image discarded.'); }}>Discard image</Button>
      {projectId && assetClient && result && <SaveProjectImage key={preview} projectId={projectId} image={result} client={assetClient} />}
    </div>}
  </section>;
}
