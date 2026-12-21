import type { CapabilitySource, Model, Probe } from '../api';

const sources: Record<CapabilitySource, string> = {
  'operator-declared': 'Operator-declared', 'provider-reported': 'Provider-reported', unknown: 'Unknown'
};

export function capabilitySourceLabel(source?: CapabilitySource): string {
  return source && Object.hasOwn(sources, source) ? sources[source] : sources.unknown;
}

function checkedDate(value: string | null): string {
  if (!value) return 'No successful check recorded';
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleString() : 'Date unavailable';
}

export function ModelCatalogDetails({ providers, selectedModel, loading, error }: {
  providers: Probe[]; selectedModel?: Model; loading: boolean; error: string;
}) {
  return <div className="model-catalog-details" aria-label="Model catalog details">
    {loading && <p className="help-text" role="status">Checking model catalogs…</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    {selectedModel && <p className="help-text">Capability information · {capabilitySourceLabel(selectedModel.capabilitySource)}
      {selectedModel.capabilities?.length ? ` · ${selectedModel.capabilities.join(', ')}` : ''}.</p>}
    <p className="help-text">Capability declarations and provider reports describe the catalog. Individual capabilities may require separate verification.</p>
    {providers.length ? <ul className="provider-list" aria-label="Provider catalog health">
      {providers.map(provider => <li key={provider.providerId}>
        <details>
          <summary><span className={`provider-indicator ${provider.status}`} aria-hidden="true" /> {provider.providerId} · {provider.status.replace('-', ' ')}</summary>
          {provider.health ? <dl className="catalog-health-details">
            <dt>Last checked</dt><dd>{checkedDate(provider.health.checkedAt)}</dd>
            <dt>Last successful check</dt><dd>{checkedDate(provider.health.lastSuccessfulAt)}</dd>
            {provider.health.failure && <><dt>Failure</dt><dd>{provider.health.failure === 'authentication-required' ? 'Authentication required' : 'Discovery unavailable'}</dd></>}
            {provider.health.lastSuccessfulModelCount !== null && <><dt>Last successful model count</dt><dd>{provider.health.lastSuccessfulModelCount}</dd></>}
            {provider.health.removedModelCount !== null && <><dt>Models removed since previous successful check</dt><dd>{provider.health.removedModelCount}</dd></>}
            {!provider.health.historyAvailable && <><dt>History</dt><dd>Persistent history unavailable</dd></>}
          </dl> : <p className="help-text">Catalog history is unavailable for this provider.</p>}
        </details>
      </li>)}
    </ul> : !loading && !error && <p className="help-text">No providers available in this privacy mode.</p>}
  </div>;
}
