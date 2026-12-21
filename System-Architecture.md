# ECHA — Complete System Architecture
**Architecture baseline 1.0 | Windows-first, local-first, hybrid intelligence**

## 1. Mission and scope
Build a unified personal AI platform with ChatGPT-class application functionality, Codex-like engineering, Dot-like persistent agents and JARVIS-like voice interaction. This is a proposed architecture, not a reconstruction of proprietary OpenAI internals or an audit of the existing repository. Reconcile it with the five existing ECHA specifications before implementation.

## 2. System topology
```mermaid
flowchart TD
 UI[React / Tauri Shell / Web / CLI / Voice] --> GW[Hono Gateway: auth, sessions, streaming]
 GW --> H[TypeScript Agent Harness]
 H --> C[Context, planning, supervisor, verification]
 H --> R[Capability-aware Model Router]
 R --> O[OmniRoute]
 R --> F[FreeLLM API]
 O --> L[Ollama local models]
 O --> CL[Cloud models]
 F --> CL
 H --> P[Deterministic policy and approval broker]
 P --> T[Unified tool registry]
 T --> MCP[MCP / Plugins / Skills / Connectors]
 T --> B[CDP browser engine]
 T --> W[Rust Windows UI Automation]
 T --> E[Filesystem / Terminal / Git / Artifacts]
 T --> X[Local sandbox / Cloud / Remote workers]
 H <--> M[SQLite memory / FTS5 / vectors]
 H <--> D[Durable task state and event journal]
 S[Daemon / Scheduler / Event triggers] --> H
 H --> V[Audit / Telemetry / Notifications]
```

## 3. Technology baseline
| Layer | Technology |
|---|---|
| Core | TypeScript, Node.js, pnpm workspaces, TypeBox |
| Desktop | Rust, Tauri v2, WebView2 |
| UI | React, Vite, Shadcn/Radix, Tailwind, Zustand, TanStack Query/Virtual |
| Gateway | Hono, SSE, WebSocket, typed IPC |
| Intelligence | OpenAI SDK-compatible adapters, OmniRoute, FreeLLM API, Ollama, llama.cpp |
| Browser | Direct Chrome DevTools Protocol, typed CDP client; no Playwright/Selenium foundation |
| Windows | windows-rs, UI Automation, COM, Win32, WinRT, Windows Graphics Capture/DXGI |
| Engineering | ConPTY, xterm.js, Monaco, Git, ripgrep |
| Persistence | SQLite, FTS5, sqlite-vec; PostgreSQL/pgvector when distributed |
| Extensibility | MCP TypeScript SDK, OAuth 2.0, SKILL.md, AGENTS.md |
| Voice | whisper.cpp, Kokoro/Piper, Silero VAD, openWakeWord, WebRTC, CPAL |
| Rich output | remark/rehype, Shiki, KaTeX, Mermaid, ECharts |
| Artifacts | docx, ExcelJS, PptxGenJS, PDFKit/pdf-lib, Sharp |
| Security | OS keychain, DPAPI, restricted processes, isolated execution |
| Operations | OpenTelemetry, Pino, Vitest, CDP/UIA test harnesses, GitHub Actions |

## 4. Intelligence plane
Initial candidates, subject to actual benchmarks and provider compatibility:
| Model | Role |
|---|---|
| Qwen3 0.6B | Intent classification and routing assistance |
| Qwen3 1.7B | Simple conversation and summarization |
| Qwen2.5 Coder 1.5B | Small code transformations |
| Qwen3 Embedding 0.6B | Semantic retrieval |
| Whisper Base | Speech recognition |
| Kokoro/Piper | Speech synthesis |
| Cloud reasoning/coding/vision/audio models | Complex work, multimodal tasks and verification |

ECHA router chooses capability, privacy, complexity, cost, quota, context and latency; gateways handle provider connectivity. Discover models dynamically and probe tool calling, streaming, structured output and modality support. Maintain health scores, circuit breakers, bounded retries and non-circular fallback. Local-only requests must never fall back to cloud. For RTX 3050 4 GB / 16 GB RAM, benchmark quantized models, cap context and GPU concurrency, evict idle models and preserve UI responsiveness. Local speech/embedding services may use native executables; primary runtime remains TypeScript. Optional fine-tuning and evaluation datasets require consent; no automatic training on private chats.

## 5. Agent harness and context
```mermaid
flowchart TD
 A[Request or scheduled event] --> B[Retrieve context and capabilities]
 B --> C[Plan and select model]
 C --> D[Validate proposed action]
 D -->|Allowed| E[Execute tool or delegate]
 D -->|Approval needed| F[Persist and wait]
 F --> D
 E --> G[Observe and checkpoint]
 G --> H{Verified outcome?}
 H -->|No, budget remains| C
 H -->|Yes| I[Deliver result and update memory]
 H -->|Blocked or exhausted| J[Report evidence and limitations]
```
Context engine assembles trusted policies, user/project instructions, conversation, relevant memory, files, skills and tool results with provenance, token budgets, caching, compaction and retrieval. External content is untrusted data. Support streaming, cancellation, typed tool calls, structured output adapters, bounded execution, task DAGs, retries and independent verification. Supervisor delegates to engineering, research, QA, security (authorized scope), system, voice, data, artifact and automation specialists with isolated context and scoped tools. Limit recursive delegation and propagate cancellation.

## 6. Capability plane
- Native tools: filesystem, terminal, Git, search, system telemetry, artifacts, research, browser and desktop. Each has typed input/output, risk, scope, timeout, side effects and audit metadata.
- MCP: local stdio and remote Streamable HTTP, negotiation, discovery, resources, prompts, progress, cancellation and reconnect; optional scoped ECHA MCP server.
- Plugins: manifest, version, dependencies, integrity, OAuth scopes, install/update/disable/remove/revoke; isolated execution and allowlisted UI.
- Skills: discover metadata, load SKILL.md progressively, retrieve references/scripts only as needed; respect AGENTS.md and runtime policy.
- Connectors: authorized GitHub, Gmail, Drive, Calendar, Slack and other APIs; pagination, token refresh, rate limits and webhooks.
- Research: search, retrieve, compare, verify source dates and credibility, cite evidence; parse PDF/Office/CSV/code/images with OCR only when necessary.

## 7. CDP browser and Windows computer use
CDP transport: request correlation, target/session multiplexing, events, timeout, reconnect. Use Browser, Target, Page, DOM, DOMSnapshot, Accessibility, Runtime, Input, Network, Fetch, Storage, Performance and Log domains as needed. Support isolated profiles, tabs, frames, shadow DOM, downloads/uploads, screenshots, semantic actions, console/network diagnostics and browser tests. Secure debugging endpoints; do not bypass authentication or CAPTCHA.

Rust UIA service: enumerate windows and accessibility trees, identify AutomationId/control type, use Invoke/Value/Selection/Toggle/Scroll/Text patterns, capture authorized windows, support DPI and multi-monitor mapping. Prefer semantic actions, then verified visual actions using a compatible vision model. Observe → identify → authorize → act → observe → verify. Protect clipboard, sensitive windows and credentials; no UAC bypass. Run desktop automation in the authorized interactive user session, not a noninteractive Windows service session.

## 8. Engineering and artifacts
Inspect repository and instructions, index symbols/files, plan changes, patch, build, test, diagnose, repair, review and verify. Use Git worktrees/checkpoints, preserve unrelated user changes, record actual exit codes and test evidence. CDP tests web UI; UIA tests desktop UI. Artifact engine creates editable DOCX/XLSX/PPTX, PDFs, code, Markdown, charts and images through compatible providers; validate file formats and render previews. Version artifacts and support revisions, export and project storage.

## 9. Persistent intelligence and data
SQLite WAL with migrations, transactions, FTS5 and vector indexes. Entities: users, preferences, conversations, messages, projects, files, artifacts, memories, embeddings, agents, tasks, steps, checkpoints, tool calls/results, approvals, plugins, skills, connectors, models, events, automations, workers, notifications, audit and evaluations. Memory types: working, episodic, semantic, procedural, preference, project and task. Extract, classify, deduplicate, reconcile, index, retrieve and consolidate with timestamps/provenance. Provide memory correction, deletion, export, retention and temporary sessions.

Durable daemon supports schedules, timezones, event triggers, notifications, missed runs and deduplication. Task states: queued, planning, running, waiting, paused, verifying, completed, failed, blocked, cancelled, recovering. Use transactional checkpoints, leases, idempotency keys and reconciliation before retrying external side effects. Cloud/remote workers use authenticated encrypted connections, capability advertisement, heartbeats, scoped jobs and cancellation. Always-on execution requires an available host.

## 10. Voice and multimodal plane
Microphone → wake word/VAD → streaming STT → conversational model → streaming TTS → playback. Optional compatible native speech-to-speech provider. Support echo cancellation, noise suppression, barge-in, partial transcripts, audio devices, push-to-talk and visible microphone state. Voice delegates long tasks asynchronously to harness; conversation continues while work runs. Support text, files, images, screenshots, camera and screen sharing with permissions; image generation/editing requires an appropriate provider.

## 11. Presentation architecture
Conversation history, search, branching, edit/regenerate, projects, model modes, streaming, citations, attachments, stop/retry, voice, agents, automations, plugins, skills, memory, settings and notifications. Developer workspace includes editor, explorer, terminal, Git diff, diagnostics, test results and browser preview. Artifact workspace supports editing, versions and export. Generative UI uses a versioned allowlisted component schema for charts, tables, forms, cards, diagrams and calculators; validate action bindings and isolate untrusted previews. Virtualize history, lazy-load assets, provide accessibility and reduced motion.

## 12. Interfaces and events
Versioned HTTP API for conversations, models, tasks, agents, tools, projects, files, artifacts, memory, plugins, skills, automations, approvals, workers and settings. SSE for text/task streams, WebSocket for bidirectional control, WebRTC for audio, typed Tauri IPC for native services. Event envelope: eventId, schemaVersion, timestamp, correlationId, taskId, actorId, type, payload. Persist replayable events and redact secrets. Enforce authentication and resource ownership at every boundary.

## 13. Security and operational reliability
Deterministic policy broker mediates every tool call; scoped permissions, least privilege, approvals for destructive/privileged/external actions, isolated workspaces, process/network restrictions, secret redaction, OAuth revocation, prompt-injection defenses and emergency stop. Treat model output and external content as untrusted. Security testing only against explicitly authorized targets. Audit actions and approvals. Use OpenTelemetry traces, structured logs, provider health, queue metrics, resource budgets, bounded retries, circuit breakers, crash recovery and graceful shutdown. Do not claim success without evidence.

## 14. Repository boundaries
```text
apps/{desktop,web,cli,server,daemon}
packages/{agent-core,context,planning,orchestration,model-router,model-registry,providers}
packages/{tools,mcp,plugins,skills,connectors,memory,retrieval,research}
packages/{browser-cdp,windows-automation,terminal,filesystem,git,engineering}
packages/{voice,multimodal,artifacts,generative-ui,workspaces}
packages/{automations,scheduler,events,workers,persistence}
packages/{permissions,policies,sandbox,verification,recovery,observability,evaluations,shared}
native/{windows-uia,windows-system,screen-capture,audio}
agents/ plugins/ skills/ configurations/ infrastructure/ tests/ docs/
```
Adapt existing repository boundaries rather than blindly migrating.

## 15. Implementation gates
| Phase | Deliverable and acceptance evidence |
|---|---|
| 0 | Audit repository and five specifications; traceability matrix and baseline |
| 1 | Shared contracts, storage migrations, event replay |
| 2 | Real gateway probes, local model benchmarks, privacy-safe routing |
| 3 | Harness streaming, cancellation, checkpoint/restart tests |
| 4 | Permission enforcement, secret protection, adversarial tests |
| 5 | Filesystem, terminal, Git with actual execution evidence |
| 6 | MCP, plugins, skills and connector lifecycle tests |
| 7 | Memory retrieval, provenance, correction/deletion tests |
| 8 | CDP browser navigation and interaction verification |
| 9 | Windows UIA and screenshot-based interaction verification |
| 10 | Repository engineering tasks, builds and independent QA |
| 11 | Multi-agent delegation, dependency and concurrency tests |
| 12 | Daemon, scheduled tasks, crash recovery and deduplication |
| 13 | Voice latency, interruption and multimodal tests |
| 14 | Research citations and valid editable artifacts |
| 15 | Complete UI, accessibility, responsiveness and Shell integration |
| 16 | Authenticated cloud/remote worker execution and recovery |
| 17 | Security, performance and end-to-end agent evaluations |
| 18 | Verified installation, release, documentation and rollback |

Each phase: up to 100 meaningful tests where justified, covering small through complex workloads, unit/integration/E2E/security/recovery/performance. Distinguish mocked from live tests. Maintain requirement IDs, test IDs, evidence, blockers and architecture decisions. Do not progress past unmet mandatory acceptance criteria. Continue autonomously within authorized scope; escalate genuine blockers.

## 16. Limitations and references
This design does not guarantee frontier-model intelligence, unlimited free cloud quota, full modality support or 24/7 hosting. Actual gateway endpoints, model compatibility, original specifications and current source code require verification. Technology selections are proposed defaults, not verified OpenAI internal technologies.

Public implementation references (verify versions during development):
- https://github.com/openai/codex
- https://github.com/openai/openai-agents-js
- https://github.com/modelcontextprotocol/typescript-sdk
- https://chromedevtools.github.io/devtools-protocol/
- https://learn.microsoft.com/en-us/windows/win32/winauto/entry-uiauto-win32
- https://github.com/microsoft/windows-rs
- https://github.com/ollama/ollama
- https://github.com/ggml-org/llama.cpp
