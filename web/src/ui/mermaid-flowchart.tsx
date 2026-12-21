import { useEffect, useMemo, useRef, useState } from 'react';
import { copyTextToClipboard, type TextCopyResult } from '../clipboard';
import { safeFlowchartSource } from './mermaid-flowchart-source';

let renderer: Promise<typeof import('mermaid')['default']> | null = null;
let nextRender = 0;
function loadRenderer() {
  return renderer ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false,
      maxTextSize: 12_000, maxEdges: 60, flowchart: { htmlLabels: false } });
    return mermaid;
  }).catch(error => { renderer = null; throw error; });
}

/** Reject active or external references even if the renderer changes its output. */
export function inertFlowchartSvg(svg: string): string | null {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') return null;
  for (const element of [doc.documentElement, ...doc.querySelectorAll('*')]) {
    if (['script', 'foreignobject', 'iframe', 'image', 'a', 'animate', 'set'].includes(element.localName.toLowerCase())) return null;
    for (const attribute of element.attributes) {
      const name = attribute.localName.toLowerCase(), value = attribute.value;
      if (name.startsWith('on') || ((name === 'href' || name === 'src') && !/^#[\w:.-]+$/u.test(value))) return null;
      if (!safeCss(value)) return null;
    }
    if (element.localName.toLowerCase() === 'style' && !safeCss(element.textContent ?? '')) return null;
  }
  return new XMLSerializer().serializeToString(doc.documentElement);
}
function safeCss(value: string) {
  return !/@import|expression\s*\(|javascript\s*:/iu.test(value) &&
    [...value.matchAll(/url\s*\(([^)]*)\)/giu)].every(match => /^['"]?#[\w:.-]+['"]?$/u.test(match[1]!.trim()));
}

export function MermaidFlowchart({ source, fallback }: { source: string; fallback: React.ReactNode }) {
  const normalized = useMemo(() => safeFlowchartSource(source), [source]);
  const [image, setImage] = useState<{ source: string; url: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [copy, setCopy] = useState<TextCopyResult | null>(null);
  const activeUrl = useRef<string | null>(null);
  useEffect(() => {
    let current = true;
    if (!normalized) return;
    const id = `echa-flowchart-${++nextRender}`;
    // Mermaid needs a temporary element for measurement. It never becomes visible.
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none';
    document.body.append(host);
    void loadRenderer().then(async mermaid => {
      if (!current) return;
      const { svg } = await mermaid.render(id, normalized, host);
      if (!current) return;
      const inert = inertFlowchartSvg(svg);
      if (!inert) throw new Error('UNSAFE_SVG');
      const url = URL.createObjectURL(new Blob([inert], { type: 'image/svg+xml' }));
      activeUrl.current = url; setImage({ source, url });
    }).catch(() => { if (current) setFailed(source); }).finally(() => host.remove());
    return () => {
      current = false; host.remove();
      if (activeUrl.current) URL.revokeObjectURL(activeUrl.current);
      activeUrl.current = null;
    };
  }, [normalized, source]);
  if (!normalized || failed === source) return <>{fallback}</>;
  const url = image?.source === source ? image.url : null;
  return <section className="my-4 max-w-full rounded-md border border-border bg-muted/70 p-3" aria-label="Flowchart">
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <strong>Flowchart</strong>
      <button type="button" aria-expanded={showSource} onClick={() => setShowSource(value => !value)} className="text-primary underline">{showSource ? 'Hide source' : 'Show source'}</button>
      <button type="button" className="text-primary underline" onClick={() => void copyTextToClipboard(source, navigator.clipboard).then(setCopy)}>Copy source</button>
    </div>
    {url ? <img className="mx-auto my-3 block max-h-[32rem] max-w-full" src={url} alt="Flowchart diagram. The source is available below." onError={() => setFailed(source)} />
      : <p role="status">Rendering flowchart…</p>}
    {showSource && <pre className="overflow-x-auto whitespace-pre p-2"><code>{source}</code></pre>}
    {copy && <p role="status">{copy === 'copied' ? 'Source copied.' : 'Could not copy source. Show source to copy it manually.'}</p>}
  </section>;
}
