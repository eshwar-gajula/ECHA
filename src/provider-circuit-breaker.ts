export type CircuitOutcome = 'success' | 'failure' | 'ignored';
export type CircuitPermit = { finish: (outcome: CircuitOutcome) => void };
type Circuit = { state: 'closed' | 'open' | 'half-open'; failures: number; retryAt: number; generation: number };

/** Per-provider circuit with one concurrent recovery probe and bounded state. */
export class ProviderCircuitBreaker {
  private readonly circuits = new Map<string, Circuit>();
  constructor(private readonly now: () => number = Date.now, private readonly threshold = 3,
    private readonly cooldownMs = 15_000, private readonly maxProviders = 256) {
    if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 100 || !Number.isSafeInteger(cooldownMs) ||
        cooldownMs < 1 || cooldownMs > 300_000 || !Number.isSafeInteger(maxProviders) || maxProviders < 1 || maxProviders > 4096) {
      throw new RangeError('INVALID_CIRCUIT_CONFIGURATION');
    }
  }

  acquire(provider: string): CircuitPermit | undefined {
    let circuit = this.circuits.get(provider);
    if (!circuit) {
      if (this.circuits.size >= this.maxProviders) return undefined;
      circuit = { state: 'closed', failures: 0, retryAt: 0, generation: 0 };
      this.circuits.set(provider, circuit);
    }
    if (circuit.state === 'half-open') return undefined;
    if (circuit.state === 'open') {
      if (this.now() < circuit.retryAt) return undefined;
      circuit.state = 'half-open';
      circuit.generation++;
    }
    const generation = circuit.generation;
    const current = circuit;
    let finished = false;
    return { finish: outcome => {
      if (finished) return;
      finished = true;
      if (current.generation !== generation) return;
      if (current.state === 'half-open') {
        current.generation++;
        if (outcome === 'success') { current.state = 'closed'; current.failures = 0; }
        else { current.state = 'open'; current.retryAt = this.now() + (outcome === 'failure' ? this.cooldownMs : 0); }
      } else if (current.state === 'closed') {
        if (outcome === 'success') current.failures = 0;
        else if (outcome === 'failure' && ++current.failures >= this.threshold) {
          current.state = 'open'; current.retryAt = this.now() + this.cooldownMs; current.generation++;
        }
      }
    } };
  }
}
