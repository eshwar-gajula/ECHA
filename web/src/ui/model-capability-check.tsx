import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, type createApi, type Model, type ModelCapabilityReport, type Probe } from '../api';
import { Button } from './button';

export function ModelCapabilityCheck({ client, privacy, model }: { client: ReturnType<typeof createApi> | null;
  privacy: 'local-only' | 'cloud-assisted'; model: Model }) {
  const controller = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<ModelCapabilityReport | null>(null);
  const history = useQuery({ queryKey: ['model-capability-check', privacy, model.providerId, model.id],
    enabled: Boolean(client), queryFn: ({ signal }) => {
      if (!client) throw new Error('ECHA_CLIENT_NOT_READY');
      return client.modelCapabilityReport(privacy, model.providerId, model.id, signal);
    }, staleTime: 0 });
  useEffect(() => () => { controller.current?.abort(); controller.current = null; }, []);
  async function verify() {
    if (!client || controller.current) return;
    const current = new AbortController(); controller.current = current; setRunning(true); setError('');
    try {
      const result = await client.verifyModelCapabilities(privacy, model.providerId, model.id, current.signal);
      if (controller.current === current) setReport(result.report);
    } catch (problem) {
      if (controller.current === current && !current.signal.aborted) setError(problem instanceof ApiError && problem.code === 'MODEL_UNAVAILABLE_OR_FORBIDDEN'
        ? 'This model is unavailable in the selected privacy mode.' : 'The capability check could not finish. Verify provider availability and try again.');
    } finally { if (controller.current === current) { controller.current = null; setRunning(false); } }
  }
  const displayed = report ?? history.data?.report;
  return <details className="model-catalog-details">
    <summary>Verify selected model capabilities</summary>
    <p className="help-text">This sends four synthetic requests to {model.providerId} for {model.id} to test chat, streaming, structured output and tool calling.
      {privacy === 'cloud-assisted' && model.kind === 'cloud-gateway' ? ' The gateway may charge for requests and forward them externally.' : ''} No conversation or workspace content is included.</p>
    <Button variant="outline" disabled={!client || running} onClick={() => void verify()}>{running ? 'Checking capabilities…' : 'Run capability check'}</Button>
    {running && <Button variant="outline" onClick={() => controller.current?.abort()}>Cancel check</Button>}
    {error && <p role="alert">{error}</p>}
    {history.isError && !report && <p role="alert">Could not load the previous check.</p>}
    {displayed && <div role="status"><p>Last checked {new Date(displayed.checkedAt).toLocaleString()}</p>
      <ul>{Object.entries(displayed.checks).map(([name, result]) => <li key={name}>{name} · {result.outcome.replaceAll('-', ' ')} · {result.elapsedMs} ms</li>)}</ul>
    </div>}
    {!displayed && !history.isLoading && <p className="help-text">No capability check recorded for this model and privacy mode.</p>}
  </details>;
}

/** Include catalog entries without declared chat support so their protocols can be checked explicitly. */
export function ModelCapabilityPanel({ client, privacy, providers, selectedModel }: {
  client: ReturnType<typeof createApi> | null; privacy: 'local-only' | 'cloud-assisted'; providers: Probe[]; selectedModel?: Model;
}) {
  const [selection, setSelection] = useState('');
  const models = providers.filter(provider => provider.status === 'available').flatMap(provider => provider.models)
    .filter(model => privacy === 'cloud-assisted' || model.kind === 'local');
  const key = (model: Model) => JSON.stringify([model.providerId, model.id]);
  const model = models.find(item => key(item) === selection) ?? models.find(item => selectedModel && key(item) === key(selectedModel)) ?? models[0];
  if (!model) return null;
  return <div className="model-catalog-details">
    <label className="help-text" htmlFor="capability-probe-model">Capability check model</label>
    <select id="capability-probe-model" value={key(model)} onChange={event => setSelection(event.target.value)}>
      {models.map(item => <option key={key(item)} value={key(item)}>{item.id} · {item.providerId}</option>)}
    </select>
    <ModelCapabilityCheck key={JSON.stringify([privacy, model.providerId, model.id])} client={client} privacy={privacy} model={model} />
  </div>;
}
