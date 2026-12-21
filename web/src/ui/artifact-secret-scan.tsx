import { useEffect, useRef, useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button } from './button';
import { matchesArtifactSecretScan, type ArtifactSecretScan } from './artifact-secret-scan-validation';
export type { ArtifactSecretScan } from './artifact-secret-scan-validation';

type ScanClient = {
  scanProjectArtifactVersionSecrets: (projectId: string, artifactId: string, version: number, signal?: AbortSignal) => Promise<{ scan: ArtifactSecretScan }>;
};

/** Scans the selected saved revision; unsaved editor content is deliberately excluded. */
export function ArtifactSecretScanPanel({ client, projectId, artifactId, version, sha256 }: {
  client: ScanClient; projectId: string; artifactId: string; version: number; sha256: string;
}) {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ArtifactSecretScan | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setResult(null); setError(''); setBusy(false);
    return () => { pending.current?.abort(); pending.current = null; };
  }, [projectId, artifactId, version, sha256]);

  async function scan() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller; setBusy(true); setError(''); setResult(null);
    try {
      const { scan: response } = await client.scanProjectArtifactVersionSecrets(projectId, artifactId, version, controller.signal);
      if (!matchesArtifactSecretScan(response, { projectId, artifactId, version, sha256 })) throw new Error('INVALID_SCAN');
      if (!controller.signal.aborted) setResult(response);
    } catch { if (!controller.signal.aborted) setError('Could not scan this saved revision. Try again.'); }
    finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section aria-label={`Secret scan for revision ${version}`}>
    <Button variant="outline" size="sm" disabled={busy} onClick={() => void scan()} aria-busy={busy}>
      <ShieldCheck aria-hidden="true" />{busy ? 'Scanning…' : `Scan revision ${version} for secrets`}
    </Button>
    <p className="help-text">Checks saved text for common credential formats. Other secrets may remain undetected.</p>
    {result && <p role="status">{result.findings.length
      ? <><ShieldAlert aria-hidden="true" /> Possible credential found. Review the revision before sharing.</>
      : 'No recognized credential patterns found in this revision.'}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
