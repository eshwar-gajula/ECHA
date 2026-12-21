import { useEffect, useId, useRef } from 'react';
import { Button } from './button';

export function CloudProcessingDisclosure({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section className="cloud-processing-disclosure" role="group" aria-labelledby={id}>
    <h3 id={id} ref={heading} tabIndex={-1}>Review cloud processing</h3>
    <p>Cloud-assisted requests may send messages, project instructions, retrieved knowledge, memory and extracted attachment text to the configured provider. Engineering tasks may also send approved workspace context to Codex.</p>
    <p>Image pixels stay with local vision services. Review the provider’s data terms before continuing. You can return to local-only mode at any time.</p>
    <div className="knowledge-actions">
      <Button type="button" variant="outline" onClick={onCancel}>Keep local only</Button>
      <Button type="button" onClick={onConfirm}>Allow cloud processing</Button>
    </div>
  </section>;
}
