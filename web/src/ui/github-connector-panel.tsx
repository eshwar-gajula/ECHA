import { useEffect, useRef, useState } from 'react';
import { ApiError, type createApi, type GitHubConnectorStatus, type GitHubRepositoryPage } from '../api';
import { Button } from './button';

type Props = { projectId: string; client: ReturnType<typeof createApi> | null };

export function GitHubConnectorPanel(props: Props) {
  return <GitHubConnectorContent key={props.projectId} {...props} />;
}

function GitHubConnectorContent({ projectId, client }: Props) {
  const [status, setStatus] = useState<GitHubConnectorStatus | null>(null);
  const [repositories, setRepositories] = useState<GitHubRepositoryPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!client) return;
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    void client.githubConnector(projectId, current.signal).then(result => {
      if (!current.signal.aborted) setStatus(result);
    }).catch(() => {
      if (!current.signal.aborted) setError('GitHub connector status could not be loaded.');
    }).finally(() => { if (!current.signal.aborted) setBusy(false); });
    return () => { current.abort(); controller.current?.abort(); };
  }, [client, projectId]);

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setError(null);
    try { await operation(current.signal); }
    catch (problem) {
      if (current.signal.aborted) return;
      const code = problem instanceof ApiError ? problem.code : '';
      if (code === 'GITHUB_AUTH_FAILED' || code === 'GITHUB_NOT_CONNECTED' || code === 'GITHUB_NOT_CONFIGURED') {
        setRepositories(null);
        setStatus({ configured: code !== 'GITHUB_NOT_CONFIGURED', connected: false, privacy: status?.privacy ?? 'local-only' });
      }
      setError(code === 'GITHUB_RATE_LIMITED' ? 'GitHub has rate-limited requests. Try again after the limit resets.' :
        code === 'GITHUB_AUTH_FAILED' ? 'GitHub rejected the credential. Update the local credential and reconnect.' :
        'The GitHub request could not be completed. Refresh status or try again.');
    } finally { if (!current.signal.aborted) setBusy(false); }
  }
  function connect() {
    if (!client || !consent) return;
    void run(async signal => {
      const result = await client.connectGitHub(projectId, signal);
      if (signal.aborted) return;
      setStatus(result);
      setConsent(false);
      setRepositories(null);
    });
  }
  function disconnect() {
    if (!client) return;
    void run(async signal => {
      await client.disconnectGitHub(projectId, signal);
      if (signal.aborted) return;
      setStatus({ configured: status?.configured ?? false, connected: false, privacy: status?.privacy ?? 'local-only' });
      setRepositories(null);
      setConsent(false);
    });
  }
  function loadPage(page: number) {
    if (!client) return;
    void run(async signal => {
      const result = await client.githubRepositories(projectId, page, signal);
      if (!signal.aborted) setRepositories(result);
    });
  }
  function refreshStatus() {
    if (!client) return;
    void run(async signal => {
      const result = await client.githubConnector(projectId, signal);
      if (signal.aborted) return;
      setStatus(result);
      if (!result.connected) setRepositories(null);
    });
  }
  return <section className="apps-section" aria-labelledby="github-connector-title">
    <div className="apps-section-heading"><div><p className="apps-eyebrow">EXTERNAL SERVICE</p><h2 id="github-connector-title" tabIndex={-1}>GitHub</h2></div>
      <span className={`app-status ${busy && !status ? 'checking' : status?.connected ? 'enabled' : 'disabled'}`} role="status">
        {busy && !status ? 'Checking' : status?.connected ? 'Connected' : status?.configured ? 'Disconnected' : status ? 'Not configured' : 'Unknown'}
      </span>
    </div>
    <article className="browser-connection-card">
      <h3>Repository metadata</h3>
      <p>Read repository names, visibility and default branches from the GitHub account configured on this device. Access applies to this project until disconnect or server restart.</p>
      {!client && <p role="status">Connect to the ECHA server to check this integration.</p>}
      {status && !status.configured && <p>Configure the GitHub credential on the server using the local secret setup in the README, then restart ECHA.</p>}
      {status?.privacy === 'local-only' && <p role="note">This project is local-only. Change its privacy setting to cloud-assisted before connecting to GitHub.</p>}
      {status?.connected && <p>Connected as <strong>{status.login}</strong>.</p>}
      {status?.retryAt && <p>GitHub requests can resume after {new Date(status.retryAt).toLocaleString()}.</p>}
      {error && <p role="alert" className="apps-error">{error}</p>}
      {client && <Button variant="outline" disabled={busy} onClick={refreshStatus}>Refresh GitHub status</Button>}
      {status?.configured && status.privacy === 'cloud-assisted' && !status.connected && <>
        <label><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} disabled={busy} /> I agree to verify this credential with GitHub and enable read-only access for this project.</label>
        <Button variant="outline" disabled={busy || !consent} onClick={connect}>Connect GitHub</Button>
      </>}
      {status?.connected && <>
        <Button variant="outline" disabled={busy} onClick={() => loadPage(1)}>List repositories</Button>
        <Button variant="outline" disabled={busy} onClick={disconnect}>Disconnect GitHub</Button>
        <p>Disconnect removes local access. Revoke the token in GitHub settings to invalidate the credential itself.</p>
      </>}
      {busy && <p role="status">Working…</p>}
      {repositories && <div aria-label="GitHub repositories">
        <p>Page {repositories.page}</p>
        {repositories.repositories.length ? <ul>{repositories.repositories.map(repo => <li key={repo.id}>
          <strong>{repo.fullName}</strong> · {repo.private ? 'Private' : 'Public'} · {repo.defaultBranch || 'No default branch'}{repo.archived ? ' · Archived' : ''}
        </li>)}</ul> : <p>No repositories on this page.</p>}
        {repositories.page > 1 && <Button variant="outline" disabled={busy} onClick={() => loadPage(repositories.page - 1)}>Previous page</Button>}
        {repositories.nextPage && <Button variant="outline" disabled={busy} onClick={() => loadPage(repositories.nextPage!)}>Next page</Button>}
      </div>}
    </article>
  </section>;
}
