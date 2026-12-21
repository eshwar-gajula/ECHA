/** Reviewed, public repository paths only. Labels are relative paths in this fixed corpus. */
export const projectRetrievalDataset = {
  version: 'echa-project-knowledge-v1',
  files: [
    'src/knowledge-semantic.ts', 'src/semantic-memory.ts', 'src/ollama-embeddings.ts',
    'src/agent-supervisor.ts', 'src/agent-supervisor-recovery.ts', 'src/remote-research-source.ts',
    'src/quiet-hours.ts', 'src/schedule-time.ts', 'src/workspace-boundary.ts', 'src/workspace-policy.ts',
    'src/workspace-git-commit.ts', 'src/artifacts.ts', 'src/artifact-verification-contracts.ts',
    'src/task-plan.ts', 'src/agent-assignments.ts', 'src/terminal-sessions.ts'
  ],
  queries: [
    ['semantic-fusion', 'reciprocal rank fusion lexical semantic', ['src/knowledge-semantic.ts']],
    ['memory-privacy', 'active memories revision deletion expiry embeddings', ['src/semantic-memory.ts']],
    ['local-endpoint', 'Ollama loopback HTTP embedding endpoint', ['src/ollama-embeddings.ts']],
    ['recover-agent', 'supervisor recovery packet fingerprint', ['src/agent-supervisor-recovery.ts']],
    ['agent-limits', 'supervisor child concurrency duration', ['src/agent-supervisor.ts']],
    ['remote-url', 'validate public research URL address', ['src/remote-research-source.ts']],
    ['quiet-time', 'notification quiet hours time zone', ['src/quiet-hours.ts']],
    ['daylight', 'recurring schedule daylight saving ambiguous local time', ['src/schedule-time.ts']],
    ['path-identity', 'workspace directory identity realpath replacement', ['src/workspace-boundary.ts']],
    ['private-path', 'exclude private workspace paths secrets', ['src/workspace-policy.ts']],
    ['git-approval', 'git commit approval exact proposal', ['src/workspace-git-commit.ts']],
    ['artifact-integrity', 'artifact SHA256 verification receipt schema', ['src/artifact-verification-contracts.ts', 'src/artifacts.ts']],
    ['plan-ready', 'task plan dependency blocked ready', ['src/task-plan.ts']],
    ['agent-conflict', 'detect conflicting specialist assignment claims', ['src/agent-assignments.ts']],
    ['terminal-session', 'terminal session interrupted output', ['src/terminal-sessions.ts']],
    ['spanish', 'horarios silenciosos para notificaciones', ['src/quiet-hours.ts']],
    ['hindi', 'स्थानीय मॉडल के लिए एम्बेडिंग और लूपबैक', ['src/ollama-embeddings.ts']],
    ['french', 'récupération après interruption du superviseur', ['src/agent-supervisor-recovery.ts']],
    ['german', 'wiederkehrende Termine Sommerzeit Zeitzone', ['src/schedule-time.ts']],
    ['ambiguous-memory', 'stale model identity digest', ['src/semantic-memory.ts', 'src/ollama-embeddings.ts']],
    ['ambiguous-boundary', 'workspace path access security', ['src/workspace-boundary.ts', 'src/workspace-policy.ts']],
    ['ambiguous-approval', 'approval fingerprint for recovery', ['src/agent-supervisor-recovery.ts', 'src/workspace-git-commit.ts']]
  ]
} as const;
