import { useState } from 'react';
import { Button } from './button';
import { COMPARISON_ZOOMS, stepComparisonZoom, type ComparisonZoom } from './image-comparison-review-state';
import './image-comparison-review.css';

export type ComparisonView = 'first' | 'second' | 'difference';

/** Uses only the already reviewed local preview URLs and generated difference. */
export function ImageComparisonReview({ first, second, difference }: { first: string; second: string; difference?: string }) {
  const [view, setView] = useState<ComparisonView>(difference ? 'difference' : 'first');
  const [zoom, setZoom] = useState<ComparisonZoom>(100);
  const views: { id: ComparisonView; label: string; src: string }[] = [
    { id: 'first', label: 'Image 1', src: first }, { id: 'second', label: 'Image 2', src: second },
    ...(difference ? [{ id: 'difference' as const, label: 'Difference image', src: difference }] : [])
  ];
  const selected = views.find(item => item.id === view) ?? views[0]!;
  const index = COMPARISON_ZOOMS.indexOf(zoom);
  return <section className="image-comparison-review" aria-label="Inspect comparison images">
    <h4>Inspect comparison images</h4>
    <p>Switch between the local previews to inspect details. Zoom is relative to the fitted preview.</p>
    <div className="image-comparison-controls">
      <label>Image to inspect <select value={selected.id} onChange={event => setView(event.target.value as ComparisonView)}>
        {views.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      <div className="image-comparison-zoom" role="group" aria-label="Preview zoom">
        <Button type="button" variant="outline" disabled={index === 0} onClick={() => setZoom(current => stepComparisonZoom(current, -1))} aria-label="Zoom out">−</Button>
        <span role="status" aria-live="polite">{zoom}%</span>
        <Button type="button" variant="outline" disabled={index === COMPARISON_ZOOMS.length - 1} onClick={() => setZoom(current => stepComparisonZoom(current, 1))} aria-label="Zoom in">+</Button>
        <Button type="button" variant="ghost" disabled={zoom === 100} onClick={() => setZoom(100)}>Reset zoom</Button>
      </div>
    </div>
    <div className="image-comparison-viewport" tabIndex={0} role="region" aria-label={`${selected.label} preview, ${zoom}% zoom`}>
      <img src={selected.src} alt={`${selected.label} comparison preview`} style={{ width: `${zoom}%` }} />
    </div>
  </section>;
}
