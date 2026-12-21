import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, type createApi, type McpContentCatalog, type Privacy } from '../api';
import { Button } from './button';
import { McpResourceSubscription } from './mcp-resource-subscription';

type Props = { projectId: string; client: ReturnType<typeof createApi> | null; privacy: Privacy };

/** Explicit inspection of allowlisted MCP data. Content is never executed or sent to a model. */
export function McpContentPanel(props: Props) {
  return <McpContentContent key={`${props.projectId}:${props.privacy}`} {...props} />;
}

function McpContentContent({ projectId, client }: Props) {
  const [catalog, setCatalog] = useState<McpContentCatalog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ title: string; text: string } | null>(null);
  const [prompt, setPrompt] = useState('');
  const [args, setArgs] = useState<Record<string, string>>({});
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (!client || operation.current) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setError(''); setResult(null);
    try { await work(controller.signal); }
    catch (problem) {
      if (!controller.signal.aborted) {
        const code = problem instanceof ApiError ? problem.code : '';
        setError(code === 'MCP_NOT_CONFIGURED' ? 'No MCP resources or prompts are configured on the server.'
          : code === 'PROJECT_PRIVACY_RESTRICTED' ? 'This project permits local execution only. The configured MCP connection requires cloud-assisted access.'
          : code === 'MCP_ARGUMENTS_INVALID' ? 'Check the prompt arguments and try again.' : 'The MCP request could not be completed. Check the server configuration and try again.');
      }
    } finally {
      if (operation.current === controller) { operation.current = null; if (!controller.signal.aborted) setBusy(false); }
    }
  }

  function load() {
    if (!client) return;
    void run(async signal => {
      setCatalog(null); setPrompt(''); setArgs({});
      const data = await client.mcpContent(projectId, signal);
      if (!signal.aborted) setCatalog(data);
    });
  }
  function read(uri: string, name: string) {
    if (!client) return;
    void run(async signal => {
      const data = await client.readMcpResource(projectId, uri, signal);
      if (!signal.aborted) setResult({ title: name, text: JSON.stringify(data, null, 2) });
    });
  }
  function getPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !prompt) return;
    void run(async signal => {
      const data = await client.getMcpPrompt(projectId, prompt, args, signal);
      if (!signal.aborted) setResult({ title: prompt, text: JSON.stringify(data, null, 2) });
    });
  }
  function cancel() {
    operation.current?.abort(); operation.current = null; setBusy(false);
    setError('Request cancelled.');
  }
  const selected = catalog?.prompts.find(item => item.name === prompt);
  return <section className="apps-section" aria-labelledby="mcp-content-title">
    <div className="apps-section-heading"><div><p className="apps-eyebrow">TOOL PROTOCOL</p><h2 id="mcp-content-title" tabIndex={-1}>MCP resources and prompts</h2></div></div>
    <article className="browser-connection-card">
      <h3>Inspect configured content</h3>
      <p>Load the resources and prompts explicitly allowed by the server configuration. This contacts the configured MCP server. Returned content stays in this panel until you close it.</p>
      <p>Project privacy applies to remote connections. Prompt results are displayed as data and are never run automatically.</p>
      <div className="memory-search-row"><Button variant="outline" disabled={!client || busy} onClick={load}>{catalog ? 'Refresh MCP content' : 'Load MCP content'}</Button>
        {busy && <Button variant="outline" onClick={cancel}>Cancel request</Button>}</div>
      {busy && <p role="status">Contacting MCP server…</p>}
      {error && <p className="apps-error" role="alert">{error}</p>}
      {catalog && <>
        {client && <McpResourceSubscription projectId={projectId} client={client} resources={catalog.resources} onRead={read} busy={busy} />}
        <h4>Resources</h4>
        {catalog.resources.length ? <ul>{catalog.resources.map(item => <li key={item.uri}>
          <strong>{item.name}</strong>{item.description && <p>{item.description}</p>}
          <Button variant="outline" disabled={busy} onClick={() => read(item.uri, item.name)}>Read {item.name}</Button>
        </li>)}</ul> : <p>No allowed resources were advertised.</p>}
        <h4>Prompts</h4>
        {catalog.prompts.length ? <form className="memory-create" onSubmit={getPrompt}>
          <label htmlFor="mcp-prompt-select">Choose a prompt</label>
          <select id="mcp-prompt-select" value={prompt} disabled={busy} onChange={event => { setPrompt(event.target.value); setArgs({}); setResult(null); }}>
            <option value="">Select a prompt</option>{catalog.prompts.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
          </select>
          {selected?.description && <p>{selected.description}</p>}
          {selected?.arguments?.map((arg, index) => <div key={arg.name}>
            <label htmlFor={`mcp-prompt-argument-${index}`}>{arg.name}{arg.required ? ' (required)' : ''}</label>
            <input id={`mcp-prompt-argument-${index}`} required={arg.required} maxLength={4000} disabled={busy}
              value={args[arg.name] ?? ''} onChange={event => setArgs(current => ({ ...current, [arg.name]: event.target.value }))} />
            {arg.description && <small>{arg.description}</small>}
          </div>)}
          <Button type="submit" disabled={!prompt || busy}>Get prompt</Button>
        </form> : <p>No allowed prompts were advertised.</p>}
      </>}
      {result && <section aria-label="MCP content result"><h4>{result.title}</h4>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '24rem', overflow: 'auto' }}>{result.text}</pre>
        <Button variant="outline" onClick={() => setResult(null)}>Close result</Button>
      </section>}
    </article>
  </section>;
}
