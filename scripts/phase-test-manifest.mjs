// Reviewed test selections for the 19 roadmap phases. A passing selection does not close a phase gate.
export const phaseTests = [
  ['acceptance-gate', 'checkpoint-verification', 'verify-release'],
  ['foundation', 'tasks', 'task-contracts', 'database-recovery'],
  ['models', 'model-routing-reliability', 'structured-output', 'provider-circuit-breaker', 'benchmark-local-inference', 'model-coordination-serialization', 'model-coordination'],
  ['harness', 'task-plan', 'task-questions', 'workspace-scope'],
  ['prompt-injection', 'secret-redaction', 'privacy-contracts', 'workspace-approval-boundary'],
  ['native-workspace', 'terminal', 'terminal-sessions', 'workspace-validation', 'workspace-git-status'],
  ['mcp', 'mcp-http', 'mcp-config', 'plugins', 'skills'],
  ['memory', 'memory-pipeline', 'memory-query-coverage', 'semantic-memory-status', 'knowledge', 'knowledge-refresh', 'knowledge-semantic', 'research-retrieval', 'research-diversity', 'research-source-recheck', 'research-publication-scope'],
  ['cdp', 'cdp-termination', 'browser-task', 'browser-frame-recovery', 'browser-upload', 'browser-download'],
  ['windows-uia', 'execution-host'],
  ['workspace-validation', 'workspace-isolated-tests', 'workspace-exact-edits', 'workspace-git-status', 'workspace-git-commit', 'workspace-git-branch-ambiguity', 'workspace-lint-async', 'independent-workspace-review', 'independent-review-membership', 'independent-review-syntax-gate', 'independent-review-javascript'],
  ['specialists', 'agent-assignments', 'agent-activity', 'agent-supervisor', 'specialist-model-routing'],
  ['personal-agents', 'personal-agent-memory', 'personal-agent-schedules', 'personal-agent-event-triggers', 'personal-agent-background-daemon', 'personal-agent-quiet-recovery'],
  ['ollama-vision', 'vision-api', 'local-speech-model-api'],
  ['documents', 'research-retrieval', 'research-diversity', 'research-source-recheck', 'artifact-pdf', 'artifact-docx', 'artifact-xlsx', 'artifact-pptx'],
  ['conversation-lifecycle', 'message-feedback', 'project-instructions', 'project-inbox'],
  ['remote-workers', 'remote-worker-gateway', 'remote-worker-job-recovery', 'remote-worker-ollama-cancellation', 'execution-environments'],
  ['agent-evaluation', 'benchmark-metrics', 'diagnostics-api', 'browser-timing-comparison'],
  ['verify-release', 'cargo-sbom', 'database-recovery']
];

export const phaseNames = ['Discovery and audit', 'Foundation', 'Intelligence', 'Harness', 'Security', 'Native tools',
  'MCP, plugins and skills', 'Memory and knowledge', 'CDP browser', 'Windows UI Automation', 'Engineering',
  'Multi-agent orchestration', 'Persistent agents', 'Voice and multimodal', 'Research and artifacts',
  'Application interface', 'Cloud and workers', 'Hardening', 'Packaging and release'];

export function parsePhaseTestArgs(args) {
  let phase, execute = false, timeoutMs = 1_800_000;
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (seen.has(flag)) throw new Error('DUPLICATE_ARGUMENT');
    seen.add(flag);
    if (flag === '--run') { execute = true; continue; }
    if (flag !== '--phase' && flag !== '--timeout-ms') throw new Error('INVALID_ARGUMENT');
    const value = args[++i];
    if (!value || !/^\d+$/u.test(value)) throw new Error('INVALID_ARGUMENT');
    const number = Number(value);
    if (flag === '--phase') {
      if (!Number.isSafeInteger(number) || number < 0 || number >= phaseTests.length) throw new Error('INVALID_PHASE');
      phase = number;
    } else {
      if (!Number.isSafeInteger(number) || number < 1000 || number > 3_600_000) throw new Error('INVALID_TIMEOUT');
      timeoutMs = number;
    }
  }
  return { phase, execute, timeoutMs };
}
