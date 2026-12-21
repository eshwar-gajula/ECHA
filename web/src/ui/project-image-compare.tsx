import { useEffect, useRef, useState } from 'react';
import type { createProjectImageAssetsClient, ProjectImageAsset } from '../project-image-assets';
import { readProjectImageReference } from '../project-image-reference';
import { Button } from './button';
import { ImageComparisonReview } from './image-comparison-review';
import { validImageComparison, type LocalImageComparison } from './local-image-comparison-validation';

type Client = ReturnType<typeof createProjectImageAssetsClient>;

/** Compare only images explicitly selected from this project's saved library. */
export function ProjectImageCompare({ projectId, client, assets }: { projectId: string; client: Client; assets: ProjectImageAsset[] }) {
  const [first, setFirst] = useState(''), [second, setSecond] = useState('');
  const [difference, setDifference] = useState(false), [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [result, setResult] = useState<LocalImageComparison | null>(null);
  const [previews, setPreviews] = useState<[string, string] | null>(null);
  const operation = useRef<AbortController | null>(null);
  const urls = useRef<string[]>([]);
  function release() {
    operation.current?.abort(); operation.current = null;
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current = [];
  }
  function reset() {
    release(); setPreviews(null); setResult(null); setConsent(false); setBusy(false); setError('');
  }
  useEffect(() => {
    const hidden = () => { if (document.visibilityState !== 'visible') reset(); };
    document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', reset);
    return () => { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', reset); release(); };
  }, [projectId]);
  useEffect(() => {
    if ((first && !assets.some(asset => asset.id === first)) || (second && !assets.some(asset => asset.id === second))) {
      reset(); setFirst(''); setSecond('');
    }
  }, [assets, first, second]);
  async function run() {
    if (!first || !second || first === second || !consent || operation.current) return;
    const firstAsset = assets.find(asset => asset.id === first && asset.projectId === projectId);
    const secondAsset = assets.find(asset => asset.id === second && asset.projectId === projectId);
    if (!firstAsset || !secondAsset) { setError('These images are no longer available in this project.'); return; }
    const current = new AbortController(); operation.current = current; setBusy(true); setError('');
    try {
      const output = await client.compareProjectImages(projectId, first, second, difference, current.signal);
      if (current.signal.aborted || operation.current !== current) return;
      if (!validImageComparison(output, difference)) throw new Error('Invalid comparison.');
      const images = await Promise.all([firstAsset, secondAsset].map(async asset => {
        const blob = await client.readProjectImage(projectId, asset.id, current.signal);
        return readProjectImageReference(blob, asset, current.signal);
      }));
      if (current.signal.aborted || operation.current !== current) return;
      try { for (const image of images) urls.current.push(URL.createObjectURL(image)); }
      catch (problem) { for (const url of urls.current) URL.revokeObjectURL(url); urls.current = []; throw problem; }
      setPreviews([urls.current[0]!, urls.current[1]!]); setResult(output); setConsent(false);
    } catch (problem) {
      if (!current.signal.aborted && operation.current === current) {
        const code = problem && typeof problem === 'object' && 'code' in problem ? problem.code : '';
        setError(code === 'IMAGE_DIMENSIONS_MISMATCH' ? 'The images must have the same dimensions.' :
          'Could not compare these saved images. Check that they still exist and have equal dimensions.');
      }
    } finally { if (operation.current === current) { operation.current = null; setBusy(false); } }
  }
  return <section className="local-image-transform" aria-labelledby="project-image-compare-title">
    <h3 id="project-image-compare-title">Compare saved project images</h3>
    {assets.length < 2 ? <p>Save two images to this project to compare them.</p> : <>
      <fieldset disabled={busy}>
        <legend>Saved image comparison</legend>
        {([['First image', first, setFirst, second], ['Second image', second, setSecond, first]] as const).map(([label, value, setValue, other]) =>
          <label key={label}>{label}<select value={value} onChange={event => { reset(); setValue(event.target.value); }}>
            <option value="">Choose an image</option>
            {assets.map(asset => <option key={asset.id} value={asset.id} disabled={asset.id === other}>{asset.title} · {asset.width} × {asset.height}</option>)}
          </select></label>)}
        <label className="local-image-consent"><input type="checkbox" checked={difference} onChange={event => { reset(); setDifference(event.target.checked); }} /> Generate a difference image</label>
        <label className="local-image-consent"><input type="checkbox" checked={consent} disabled={!first || !second || first === second}
          onChange={event => setConsent(event.target.checked)} /> Compare these saved images on the local ECHA service</label>
        <Button disabled={!first || !second || first === second || !consent} onClick={() => { reset(); void run(); }}>Compare saved images</Button>
      </fieldset>
      {busy && <p role="status">Comparing locally… <Button variant="outline" onClick={reset}>Cancel</Button></p>}
      {error && <p role="alert">{error}</p>}
      {result && previews && <div className="local-image-comparison-result">
        <h4>Pixel comparison</h4><div role="status"><p>{result.width} × {result.height} pixels · {result.changedPixels.toLocaleString()} changed ({(result.changedFraction * 100).toFixed(2)}%)</p>
          <p>Mean absolute channel difference {result.meanAbsoluteChannelDifference.toFixed(2)} / 255 · maximum {result.maxChannelDifference} / 255</p></div>
        <ImageComparisonReview key={JSON.stringify([previews, Boolean(result.differenceData)])} first={previews[0]} second={previews[1]}
          {...(result.differenceData ? { difference: result.differenceData } : {})} />
        <Button variant="ghost" onClick={reset}>Discard comparison</Button>
      </div>}
    </>}
  </section>;
}
