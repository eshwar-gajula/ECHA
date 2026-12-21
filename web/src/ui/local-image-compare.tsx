import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, X } from 'lucide-react';
import { Button } from './button';
import { validateLocalImageFile } from '../image-transform';
import { validImageComparison, type LocalImageComparison } from './local-image-comparison-validation';
import { createImageReviewUrls } from './image-review-urls';
import { ImageComparisonReview } from './image-comparison-review';

type Compare = (projectId: string, first: Blob, second: Blob, difference: boolean, signal: AbortSignal) => Promise<LocalImageComparison>;

export function LocalImageComparePanel({ projectId, compare }: { projectId: string | null; compare: Compare | null }) {
  const [files, setFiles] = useState<[File | null, File | null]>([null, null]);
  const [previews, setPreviews] = useState<[string | null, string | null]>([null, null]);
  const [urls] = useState(() => createImageReviewUrls());
  const [difference, setDifference] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<LocalImageComparison | null>(null);
  const operation = useRef<AbortController | null>(null);

  useEffect(() => {
    function release() { operation.current?.abort(); operation.current = null; urls.clear(); }
    function reset() {
      release(); setFiles([null, null]); setPreviews([null, null]); setConsent(false); setResult(null); setError(''); setBusy(false);
    }
    function hidden() { if (document.visibilityState !== 'visible') reset(); }
    reset();
    document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', reset);
    return () => {
      document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', reset); release();
    };
  }, [projectId, urls]);

  function choose(index: 0 | 1, file: File | null) {
    if (operation.current) { operation.current.abort(); operation.current = null; setBusy(false); }
    setConsent(false); setResult(null); setError('');
    const problem = file ? validateLocalImageFile(file) : null;
    if (problem) setError(problem);
    let preview: string | null = null;
    try { preview = urls.replace(index, problem ? null : file); }
    catch { urls.replace(index, null); setError('Could not preview this image. Choose another file.'); }
    const accepted = preview ? file : null;
    setFiles(current => index === 0 ? [accepted, current[1]] : [current[0], accepted]);
    setPreviews(current => index === 0 ? [preview, current[1]] : [current[0], preview]);
  }

  async function run() {
    if (!projectId || !compare || !files[0] || !files[1] || !consent || operation.current) return;
    const controller = new AbortController();
    operation.current = controller; setBusy(true); setError(''); setResult(null);
    try {
      const output = await compare(projectId, files[0], files[1], difference, controller.signal);
      if (controller.signal.aborted || operation.current !== controller) return;
      if (!validImageComparison(output, difference)) throw new Error('Invalid comparison.');
      setResult(output); setConsent(false);
    } catch (problem) {
      if (!controller.signal.aborted && operation.current === controller) {
        const code = problem && typeof problem === 'object' && 'code' in problem ? problem.code : '';
        setError(code === 'IMAGE_DIMENSIONS_MISMATCH' ? 'The images must have the same dimensions.' :
          'The images could not be compared. Check their format, dimensions and size, then try again.');
      }
    } finally {
      if (operation.current === controller) { operation.current = null; setBusy(false); }
    }
  }

  function cancel() {
    operation.current?.abort(); operation.current = null; setBusy(false); setConsent(false); setError('');
  }

  return <section className="local-image-transform" aria-labelledby="local-image-compare-title">
    <header><ImageIcon aria-hidden="true" /><div><h2 id="local-image-compare-title">Compare two images</h2>
      <p>Compare PNG or JPEG images of equal dimensions on the local ECHA service. Images are not saved.</p></div></header>
    {!projectId && <p role="status">Select a project to compare images.</p>}
    <fieldset disabled={!projectId || !compare || busy}>
      <legend>Comparison settings</legend>
      {([0, 1] as const).map(index => <label key={index}>Image {index + 1}
        <input type="file" accept="image/png,image/jpeg" onChange={event => {
          choose(index, event.target.files?.[0] ?? null); event.target.value = '';
        }} />
        {files[index] && <small className="local-image-name">{files[index]!.name} · {Math.ceil(files[index]!.size / 1024)} KB</small>}
        {previews[index] && <img className="local-image-input-preview" src={previews[index]!} alt={`Selected image ${index + 1} preview`}
          onError={() => {
            if (urls.current(index) !== previews[index]) return;
            choose(index, null); setError('This image could not be displayed. Choose another file.');
          }} />}
      </label>)}
      <label className="local-image-consent"><input type="checkbox" checked={difference} onChange={event => {
        setDifference(event.target.checked); setConsent(false); setResult(null);
      }} /> Generate a difference image</label>
      <label className="local-image-consent"><input type="checkbox" checked={consent} disabled={!files[0] || !files[1]}
        onChange={event => setConsent(event.target.checked)} /> Send both images to the local ECHA service for comparison</label>
      <Button disabled={!files[0] || !files[1] || !consent} onClick={() => void run()}>Compare images</Button>
    </fieldset>
    {busy && <div className="local-image-progress" role="status">Comparing locally… <Button variant="outline" onClick={cancel}>
      <X aria-hidden="true" /> Cancel</Button></div>}
    {error && <p className="local-image-error" role="alert">{error}</p>}
    {result && <div className="local-image-comparison-result">
      <h3>Pixel comparison</h3>
      <div role="status">
      <p>{result.width} × {result.height} pixels · {result.changedPixels.toLocaleString()} changed
        {' '}({(result.changedFraction * 100).toFixed(2)}%)</p>
      <p>Mean absolute channel difference {result.meanAbsoluteChannelDifference.toFixed(2)} / 255 ·
        {' '}maximum {result.maxChannelDifference} / 255</p>
      </div>
      {previews[0] && previews[1] && <ImageComparisonReview key={JSON.stringify([previews[0], previews[1], Boolean(result.differenceData)])}
        first={previews[0]} second={previews[1]} {...(result.differenceData ? { difference: result.differenceData } : {})} />}
      <Button variant="ghost" size="sm" onClick={() => setResult(null)}>Discard comparison</Button>
    </div>}
  </section>;
}
