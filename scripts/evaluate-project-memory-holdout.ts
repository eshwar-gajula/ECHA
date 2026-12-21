import { Store } from '../src/storage.js';
import { evaluateProjectMemoryHoldout } from './fixtures/project-memory-holdout-runner.js';

// The database is always in memory. No user files or model services are accessed.
const store = new Store(':memory:');
try {
  console.log(JSON.stringify(evaluateProjectMemoryHoldout(store)));
} finally {
  store.close();
}
