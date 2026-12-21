import { Harness } from '../../src/harness.js';
import { ModelRegistry } from '../../src/models.js';
import { InferenceAdmission } from '../../src/inference-admission.js';
import { Store } from '../../src/storage.js';

const database = process.env.ECHA_BROWSER_CRASH_DATABASE;
const projectId = process.env.ECHA_BROWSER_CRASH_PROJECT;
const taskId = process.env.ECHA_BROWSER_CRASH_TASK;
const browserUrl = process.env.ECHA_BROWSER_CRASH_URL;
const actionValue = process.env.ECHA_BROWSER_CRASH_ACTION;
const browserPath = process.env.ECHA_BROWSER_PATH;
if (!database || !projectId || !taskId || !browserUrl || !actionValue || !browserPath) {
  throw new Error('BROWSER_CRASH_TEST_CONFIGURATION_MISSING');
}

const action = JSON.parse(actionValue) as {
  kind: 'submit-form'; formId: string; fieldName: string; value: string; submitButtonId: string; destinationUrl: string;
};
const store = new Store(database);
const registry = new ModelRegistry([{ id: 'local', kind: 'local', baseUrl: 'http://127.0.0.1:11411/v1' }],
  (async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (new URL(request.url).pathname.endsWith('/models')) return Response.json({ data: [{ id: 'browser-crash-local-fixture' }] });
    throw new Error('BROWSER_CRASH_TEST_MUST_NOT_RUN_MODEL_INFERENCE');
  }) as typeof fetch, { admission: new InferenceAdmission({ minimumFreeBytes: 0 }) });
const harness = new Harness(store, registry, undefined, undefined, undefined, undefined, undefined, browserPath);
void harness.runNext(projectId, { privacy: 'local-only', taskId, browserUrl, browserAction: action }, () => {})
  .then(() => process.exit(0), () => process.exit(1));
