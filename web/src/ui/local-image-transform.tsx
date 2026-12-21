import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Image, LoaderCircle, X } from 'lucide-react';
import { Button } from './button';
import { localImageDownloadName, MAX_LOCAL_IMAGE_BYTES, validateLocalImageFile, validateLocalImageOptions,
  type LocalImageTransformOptions } from '../image-transform';
import { createImageReviewUrls } from './image-review-urls';
import { validateLocalImageEditSource } from './local-image-edit-validation';
import type { createProjectImageAssetsClient } from '../project-image-assets';
import { ProjectImageReferencePicker } from './project-image-reference-picker';
import { SaveProjectImage } from './project-image-library';
import './local-image-transform.css';

type Transform = (projectId: string, file: Blob, options: LocalImageTransformOptions, signal: AbortSignal) => Promise<Blob>;
type AssetClient = ReturnType<typeof createProjectImageAssetsClient>;

/** An explicit, ephemeral conversion of a user-selected image on the local ECHA host. */
export function LocalImageTransformPanel({ projectId, transform, assetClient }: { projectId: string | null; transform: Transform | null; assetClient: AssetClient | null }) {
  return <ImageTransformForm key={projectId ?? 'no-project'} projectId={projectId} transform={transform} assetClient={assetClient} />;
}

function ImageTransformForm({ projectId, transform, assetClient }: { projectId: string | null; transform: Transform | null; assetClient: AssetClient | null }) {
  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceReady, setSourceReady] = useState(false);
  const [checking, setChecking] = useState(false);
  const [referencePending, setReferencePending] = useState(false);
  const [referenceRevision, setReferenceRevision] = useState(0);
  const [urls] = useState(() => createImageReviewUrls());
  const input = useRef<HTMLInputElement>(null);
  const selection = useRef(0);
  const [format, setFormat] = useState<'png' | 'jpeg'>('png');
  const [width, setWidth] = useState('');
  const [height, setHeight] = useState('');
  const [quality, setQuality] = useState('90');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [result, setResult] = useState<{ url: string; name: string; size: number; blob: Blob } | null>(null);
  const operation = useRef<AbortController | null>(null);

  function clearResult() {
    urls.replace(1, null);
    setResult(null);
  }

  useEffect(() => {
    function release() {
      selection.current++;
      operation.current?.abort(); operation.current = null;
      urls.clear();
    }
    function reset() {
      release(); setFile(null); setSourceUrl(null); setSourceReady(false); setChecking(false); setReferencePending(false); setReferenceRevision(value => value + 1);
      setConsent(false); setError(''); setStatus(''); setBusy(false); setResult(null);
      if (input.current) input.current.value = '';
    }
    function hidden() { if (document.visibilityState !== 'visible') reset(); }
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', reset);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', reset);
      release();
    };
  }, [urls]);

  async function chooseFile(next: File | null) {
    const current = ++selection.current;
    operation.current?.abort(); operation.current = null; setBusy(false);
    clearResult();
    urls.replace(0, null); setSourceUrl(null); setSourceReady(false); setFile(null);
    setConsent(false);
    setError('');
    setStatus('');
    setChecking(false);
    if (!next) return;
    const problem = validateLocalImageFile(next);
    if (problem) { setError(problem); return; }
    setChecking(true);
    try {
      if (!await validateLocalImageEditSource(next)) throw new Error('Invalid source');
      if (selection.current !== current) return;
      const url = urls.replace(0, next);
      setSourceUrl(url); setFile(next);
    } catch {
      if (selection.current === current) setError('This image could not be validated. Choose a static PNG or JPEG within the size and dimension limits.');
    } finally { if (selection.current === current) setChecking(false); }
  }

  async function convert() {
    if (!projectId || !transform || !file || !sourceReady || !consent || checking || referencePending || operation.current) return;
    const options: LocalImageTransformOptions = { format,
      ...(width || height ? { width: width ? Number(width) : undefined, height: height ? Number(height) : undefined } : {}),
      ...(format === 'jpeg' ? { quality: Number(quality) } : {}) };
    const problem = validateLocalImageOptions(options);
    if (problem) { setError(problem); return; }
    clearResult();
    setError('');
    setStatus('');
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setConsent(false);
    try {
      const blob = await transform(projectId, file, options, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (blob.type !== (format === 'png' ? 'image/png' : 'image/jpeg') || !blob.size || blob.size > MAX_LOCAL_IMAGE_BYTES ||
          !await validateLocalImageEditSource(blob)) {
        throw new Error('Invalid image response.');
      }
      if (controller.signal.aborted || operation.current !== controller) return;
      const url = urls.replace(1, blob)!;
      setResult({ url, name: localImageDownloadName(file.name, format), size: blob.size, blob });
      setConsent(false);
    } catch {
      if (!controller.signal.aborted && operation.current === controller) setError('The image could not be converted. Check the format and limits, then try again.');
    } finally {
      if (operation.current === controller) { operation.current = null; setBusy(false); }
    }
  }

  function cancel() {
    operation.current?.abort();
    operation.current = null;
    setBusy(false);
    setConsent(false);
    setError('');
    setStatus('Stopped waiting for conversion. The local service may still be processing.');
  }

  return <section className="local-image-transform" aria-labelledby="local-image-transform-title">
    <header><Image aria-hidden="true" /><div><h2 id="local-image-transform-title">Resize or convert an image</h2>
      <p>Convert a PNG or JPEG on this ECHA device. The local service strips image metadata and does not save the file.</p></div></header>
    {!projectId && <p role="status">Select a project to use the local image converter.</p>}
    <fieldset disabled={!projectId || !transform || busy}>
      <legend>Image settings</legend>
      <label>Source image <input ref={input} type="file" accept="image/png,image/jpeg" onChange={event => {
        setReferenceRevision(value => value + 1); setReferencePending(false);
        void chooseFile(event.target.files?.[0] ?? null);
        event.target.value = '';
      }} /></label>
      {projectId && assetClient && <ProjectImageReferencePicker key={referenceRevision} projectId={projectId} client={assetClient} purpose="conversion"
        disabled={busy || checking} onPending={pending => { setReferencePending(pending); if (pending) setConsent(false); }}
        onSelect={(blob, title) => { if (input.current) input.current.value = ''; void chooseFile(new File([blob], title + '.png', { type: 'image/png' })); }} />}
      {checking && <p role="status">Checking image…</p>}
      {file && <p className="local-image-name">{file.name} · {Math.ceil(file.size / 1024)} KB</p>}
      {sourceUrl && <img className="local-image-input-preview" src={sourceUrl} alt="Selected source image preview"
        onLoad={() => { if (urls.current(0) === sourceUrl) setSourceReady(true); }}
        onError={() => {
          if (urls.current(0) !== sourceUrl) return;
          void chooseFile(null); setError('This image could not be displayed. Choose another file.');
        }} />}
      {file && <Button variant="ghost" size="sm" onClick={() => void chooseFile(null)}>Remove source image</Button>}
      <label>Output format <select value={format} onChange={event => { setFormat(event.target.value as 'png' | 'jpeg'); clearResult(); setConsent(false); }}>
        <option value="png">PNG</option><option value="jpeg">JPEG</option>
      </select></label>
      <div className="local-image-dimensions">
        <label>Width in pixels <input type="number" min="1" max="4096" step="1" placeholder="Original" value={width}
          onChange={event => { setWidth(event.target.value); setConsent(false); clearResult(); }} /></label>
        <label>Height in pixels <input type="number" min="1" max="4096" step="1" placeholder="Original" value={height}
          onChange={event => { setHeight(event.target.value); setConsent(false); clearResult(); }} /></label>
      </div>
      <small>Leave both dimensions empty to keep the original size. Maximum 12 million pixels.</small>
      {format === 'jpeg' && <label>JPEG quality (1–100) <input type="number" min="1" max="100" step="1" value={quality}
        onChange={event => { setQuality(event.target.value); setConsent(false); clearResult(); }} /></label>}
      <label className="local-image-consent"><input type="checkbox" checked={consent} disabled={!sourceReady || referencePending || checking}
        onChange={event => setConsent(event.target.checked)} /> Send this image to the local ECHA service for conversion</label>
      <Button disabled={!file || !sourceReady || !consent || referencePending || checking} onClick={() => void convert()}>Convert image</Button>
    </fieldset>
    {busy && <div className="local-image-progress" role="status"><LoaderCircle aria-hidden="true" /> Converting locally…
      <Button variant="outline" onClick={cancel}><X aria-hidden="true" /> Cancel</Button></div>}
    {error && <p className="local-image-error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {result && <div className="local-image-result" role="status">
      <p>Conversion ready · {Math.ceil(result.size / 1024)} KB</p>
      <img className="local-image-input-preview" src={result.url} alt="Converted image preview" onError={() => {
        if (urls.current(1) !== result.url) return;
        clearResult(); setError('The converted image could not be displayed. Try converting it again.');
      }} />
      <a href={result.url} download={result.name}><ArrowDownToLine aria-hidden="true" /> Download {result.name}</a>
      <Button variant="ghost" size="sm" onClick={clearResult}>Discard result</Button>
      {result.blob.type === 'image/png' && projectId && assetClient && <SaveProjectImage key={result.url} projectId={projectId} image={result.blob} client={assetClient} />}
    </div>}
  </section>;
}
