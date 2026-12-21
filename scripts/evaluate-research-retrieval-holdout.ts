import { Store } from '../src/storage.js';
import { evaluateResearchRetrievalHoldout } from './fixtures/research-retrieval-holdout-runner.js';

const store = new Store(':memory:');
try {
  const report = evaluateResearchRetrievalHoldout(store);
  console.log(JSON.stringify(report));
  // A ranking regression must be visible to CI. These thresholds apply only
  // to this synthetic fixture, and do not establish real-world quality.
  if (report.average.recall! < 0.9 || report.average.ndcg! < 0.8) process.exitCode = 1;
} catch {
  console.error(JSON.stringify({ passed: false, reason: 'research-holdout-failed' }));
  process.exitCode = 1;
} finally { store.close(); }
