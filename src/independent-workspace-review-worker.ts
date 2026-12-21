import { parentPort, workerData } from 'node:worker_threads';
import { isSecurityReviewPath, reviewSource, type SecurityReviewFinding } from './secure-code-review.js';
import { reviewWorkspaceModuleLinks, type ModuleReviewFinding } from './independent-module-review.js';
import { isWorkspaceTestFixturePath } from './workspace-test-fixtures.js';

const { files } = workerData as { files: Record<string, string> };
const findings: Array<SecurityReviewFinding | ModuleReviewFinding> = [];
let filesReviewed = 0, truncated = false;
for (const [path, source] of Object.entries(files)) {
  if (isWorkspaceTestFixturePath(path)) continue;
  if (!isSecurityReviewPath(path)) { truncated = true; continue; }
  const next = reviewSource(path, source);
  filesReviewed++;
  const remaining = 100 - findings.length;
  findings.push(...next.slice(0, remaining));
  if (findings.length >= 100) { truncated = true; break; }
}
if (findings.length < 100) {
  const moduleFindings = reviewWorkspaceModuleLinks(files, 100 - findings.length);
  findings.push(...moduleFindings);
  if (findings.length === 100) truncated = true;
}
parentPort!.postMessage({ filesReviewed, truncated, findings });
