import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from './button';
import { SaveProjectImage } from './project-image-library';
import { ProjectImageReferencePicker } from './project-image-reference-picker';
import type { createProjectImageAssetsClient } from '../project-image-assets';
import { initialLocalImageEditDraft, validateLocalImageEditDraft, validateLocalImageEditSource,
  type LocalImageEditDraft, type LocalImageEditInput } from './local-image-edit-validation';
import './local-image-edit.css';

export type LocalImageEditProps = {
  projectId: string | null;
  configured: boolean;
  assetClient: ReturnType<typeof createProjectImageAssetsClient> | null;
  edit: ((projectId: string, source: Blob, input: LocalImageEditInput, signal: AbortSignal) => Promise<Blob>) | null;
};

export function LocalImageEdit(props: LocalImageEditProps) {
  return <ImageEditForm key={JSON.stringify([props.projectId, props.configured])} {...props} />;
}

function ImageEditForm({ projectId, configured, edit, assetClient }: LocalImageEditProps) {
  const id = useId();
  const [draft, setDraft] = useState(initialLocalImageEditDraft);
  const [source, setSource] = useState<Blob | null>(null);
  const [referenceTitle, setReferenceTitle] = useState<string | null>(null);
  const [referenceRevision, setReferenceRevision] = useState(0);
  const [referencePending, setReferencePending] = useState(false);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [result, setResult] = useState<Blob | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  const selection = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const urls = useRef<{ source?: string; result?: string }>({});
  const validation = validateLocalImageEditDraft(draft);
  const available = Boolean(projectId && configured && edit);

  function releaseResult() {
    if (urls.current.result) URL.revokeObjectURL(urls.current.result);
    delete urls.current.result;
    setResultUrl(null);
    setResult(null);
  }
  useEffect(() => () => {
    selection.current++;
    operation.current?.abort();
    operation.current = null;
    if (urls.current.source) URL.revokeObjectURL(urls.current.source);
    if (urls.current.result) URL.revokeObjectURL(urls.current.result);
    urls.current = {};
  }, []);

  async function selectFile(file: Blob | undefined, title?: string) {
    const current = ++selection.current;
    setConsent(false); setSource(null); setSourceUrl(null); setReferenceTitle(null); setError(''); setStatus('');
    if (urls.current.source) URL.revokeObjectURL(urls.current.source);
    delete urls.current.source;
    releaseResult();
    setChecking(Boolean(file));
    if (!file) return;
    try {
      if (!await validateLocalImageEditSource(file)) throw new Error('INVALID_SOURCE');
      if (current !== selection.current) return;
      const url = URL.createObjectURL(file);
      urls.current.source = url; setSourceUrl(url); setSource(file); setReferenceTitle(title ?? null);
    } catch {
      if (current === selection.current) setError('Choose a PNG or JPEG image up to 8 MiB. The local service will validate its contents.');
    } finally { if (current === selection.current) setChecking(false); }
  }
  function update(field: keyof LocalImageEditDraft, value: string) {
    setDraft(previous => ({ ...previous, [field]: value }));
    setConsent(false); setError(''); setStatus('');
  }
  function cancel() {
    operation.current?.abort(); operation.current = null;
    setBusy(false); setConsent(false); setStatus('Stopped waiting for editing. The local service may still be processing.');
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSubmitted(true);
    if (!available || !projectId || !edit || !source || !consent || !validation.input || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setConsent(false); setError(''); setStatus('Editing locally…'); releaseResult();
    try {
      const result = await edit(projectId, source, validation.input, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (result.type !== 'image/png' || result.size < 8 || result.size > 16 * 1024 * 1024) throw new Error('INVALID_RESULT');
      const bytes = new Uint8Array(await result.slice(0, 8).arrayBuffer());
      if (controller.signal.aborted || operation.current !== controller) return;
      if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) throw new Error('INVALID_RESULT');
      const url = URL.createObjectURL(result); urls.current.result = url; setResultUrl(url);
      setResult(result);
      setStatus('Edited image ready. Save it to the project or download a copy.');
    } catch {
      if (!controller.signal.aborted && operation.current === controller) {
        setStatus(''); setError('Local image editing failed. Check the local service and image, then try again.');
      }
    } finally { if (operation.current === controller) { operation.current = null; setBusy(false); } }
  }
  const fields = [
    { key: 'width', label: 'Width', min: 256, max: 1024, step: 8 },
    { key: 'height', label: 'Height', min: 256, max: 1024, step: 8 },
    { key: 'steps', label: 'Steps', min: 1, max: 50, step: 1 },
    { key: 'denoising', label: 'Denoising strength', min: 0, max: 1, step: 'any' },
    { key: 'seed', label: 'Seed (optional)', min: 0, max: 2147483647, step: 1 }
  ] as const;
  return <section className="local-image-edit" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>Edit a local image</h2>
    <p>The selected image and prompt are sent to the configured local image service. The result stays in this browser until downloaded or discarded.</p>
    {!available && <p role="status">{!projectId ? 'Select a project to edit an image.' : 'Local image editing is unavailable. Configure the local image service to enable it.'}</p>}
    <form noValidate onSubmit={event => void submit(event)}>
      <fieldset disabled={!available || busy}>
        <legend>Image editing settings</legend>
        <label htmlFor={`${id}-source`}>Source image (PNG or JPEG, up to 8 MiB)</label>
        <input ref={fileInput} id={`${id}-source`} type="file" accept="image/png,image/jpeg" onChange={event => {
          setReferenceRevision(value => value + 1); setReferencePending(false); void selectFile(event.target.files?.[0]);
        }} />
        {projectId && assetClient && <ProjectImageReferencePicker key={referenceRevision} projectId={projectId} client={assetClient} disabled={busy || checking}
          onPending={value => { setReferencePending(value); if (value) setConsent(false); }}
          onSelect={(image, title) => { if (fileInput.current) fileInput.current.value = ''; void selectFile(image, title); }} />}
        {referenceTitle && <p role="status">Saved reference selected · {referenceTitle}</p>}
        {checking && <p role="status">Checking image…</p>}
        {sourceUrl && <img className="local-image-edit-source" src={sourceUrl} alt="Selected source image" onError={() => {
          if (urls.current.source) URL.revokeObjectURL(urls.current.source);
          delete urls.current.source; setSourceUrl(null); setSource(null); setReferenceTitle(null); setConsent(false);
          setError('This image could not be displayed. Choose another PNG or JPEG.');
        }} />}
        <label htmlFor={`${id}-prompt`}>Prompt</label>
        <textarea id={`${id}-prompt`} rows={4} maxLength={2000} value={draft.prompt} onChange={event => update('prompt', event.target.value)}
          aria-invalid={Boolean(submitted && validation.errors.prompt)} aria-describedby={submitted && validation.errors.prompt ? `${id}-prompt-error` : undefined} />
        {submitted && validation.errors.prompt && <p id={`${id}-prompt-error`} role="alert">{validation.errors.prompt}</p>}
        <div className="local-image-edit-fields">{fields.map(field => <div key={field.key}>
          <label htmlFor={`${id}-${field.key}`}>{field.label}</label>
          <input id={`${id}-${field.key}`} type="number" min={field.min} max={field.max} step={field.step} value={draft[field.key]}
            onChange={event => update(field.key, event.target.value)} aria-invalid={Boolean(submitted && validation.errors[field.key])}
            aria-describedby={submitted && validation.errors[field.key] ? `${id}-${field.key}-error` : undefined} />
          {submitted && validation.errors[field.key] && <p id={`${id}-${field.key}-error`} role="alert">{validation.errors[field.key]}</p>}
        </div>)}</div>
        <label><input type="checkbox" checked={consent} disabled={!source || checking || referencePending} onChange={event => setConsent(event.target.checked)} />
          I consent to send this image and prompt to the local image service.</label>
      </fieldset>
      <Button type="submit" disabled={!available || busy || checking || referencePending || !source || !consent}>Edit image</Button>
      {busy && <Button variant="outline" onClick={cancel}>Cancel editing</Button>}
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {resultUrl && <div className="local-image-edit-result">
      <img src={resultUrl} alt="Locally edited image preview" onError={() => { releaseResult(); setStatus(''); setError('The edited image could not be displayed.'); }} />
      <a href={resultUrl} download="echa-edited-image.png">Download PNG</a>
      <Button variant="outline" onClick={() => { releaseResult(); setStatus('Edited image discarded.'); }}>Discard image</Button>
      {projectId && assetClient && result && <SaveProjectImage key={resultUrl} projectId={projectId} image={result} client={assetClient} />}
    </div>}
  </section>;
}
