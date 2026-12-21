import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const source = resolve('ECHA.md');
const lines = readFileSync(source, 'utf8').split(/\r?\n/);
const requirements = lines.flatMap((line, index) => {
  const match = /^## (\d{1,3})\. (.+)$/.exec(line);
  return match ? [{ id: Number(match[1]), title: match[2], line: index + 1 }] : [];
});
if (requirements.length !== 104 || requirements.some((requirement, index) => requirement.id !== index + 1)) {
  throw new Error('Expected exactly 104 ordered ECHA requirements');
}
const partial = new Map([
  [3, 'Current specifications and six earlier v3.0 documents reconciled; available Shell inventory recorded'],
  [8, 'Pinned Node dependencies and lockfile'],
  [9, 'Live local Ollama, FreeLLMAPI and OmniRoute catalog/inference probes through the ECHA adapters; capability normalization and provider-failure handling remain partial'],
  [10, 'Installed Ollama models and live inference; multimodal benchmark partial'],
  [11, 'Catalog discovery, advertised capability metadata and short cache; one observed transient discovery timeout and inconsistent catalog counts remain under investigation'],
  [12, 'Deterministic local-only and capability filters plus bounded unpinned chat fallback; stream/tool fallback and provider-specific timeout/retry remain pending'],
  [15, 'Bounded harness loop, cancellation and checkpointed state; capability coverage partial'],
  [16, 'Bounded tool loop with workspace read/search, reviewable patch proposal and independently verified task completion'],
  [17, 'Durable task state machine, approval records and interrupted effect reconciliation; restart-safe worker recovery partial'],
  [19, 'Bounded workspace listing, text search and file-read context'],
  [21, 'Tool-call validation, scoped workspace capabilities, MCP read-tool schema validation and completion gate'],
  [25, 'Typed ToolRegistry mediates workspace and explicitly configured MCP read tools with scoped grants, cancellation, idempotency and audit; full tool catalog pending'],
  [26, 'Configured stdio and Streamable HTTP clients use allowlists and bounded schema validation; explicitly designated read tools integrate with autonomous ToolRegistry for cloud-assisted tasks; resources, prompts, subscriptions, modern lifecycle and real-server coverage pending'],
  [31, 'Project-scoped SQLite memory CRUD with source provenance, deletion and cross-session retrieval into untrusted chat context; automatic project capture is opt-in, but temporary-session exclusion and durable removal guarantees remain pending'],
  [32, 'Deterministic local-only memory extraction with opt-in capture, sensitive/transient exclusions, durable bounded retry queue, restart recovery, deduplication, contradiction supersession and configurable expiry; semantic consolidation pending'],
  [33, 'Lexical project-memory ranking and conversation context injection; embeddings, durable access controls, citations and retrieval evaluation pending'],
  [34, 'Project-scoped memory deletion, automatic contradiction supersession, provenance and visible retention controls; manual correction and permanent-removal verification pending'],
  [36, 'Bounded local extraction and chunking for text, Markdown, code, HTML, JSON, XML, CSV and TSV with source references and abuse limits; PDF, Office files, images/OCR, artifact/API integration and large-file evaluation pending'],
  [37, 'Project-scoped FTS5 keyword indexing with bounded scans, sensitive path/content exclusions, hard-link rejection, generation-safe transactional incremental/deletion sync, source-hash revalidation, authenticated API and keyboard-accessible UI; semantic retrieval and automatic change monitoring pending'],
  [48, 'Bounded workspace read and explicitly approved atomic file replacement with rollback; process and Git execution pending'],
  [49, 'Project workspace tools with traversal and symlink defenses plus expected-hash replacement and rollback'],
  [50, 'Bounded direct-process runner and interactive pipe-backed session with persistent output, project-isolated restore, interrupted-process recovery and no command replay; native ConPTY and environment controls pending'],
  [81, 'Task scoped approvals are time limited, proposal bound, revocable and surfaced through a review UI'],
  [66, 'Responsive React app with TanStack Query project-isolated task cache, cancellable requests, adaptive polling and event invalidation; Tailwind v4 and shadcn-style controls are integrated with project knowledge UI; production CDP verifies desktop/mobile, live inference, memory provenance and keyboard knowledge workflows; broader component migration and Shell/accessibility gates pending'],
  [67, 'Streaming, cancellation, reload, branch and project messages; edit/search/archive pending'],
  [74, 'Task dashboard with SSE refresh; approvals/timeline/resource telemetry pending'],
  [57, 'Task persistence and restart readback only'],
  [72, 'Project-scoped storage only'],
  [80, 'Authenticated loopback API foundation only'],
  [84, 'Local-only provider gate only'],
  [86, 'Idempotent message retry only'],
  [87, 'Independent verifier rechecks captured workspace file SHA-256 claims before completion'],
  [90, 'Versioned SQLite migrations through schema 12 with project-scoped memory capture/retention, terminal recovery and FTS5 knowledge tables with generation-safe sync, foreign keys and indexes; portable backup/restore and remaining product entities pending'],
  [91, 'Ordered event journal, SSE replay and browser event consumer'],
  [92, 'REST, streaming chat, model and task routes; broader contracts pending'],
  [93, 'New root scaffold; complete monorepo pending'],
  [94, 'Root suite 81/81 and web suite 16/16 pass; root/web typechecks, builds and production dependency audits pass. Direct production CDP verifies API restart/recovery, real local inference, opt-in memory provenance, keyboard project knowledge sync/search/clear and stale/deleted-file reconciliation, desktop/mobile layouts and screenshots; broader security, performance, recovery and workload evaluation pending'],
  [97, 'Phase 0 and 1 in progress'],
  [98, 'Implementation started'],
  [99, 'Checkpoint documents and state started'],
  [100, 'Initial test failure diagnosed and fixed'],
  [101, 'Verified foundation evidence recorded']
]);
const rows = requirements.map(({ id, title, line }) => {
  const note = partial.get(id);
  return `| ${String(id).padStart(3, '0')} | ${title.replaceAll('|', '\\|')} | [ECHA.md](../../ECHA.md#L${line}) | ${note ?? '—'} | ${note ? 'See TEST_RESULTS.md where applicable' : '—'} | ${note ? 'Partial' : 'Not started'} |`;
});
const output = `# Requirement traceability\n\nGenerated inventory from the 104 headings in ECHA.md. Review each row against current evidence before updating the authoritative matrix. A partial row does not satisfy its acceptance gate. DELIVERABLE.md is the release contract for every row.\n\n| ID | Requirement | Source | Current implementation | Evidence | Status |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n`;
// The maintained matrix contains evidence and decisions that this initial
// inventory cannot reconstruct. Emit a reviewable draft without overwriting it.
process.stdout.write(output);
