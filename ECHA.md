# ECHA --- Complete Autonomous Intelligence Platform

## Master product, architecture, engineering and implementation specification

Revision 2 • 24 parts • 104 sections • 19 gated phases

Normative companion files: DELIVERABLE.md and PROMPT.md. All numbered requirements are mandatory unless explicitly conditional on external resources. Existing specifications must be reconciled, not discarded. This is a proposed functional architecture, not a claim about private OpenAI implementation.

# PART I --- Product vision

## 1. Your role

**Implementation:** Act as principal architect, AI researcher, full-stack engineer, native systems engineer, product designer, security engineer, DevOps and QA team. Own discovery through release; execute rather than merely advise.

**Acceptance gate:** Produce verified changes, decisions and evidence for every requirement.

## 2. Product objective

**Implementation:** Build Echelon Cybernetic Heuristic Aegis: ChatGPT-class conversation and multimodal creation, Codex engineering, Dot-like persistent agents, JARVIS voice and computer control, plugins, skills, research and collaborative workspaces. Use one shared harness, not disconnected chatbots.

**Acceptance gate:** Demonstrate cross-capability tasks through one conversation; functional equivalence is the target, not proprietary model parity.

## 3. Existing project

**Implementation:** Inspect the authorized ECHA development directory, including existing Agent and Shell repositories. Read the master architecture, engineering, multi-agent, stack and prompt specifications. Inventory Git changes, dependencies, tests and requirements; resolve conflicts explicitly and preserve working functionality.

**Acceptance gate:** Create a traceability matrix with requirement IDs, source, implementation, tests, evidence and status; resolve conflicts explicitly.

## 4. Engineering references

**Implementation:** Consult official Codex and Agents SDK repositories, OpenAI public documentation, MCP specification, CDP protocol, Microsoft UIA/Win32/Graphics Capture, Tauri, Ollama, llama.cpp, SQLite, OpenTelemetry, Temporal and speech/model documentation. Record versions, licenses and source URLs.

**Acceptance gate:** Verify compatibility and distinguish public architectural patterns from proprietary unknowns.

# PART II --- Complete system architecture

## 5. Architectural principles

**Implementation:** Local-first, cloud-capable, model-independent, asynchronous, event-driven, secure, observable, recoverable and extensible modular monolith. Dependency inversion; shared contracts; isolate native and untrusted execution. Avoid premature microservices.

**Acceptance gate:** Enforce dependency boundaries and demonstrate provider replacement without UI changes.

## 6. Complete architectural layers

**Implementation:** Presentation: desktop/web/mobile-responsive/CLI/voice. Communication: HTTP/SSE/WS/WebRTC/IPC. Intelligence: registry/router/inference. Harness: context/planning/execution. Capability: tools/plugins/skills/connectors. Persistence: SQLite and artifacts. Execution: local/cloud/workers. Governance: permissions/privacy. Operations: scheduling/telemetry/release.

**Acceptance gate:** Document component, sequence, trust-boundary and deployment diagrams; test cross-layer contracts.

## 7. Complete subsystem inventory

**Implementation:** Implement 50 logical responsibilities: gateway, authentication, sessions, conversation, context, prompts, router, registry, inference scheduler, harness, planning, task orchestration, workflows, multi-agent, tool registry, tool execution, MCP, plugins, skills, connectors, memory, retrieval, research, browser, Windows computer use, terminal, filesystem, Git, engineering, voice, multimodal, artifacts, rich UI, workspace, personal agents, automation, events, scheduler, daemon, distributed workers, permissions, policies, sandbox, secrets, verification, recovery, notifications, observability, evaluations, updates.

**Acceptance gate:** Map all 50 to modules, owners, APIs and tests; no empty service shells.

# PART III --- Technology stack

## 8. Primary technologies

**Implementation:** TypeScript/Node.js, Rust/windows-rs, Tauri v2/WebView2, React/Vite, Shadcn/Radix/Tailwind, Zustand, TanStack Query/Virtual, Hono, TypeBox/JSON Schema, OpenAI SDK and custom harness; OmniRoute, FreeLLM API, Ollama/llama.cpp; MCP TS SDK; direct typed CDP (chrome-remote-interface optional), UIA/Win32/COM/WinRT, Graphics Capture/DXGI, ConPTY/node-pty/xterm.js, Monaco; SQLite/FTS5/sqlite-vec, optional PostgreSQL/pgvector; SSE/WS/WebRTC; whisper.cpp, Kokoro/Piper, openWakeWord, Silero VAD, CPAL/Web Audio; remark/rehype, KaTeX, Shiki, ECharts or Recharts, Mermaid, docx, ExcelJS, PptxGenJS, PDFKit/pdf-lib, Sharp; Credential Manager/DPAPI, OpenTelemetry/Pino, Vitest/React Testing Library, CDP/UIA test harnesses, pnpm, Docker, GitHub Actions. No Playwright or Selenium; no Python primary runtime (isolated inference services allowed).

**Acceptance gate:** Pin compatible versions, maintain lockfiles and SBOM; build reproducibly on Windows.

# PART IV --- Intelligence infrastructure

## 9. Hybrid model architecture

**Implementation:** Define provider interfaces for chat, streaming, tools, embeddings, vision, speech and image generation. Connect OmniRoute and FreeLLM API independently; Ollama local through supported gateway or direct adapter. Normalize errors, usage and capabilities; keep credentials outside prompts.

**Acceptance gate:** Run real endpoint probes and representative requests; unavailable providers visibly disabled.

## 10. Specialized local models

**Implementation:** Benchmark Qwen3 0.6B routing, Qwen3 1.7B lightweight conversation, Qwen2.5 Coder 1.5B basic code, Qwen3 Embedding 0.6B retrieval, Whisper Base STT, Kokoro/Piper TTS, Silero VAD, openWakeWord. Cloud models handle difficult reasoning, engineering, vision and verification. Evaluate newer candidates and quantization.

**Acceptance gate:** Measure accuracy, latency, RAM/VRAM; never entrust authorization to a model.

## 11. Model registry

**Implementation:** Discover model IDs, versions, provider, modality, context/output limits, tool/structured output/streaming/reasoning capabilities, health, latency, throughput, cost, quota, memory and task scores. Store capability provenance and refresh timestamps.

**Acceptance gate:** Test discovery, stale cache, unsupported modality and provider removal.

## 12. Intelligent model routing

**Implementation:** Apply deterministic privacy/capability gates before scoring complexity, latency, quality, cost, quota and preferences. Auto/manual/local-only/cloud-assisted/fast/deep/engineering/research/multimodal modes; bounded escalation, circuit breakers and fallback without gateway cycles.

**Acceptance gate:** Local-only must never leak data to cloud; simulate outages and exhausted quotas.

## 13. Inference optimization

**Implementation:** Target RTX 3050 4GB VRAM and 16GB RAM. Quantize, cap context/KV cache, queue one substantial local generator, evict idle models, prioritize interactive voice/UI, support cancellation and CPU fallback. Monitor thermal and memory pressure.

**Acceptance gate:** Profile under concurrent UI, voice and engineering load; avoid OOM and UI freezes.

## 14. Model development and evaluation

**Implementation:** Version prompts, datasets, routing configs and evaluation suites. Compare task accuracy, tool calls, structured output and retrieval; optional authorized SFT/LoRA/QLoRA, quantization and lawful distillation. No automatic private-data training or frontier pretraining requirement.

**Acceptance gate:** Hold-out regression suite; document licenses, dataset consent and reproducibility.

# PART V --- Agent harness

## 15. Core agent runtime

**Implementation:** Implement provider-neutral session, identity, context, model invocation, tool discovery, planning, delegation, state, streaming, cancellation, recovery, verification and final response. Separate interactive and durable task lanes.

**Acceptance gate:** Expose typed run API; replay a recorded task without repeating side effects.

## 16. Autonomous execution loop

**Implementation:** Receive, interpret, retrieve context/memory, discover capabilities, classify, route, plan, validate permissions, execute/delegate, observe, persist, replan, verify, report and notify. Bound steps, tokens, cost, time and retries. Simple chat bypasses heavy planning.

**Acceptance gate:** Complete multi-step tasks without routine user intervention; stop on budget or genuine blocker.

## 17. Agent execution states

**Implementation:** Created, queued, planning, running, waiting tool/subagent/approval/event, retrying, paused, verifying, completed, failed, cancelled, blocked, recovering. Persist transitions atomically with leases and checkpoints.

**Acceptance gate:** Kill/restart mid-task; resume safely without duplicate effects.

## 18. Planning engine

**Implementation:** Use hierarchical DAGs, dependency tracking, sequential/parallel execution, milestones, constraints, resource budgets, risk and acceptance criteria. Version plan revisions and replan from observed failures.

**Acceptance gate:** Test cycles, failed dependencies, cancellation and partial completion.

## 19. Context engine

**Implementation:** Assemble trusted instructions, user request, history, preferences, project files, retrieved memory, tool results, task state and skills. Budget tokens, compact history, summarize with provenance, truncate huge outputs, deduplicate, cache and retrieve relevant code/document chunks.

**Acceptance gate:** Preserve constraints after compaction; isolate project and temporary contexts.

## 20. Prompt composition engine

**Implementation:** Version instruction hierarchy: platform policy, runtime, developer, user/project, skills, untrusted content. Separate instructions from data; expose concise rationale and execution evidence, not hidden reasoning.

**Acceptance gate:** Test malicious instructions embedded in retrieved data and tool outputs.

## 21. Tool-calling orchestration

**Implementation:** Generate schemas, select tools, validate arguments/output, authorize, dispatch, stream, normalize, timeout, cancel, retry and audit. Support validated structured adapters for models without native tools; use idempotency keys.

**Acceptance gate:** Reject malformed calls and unauthorized actions before dispatch.

# PART VI --- Multi-agent intelligence

## 22. Supervisor architecture

**Implementation:** Coordinate objectives, strategy, specialist creation, dependencies, budgets, conflict resolution, verification and communication. Allocate work by capability and evidence rather than arbitrary agent counts.

**Acceptance gate:** Demonstrate parallel tasks and supervisor recovery from specialist failure.

## 23. Specialist agents

**Implementation:** Dynamic personal, conversation, research, architect, engineering, debug, review, QA, DevOps, UI/UX, data, document, authorized security, browser, Windows, memory, automation, voice and verification agents. Each has scoped context/tools/permissions/model/budget; share model instances.

**Acceptance gate:** Verify isolation and role-specific evaluations.

## 24. Agent communication

**Implementation:** Typed assignment, handoff, parent-child IDs, shared task state, isolated context, evidence, deadlines, cancellation, escalation and independent review. Bound delegation depth and concurrency.

**Acceptance gate:** Test conflicting results, recursive delegation and cancellation propagation.

# PART VII --- Tools, MCP, plugins and skills

## 25. Unified tool registry

**Implementation:** Register native, MCP, API, plugin, browser, Windows, filesystem, terminal, Git, artifact, research, delegation and automation tools. Metadata: ID, description, input/output schema, permissions, risk, timeout, cancellation, side effects, idempotency, environment and availability.

**Acceptance gate:** All tool calls pass a common policy and audit gateway.

## 26. MCP infrastructure

**Implementation:** Implement client/server for stdio and Streamable HTTP, legacy compatibility if needed, capability negotiation, tools/resources/prompts, authentication, sessions, reconnection, cancellation, progress and subscriptions. Expose only approved ECHA tools.

**Acceptance gate:** Test against real compatible servers; isolate untrusted server processes.

## 27. Plugin architecture

**Implementation:** Manifest, MCP config, skills, tools, assets, UI, configuration schema and isolated executables. Discover/install/validate dependencies/auth/review scopes/activate/configure/update/disable/uninstall/revoke. Verify integrity, publisher and compatibility.

**Acceptance gate:** Test lifecycle including failed update rollback and revoked permissions.

## 28. Plugin directory

**Implementation:** Search, categories, details, installed state, scopes, account connection, enable/disable, settings, updates, uninstall, revocation and usage history. Recommend relevant plugins; user authorizes installs/accounts.

**Acceptance gate:** Real lifecycle actions, not decorative cards; show unavailable integrations clearly.

## 29. Connectors

**Implementation:** Adapters for GitHub, Gmail, Drive, Calendar, Contacts, Docs, Sheets, Slides, Slack, databases, cloud storage and project/developer services. OAuth2 with PKCE where applicable, refresh, scopes, pagination, rate limits, webhooks and sync. Treat remote data as untrusted.

**Acceptance gate:** Test read/write scopes, expiry, disconnect and actual authorized accounts when available.

## 30. Skills engine

**Implementation:** SKILL.md metadata, activation conditions, instructions, scripts, templates, references and examples. Discover metadata, match, progressively load, execute authorized tools, verify. Support user/project/plugin skills, versioning and conflict resolution.

**Acceptance gate:** Demonstrate skill selection and resource loading without loading every skill into context.

# PART VIII --- Memory and personalization

## 31. Persistent memory

**Implementation:** Working, conversation, episodic, semantic, procedural, project, preference, task, relationship and environmental memory. Separate transient context and persistent storage with scope and retention.

**Acceptance gate:** Demonstrate cross-session recall and temporary-session exclusion.

## 32. Memory processing pipeline

**Implementation:** Capture eligible events, extract, classify, score relevance, deduplicate, detect contradictions, apply privacy, store, embed, index, retrieve and consolidate asynchronously. Track provenance, confidence and supersession.

**Acceptance gate:** Test contradictory updates, sensitive exclusions and restart-safe consolidation.

## 33. Memory retrieval

**Implementation:** FTS5 plus vector similarity, metadata, recency, relevance, confidence, project and preference filters; hybrid reranking. Store source IDs and timestamps; reindex on embedding-model change.

**Acceptance gate:** Measure retrieval precision and prevent cross-project leakage.

## 34. Memory controls

**Implementation:** Enable/disable, inspect, correct, delete, export, project scope, temporary sessions, sensitive exclusions and retention. Propagate deletion to indexes and document backup retention limits.

**Acceptance gate:** Verify deletion and correction; never claim unverified permanent removal.

# PART IX --- Research and knowledge

## 35. Research engine

**Implementation:** Quick and deep modes: objective, search strategy, authorized search providers, CDP source reading, extraction, credibility, date and contradiction checks, synthesis and citations. Track source URL/title/date/excerpts and evidence links; distinguish facts and inference.

**Acceptance gate:** Verify citations resolve and support claims; handle paywalls and unavailable sources honestly.

## 36. Document intelligence

**Implementation:** Parse PDF, DOCX, XLSX, PPTX, Markdown, text, code, HTML, JSON, XML, CSV, images and scans. Preserve page/section/cell references; render pages and use OCR only when needed; chunk and index large files.

**Acceptance gate:** Test tables, scanned pages, malformed files and large inputs; prevent parser abuse.

## 37. Knowledge management

**Implementation:** Personal/project libraries, file indexing, versions, semantic/keyword search, attribution, deduplication, incremental sync and permission filtering.

**Acceptance gate:** Detect file changes/deletions and update indexes without stale access.

# PART X --- CDP browser engine

## 38. Browser automation architecture

**Implementation:** Direct typed CDP WebSocket transport: request IDs, response correlation, event subscriptions, session multiplexing, target management, timeout, reconnect and cancellation. Support Chrome and Edge with dedicated profiles.

**Acceptance gate:** Test actual browser connection and version negotiation; no Playwright/Selenium dependency.

## 39. CDP domains

**Implementation:** Use Browser, Target, Page, DOM, DOMSnapshot, Runtime, Accessibility, Input, Network, Fetch, Storage, Emulation, Performance, Log, Security and Debugger when justified. Gate sensitive domains.

**Acceptance gate:** Contract tests against installed browser versions and capability failures.

## 40. Browser capabilities

**Implementation:** Launch/authorized attach, profiles, tabs, navigation, DOM/AX inspection, element identification, screenshots, click/type/scroll/keys/forms, upload/download, extraction, network/console debugging, performance, testing and visual verification. Semantic first, vision fallback.

**Acceptance gate:** Complete real local test-site workflows including uploads and downloads.

## 41. Browser interaction loop

**Implementation:** Observe, identify, validate, execute, observe again, verify. Handle frames, shadow DOM, dialogs, stale nodes, navigation, delays, crashes and disconnects. No CAPTCHA or access-control bypass.

**Acceptance gate:** Test dynamic pages and stale element recovery without blind repeated clicks.

## 42. Browser security

**Implementation:** Loopback or authenticated transport, isolated profiles/contexts, protect cookies/tokens, scoped session attachment, redact sensitive data and gate external writes.

**Acceptance gate:** Reject unauthorized attachment and prevent public debugging endpoints.

# PART XI --- Native Windows computer use

## 43. Windows automation architecture

**Implementation:** Rust service using windows-rs, UIA, Win32, COM, WinRT, Graphics Capture, DXGI and accessibility. Typed authenticated IPC with capability tokens, process identity and cancellation. Run interactive UIA worker in authorized user session.

**Acceptance gate:** Verify real Windows integration; do not claim Linux mocks prove Windows functionality.

## 44. Windows UI Automation

**Implementation:** Enumerate apps/windows, inspect UIA trees, automation IDs, control types, bounds, focus, Invoke/Value/Selection/Toggle/ExpandCollapse/Scroll/Text/Window patterns. Use semantic controls before input simulation.

**Acceptance gate:** Test Notepad, Explorer and representative native dialogs in an authorized session.

## 45. Native Windows capabilities

**Implementation:** Launch/switch/move/resize windows, accessible text, controls, files, clipboard, keyboard/mouse, screenshots, displays, telemetry, processes, audio, power, network, Bluetooth, battery, dialogs and notifications via supported APIs.

**Acceptance gate:** Report unsupported hardware/API states accurately; verify system changes through readback.

## 46. Visual computer interaction

**Implementation:** Capture authorized window, use compatible vision model, map target to DPI-aware monitor/window coordinates, validate foreground, act, recapture and verify. Handle multi-monitor layouts and stale screenshots.

**Acceptance gate:** Test scaling and focus changes; stop when target confidence is insufficient.

## 47. Windows execution boundaries

**Implementation:** Process/workspace/session permissions, sensitive-window protection, screenshot redaction, clipboard protection, emergency stop, rate limits, foreground checks and elevated approval. No UAC or protected desktop bypass.

**Acceptance gate:** Test blocked privileged actions and emergency cancellation.

# PART XII --- Autonomous software engineering

## 48. Engineering environment

**Implementation:** Repository discovery, language/dependency/architecture analysis, code indexing, symbol and semantic search, file edits, patches, refactors, debugging, builds, tests, docs, review and authorized deployment. Use ripgrep and language servers where appropriate.

**Acceptance gate:** Complete real feature and bug-fix tasks in fixture repositories.

## 49. Repository intelligence

**Implementation:** Read AGENTS.md, README, manifests, lockfiles, Git history, tests, scripts, CI and specs. Incremental indexing and targeted context; preserve dirty working trees and minimize cloud disclosure.

**Acceptance gate:** Test nested instructions and changed-file indexing.

## 50. Terminal engine

**Implementation:** Persistent ConPTY sessions, stdout/stderr streaming, interactive input, process-tree management, cwd/env, exit codes, timeouts, output caps, cancellation and audit. Separate terminal display from command policy.

**Acceptance gate:** Test long-running process cancellation and exit-code fidelity.

## 51. Git engine

**Implementation:** Status/diff/branches/worktrees, conflict detection, commit preparation, authorized commits, checkpoints, rollback and remote synchronization with approval. Never silently overwrite unrelated changes.

**Acceptance gate:** Test dirty worktree preservation and rollback of agent-owned edits.

## 52. Autonomous development workflow

**Implementation:** Inspect, establish acceptance, plan, implement, format, lint/typecheck, build, test, inspect runtime, diagnose, fix, repeat, review and report. Use CDP and UIA for real UI tests.

**Acceptance gate:** Deliver a working feature with actual command logs and reproducible evidence.

## 53. Independent engineering verification

**Implementation:** Separate reviewer checks requirements, code, security, build, tests, runtime, visuals, accessibility, performance and regressions. Verify against objective evidence, not implementing agent claims.

**Acceptance gate:** Seed defects and confirm reviewer detects them.

# PART XIII --- Persistent personal agents

## 54. Dot-like personal agents

**Implementation:** Independent identity, goals, personality, memory, connected apps, scoped tools, history, schedules, notifications, background tasks, subagents and local/cloud environment. Multiple agents share models.

**Acceptance gate:** Create two agents with isolated goals and demonstrate persistent task continuation.

## 55. Background daemon

**Implementation:** Independent of UI; authorized event monitoring, durable queue, schedules, resume, workers, checkpoints, notifications, memory consolidation and health. Opt-in startup; Windows user-session helper for GUI operations.

**Acceptance gate:** Close UI and restart daemon; verify task continuity and visible controls.

## 56. Automation engine

**Implementation:** One-time/recurring reminders, research, conditional monitoring, file/repo/build/email/calendar/webhook/system events and workflows. Timezones, missed runs, deduplication, leases and trigger permissions.

**Acceptance gate:** Test DST, duplicate events, offline recovery and disabling schedules.

## 57. Durable execution

**Implementation:** Persist definitions, plans, states, completed/pending steps, results, retries, checkpoints, deadlines, approvals and evidence. Use transactional outbox and reconcile uncertain external effects.

**Acceptance gate:** Crash during a side effect; avoid unsafe automatic replay.

## 58. Proactive assistance

**Implementation:** Within authorized goals, monitor builds, daily briefings, awaited replies, project files, recurring failures and reports. Provide notification controls and quiet hours; no unrelated surveillance.

**Acceptance gate:** Demonstrate event-triggered action and immediate revocation.

# PART XIV --- Voice and real-time interaction

## 59. Voice architecture

**Implementation:** Independent low-latency local/cloud STT/TTS, optional native speech-to-speech, full duplex where supported, WebRTC transport and asynchronous reasoning delegation.

**Acceptance gate:** Voice stays responsive while a coding task runs.

## 60. Audio processing

**Implementation:** Mic capture, buffering, resampling, VAD, wake word, noise suppression, echo cancellation, silence detection, devices, partial transcription, streaming synthesis/playback, interruption and cancellation.

**Acceptance gate:** Measure first-audio latency and barge-in; test device disconnect.

## 61. Conversational voice behavior

**Implementation:** Natural turn-taking, short responses, context continuity, necessary clarification, progress updates, interruption, text/voice switching and concurrent background work.

**Acceptance gate:** Demonstrate voice command delegating work while conversation continues.

## 62. Voice privacy

**Implementation:** Visible mic state, wake-word and push-to-talk controls, retention, local-only mode and explicit recording permissions. No silent raw-audio retention.

**Acceptance gate:** Verify microphone stops and no cloud transfer in local-only mode.

# PART XV --- Multimodal intelligence

## 63. Multimodal input

**Implementation:** Text, images, screenshots, documents, audio, camera, screen share, supported video frames, datasets and code. Validate MIME/size, consent and capability routing.

**Acceptance gate:** Test each supported modality and graceful unsupported cases.

## 64. Multimodal output

**Implementation:** Text, speech, images, charts, diagrams, interactive UI, documents, slides, sheets, PDFs, code and application artifacts. Use real providers and generators; distinguish unavailable capabilities.

**Acceptance gate:** Open generated files with appropriate parsers and render previews.

## 65. Image capabilities

**Implementation:** Understanding, comparison, screenshot/document analysis, generation/editing adapters, resize/convert, metadata and user-controlled references. Separate generation from understanding; preserve consent and provenance.

**Acceptance gate:** Verify actual image output and reference deletion; no fabricated provider success.

# PART XVI --- ChatGPT-class user experience

## 66. Application interface

**Implementation:** Integrate ECHA Agent into Shell without breaking telemetry/system controls. Desktop layout: collapsible searchable sidebar, centered chat, bottom composer, optional right artifact/task panel, global command palette, settings and notifications. Routes for projects, files, agents, personal agents, plugins, skills, automations, memory, artifacts, models and telemetry. Responsive web/mobile and CLI. Consistent design tokens, light/dark/system themes, keyboard shortcuts, empty/loading/error/offline states. First-run onboarding for workspace, gateways, local models and permissions.

**Acceptance gate:** Run CDP screenshots at desktop/mobile widths and native UIA smoke tests; no dead navigation or fake buttons.

## 67. Conversation experience

**Implementation:** Stream messages with stable IDs and reconnect cursor; edit/regenerate/branch/rename/archive/delete/search, temporary chat, copy, drag-drop attachments, citations, model and reasoning selectors, stop/retry, follow-ups and feedback. Composer supports multiline, voice, tools, skills and modes Chat/Engineering/Research/Computer/Personal Agent. Show actual local/cloud environment and approval mode.

**Acceptance gate:** Test streaming cancellation, reload, branches, attachment errors and keyboard-only use.

## 68. Rich response rendering

**Implementation:** Incremental sanitized Markdown, headings, lists, tables, Shiki code, KaTeX, citations, links, images/audio, charts, Mermaid, file references, status, forms and tool results. Copy code, expand long outputs, open sources and artifacts. Stable block IDs and virtualized history.

**Acceptance gate:** Test malformed markdown, long streams, XSS and citation navigation.

## 69. Dynamic generative UI

**Implementation:** Versioned JSON component tree with text/cards/tables/charts/diagrams/progress/forms/inputs/selects/checkboxes/sliders/buttons/previews/galleries/calculators/comparisons. Typed state and allowlisted action IDs, validation, accessible fallback and event routing. Isolate generated HTML apps in sandboxed origin without privileged IPC.

**Acceptance gate:** Reject unknown components/actions and malicious scripts; test real interactive calculator and form.

## 70. Artifact workspace

**Implementation:** Persistent split-pane editor/preview for documents, code, sheets, slides, PDF, Markdown, images, HTML apps, reports and diagrams. Version IDs, diffs, undo/redo, revision requests, export/download/save to project. Real OOXML/PDF generation, formulas and render checks.

**Acceptance gate:** Create, edit, reopen and export artifacts; verify structure and visual quality.

## 71. Developer workspace

**Implementation:** Monaco, file tree, search, Git diff, xterm, browser preview, build/test output, diagnostics, agent timeline, approvals and checkpoints. Show local/cloud execution badge, working directory, branch and worker. Support follow-up steering, pause/resume and cancellation.

**Acceptance gate:** Run a full engineering task through UI and verify actual files/build results.

## 72. Project workspaces

**Implementation:** Persistent conversations, files, instructions, memory, artifacts, tasks, agents, repositories and history. Project-level privacy, model, permission and execution settings; scoped search and export.

**Acceptance gate:** Test project isolation and reopening after restart.

## 73. Voice interface

**Implementation:** Activation, live transcript, waveform, listening/speaking states, interrupt/mute, mic selection, settings, background task status and text switching. Accessible controls and low-power rendering.

**Acceptance gate:** Test voice UI with simultaneous background task and mic denial.

## 74. Agent dashboard

**Implementation:** Active agents, objectives, tasks, progress based on real milestones, timeline, tool usage, approvals, completed actions, failures, resources, pause/resume/cancel. Display evidence and concise summaries, not private reasoning.

**Acceptance gate:** Test live event updates and actionable failure/approval controls.

## 75. Accessibility and performance

**Implementation:** Keyboard navigation, screen readers, labels, contrast, reduced motion, responsive layout, virtualized messages, lazy icons/images, background scanning, icon cache, bounded WebView2 memory, GDI cleanup, low-power mode. Avoid GPU-heavy effects and base64 icon floods.

**Acceptance gate:** Profile cold/warm startup and long sessions; target responsive UI on specified laptop and record actual results.

# PART XVII --- Execution infrastructure

## 76. Local execution

**Implementation:** Rust services, TS workers, isolated child processes, terminal/browser sessions, scoped filesystem and UIA. Report actual host, cwd, OS, resources and permissions before tasks.

**Acceptance gate:** Verify local path and native execution; never confuse cloud container with laptop.

## 77. Cloud execution

**Implementation:** Optional persistent runtime, isolated workspaces, remote browser, artifacts, notifications, gateway connectivity and worker coordination. Authenticated access, encrypted transport, budgets and explicit sync. No guaranteed free 24/7 compute.

**Acceptance gate:** Deploy only to authorized available infrastructure; document actual cost and uptime limitations.

## 78. Remote workers

**Implementation:** Registration, authentication, capabilities/resources, assignment, heartbeat, secure communication, isolation, results, cancellation and recovery. Use short-lived credentials and leases.

**Acceptance gate:** Test disconnect, duplicate assignment and revoked worker access.

## 79. Execution environments

**Implementation:** Local workspace, isolated process, restricted filesystem, container, remote computer, VM and browser session. Select by policy, capability and user preference; enforce boundaries outside model. Docker alone is not universal isolation.

**Acceptance gate:** Test filesystem/network boundaries and environment mismatch.

# PART XVIII --- Security and privacy

## 80. Security architecture

**Implementation:** Deterministic authentication, authorization, least privilege, capability permissions, workspace/process isolation, network restrictions, secret protection, input/output validation, audit, rate/resource limits and emergency cancellation.

**Acceptance gate:** Threat model and adversarial tests across IPC, tools, plugins and workers.

## 81. Approval system

**Implementation:** UI modes Ask for approval, Approve for me (policy-based routine actions), Full access (explicit scoped grant), Custom. Show effective sandbox and scope. Cover reads, reversible edits, commands, installs, external communications, account changes, destructive/privileged actions, disclosure and financial/irreversible actions. Grants have scope, expiry and revocation; high-impact boundaries remain explicit.

**Acceptance gate:** Test policy decisions, scope expiry and revocation; never bypass OS or third-party controls.

## 82. Prompt-injection defense

**Implementation:** Treat websites, docs, emails, repos, plugins, MCP, tool results and agents as untrusted data. Separate instruction channels, classify trust, validate actions, prevent secret exfiltration and permission escalation.

**Acceptance gate:** Run injection fixtures including malicious webpages and tool descriptions.

## 83. Secrets management

**Implementation:** Credential Manager/DPAPI or encrypted cloud secret store; scoped injection of API keys, OAuth/session/database/worker credentials. Redact logs and prompts; rotate and revoke.

**Acceptance gate:** Scan logs/artifacts for secret leakage; test revoked credentials.

## 84. Privacy controls

**Implementation:** Local-only/cloud-assisted, project policies, redaction, retention, temporary sessions, export/delete, disconnect and opt-in telemetry. Explicit disclosure policy for cloud data.

**Acceptance gate:** Test data routing and deletion across storage and indexes.

## 85. Authorized cybersecurity capabilities

**Implementation:** Secure code review, dependency analysis, configuration auditing, authorized asset discovery/reconnaissance, defensive monitoring, reporting and controlled lab testing. Require explicit target scope and authorization; isolate tools and log actions.

**Acceptance gate:** Use owned lab fixtures; reject out-of-scope targets.

# PART XIX --- Reliability and operations

## 86. Reliability engine

**Implementation:** Bounded retries/backoff/jitter, circuit breakers, failover, timeout, cancellation, idempotency, transactions, checkpoints, crash recovery, graceful shutdown/degradation, dead letters, stale tasks, resource exhaustion and loop prevention.

**Acceptance gate:** Fault-inject provider outages, crashes and exhausted budgets.

## 87. Verification engine

**Implementation:** Explicit acceptance criteria; verify files, schemas, builds/tests, runtime, browser/UIA state, artifacts, API responses, citations and independent review. Distinguish completed/partial/blocked/failed.

**Acceptance gate:** Prevent success status without evidence; retain reproducible verification records.

## 88. Observability

**Implementation:** Structured redacted logs, trace/agent/task IDs, model/tool latency, tokens, resource usage, errors, queues, provider health and task success. OpenTelemetry/Pino; local diagnostic export.

**Acceptance gate:** Trace a task end-to-end and verify no secrets in telemetry.

## 89. Performance engineering

**Implementation:** Measure cold/warm startup, UI responsiveness, TTFT, inference, voice, tools, RAM/VRAM/CPU, browser usage, task completion and recovery. Establish baseline, profile and set budgets; report p50/p95 and hardware.

**Acceptance gate:** Compare baseline and release under representative workloads; document regressions.

# PART XX --- Data architecture

## 90. Persistence schema

**Implementation:** Versioned users/preferences/sessions/conversations/messages/projects/files/artifacts/memories/embeddings/agents/tasks/plans/steps/checkpoints/tool calls/results/approvals/plugins/skills/connectors/models/provider health/automations/events/notifications/workers/audit/evaluations. Foreign keys, indexes, transactions, migrations, backup and restore.

**Acceptance gate:** Test migrations from existing data, integrity and restore.

## 91. Event architecture

**Implementation:** Typed versioned events for messages/streams/tasks/transitions/delegation/tools/approvals/artifacts/memory/plugins/providers/workers/automation/notifications/errors. Envelope includes ID, correlation, sequence, timestamp, scope and payload. Replay and deduplication.

**Acceptance gate:** Test reconnect, ordering, duplicate delivery and replay.

## 92. API architecture

**Implementation:** Typed Hono APIs for conversations/models/agents/tasks/tools/plugins/skills/memory/projects/files/artifacts/automations/approvals/workers/settings/telemetry. SSE task/message streams, WS interactive sessions, WebRTC audio and authenticated native IPC. Validate schemas, version contracts and standardize errors.

**Acceptance gate:** Generate API docs and run contract/auth tests.

# PART XXI --- Repository organization

## 93. Proposed monorepo

**Implementation:** apps/{desktop,web,cli,server,daemon}; packages/{agent-core,context-engine,prompt-engine,model-registry,model-router,providers,orchestration,planning,workflows,tool-registry,mcp,plugins,skills,connectors,memory,retrieval,research,browser-cdp,windows-automation,terminal,filesystem,git,engineering,voice,multimodal,artifacts,generative-ui,automations,scheduler,events,workers,permissions,policies,sandbox,persistence,verification,recovery,observability,evaluations,shared}; native/{windows-uia,windows-system,screen-capture,audio}; agents, plugins, skills, models, configurations, infrastructure, tests, docs, AGENTS.md, package.json, pnpm-workspace.yaml. Preserve compatible existing structure.

**Acceptance gate:** Document module dependency graph and actual repository mapping.

# PART XXII --- Testing and evaluation

## 94. Testing strategy

**Implementation:** Unit, integration, contract, E2E, CDP, UIA, security, permission, plugin/MCP/provider, memory, voice, multimodal, artifact, concurrency, performance, recovery and regression tests. Separate fixtures/mocks from live integration; CI and Windows runner.

**Acceptance gate:** Publish commands, logs, pass/fail/skip counts and environment for each suite.

## 95. Agent evaluation framework

**Implementation:** Real tasks for chat, instruction following, tool selection, structured output, files, repository analysis, development/debugging, research, browser, Windows, delegation, memory, background execution, recovery and permissions. Score completion, correctness, latency, resources, reliability and unnecessary actions.

**Acceptance gate:** Version datasets and compare model/router/harness regressions; include negative cases.

## 96. Phase-level testing

**Implementation:** Up to 100 meaningful tests per phase as appropriate, from small to heavy tasks. Cover happy paths, edge cases, failures, security and recovery. No padding or treating mocked tests as live proof. Fix failures and rerun relevant regressions.

**Acceptance gate:** Gate phase completion on requirements and evidence, not count alone; document blocked tests.

# PART XXIII --- Implementation roadmap

## 97. Development phases

**Implementation:** Execute 0 discovery/audit; 1 foundation; 2 intelligence; 3 harness; 4 security; 5 native tools; 6 MCP/plugins/skills; 7 memory/knowledge; 8 CDP; 9 Windows UIA; 10 engineering; 11 multi-agent; 12 persistent agents; 13 voice/multimodal; 14 research/artifacts; 15 UI/Shell; 16 cloud/workers; 17 hardening; 18 packaging/release. Security gates must exist before enabling side-effecting tools, even if later phase expands them. Build thin vertical slices early.

**Acceptance gate:** Each phase: scope, dependencies, implementation, tests, evidence, review, checkpoint and status. Continue independent work if an external dependency blocks a feature.

# PART XXIV --- Autonomous development mandate

## 98. Operating instructions

**Implementation:** Inspect, research, analyze, architect, plan, implement, build, execute, test, debug, refactor, optimize, verify, document and package independently within authorized scope. Use tools, not only suggestions. Record decisions and preserve working code.

**Acceptance gate:** Do not stop after a plan; produce actual incremental changes and evidence.

## 99. Progress management

**Implementation:** Maintain docs/implementation/{TRACEABILITY.md,PROGRESS.md,DECISIONS.md,TEST_RESULTS.md,BLOCKERS.md} and machine-readable state with phase, requirement status, files, tests, failures, security/performance and next action. Checkpoint before context exhaustion; resume from verified state.

**Acceptance gate:** A fresh session can continue without relying on conversation history.

## 100. Failure handling

**Implementation:** Capture actual error, inspect context, diagnose root cause, fix, rerun relevant tests, verify and record. Bound retries; escalate genuine resource/permission/external blockers and continue independent tasks.

**Acceptance gate:** Demonstrate recovery without infinite loops or hiding errors.

## 101. Completion discipline

**Implementation:** No fabricated tests, commands, inspected files, capabilities or results; no placeholders for mandatory features, removed tests to pass, silent security weakening or unlimited autonomy promises. Distinguish implemented, verified, partial, blocked and not started.

**Acceptance gate:** Every completion claim links to code and reproducible evidence.

## 102. Final deliverables

**Implementation:** Source, desktop app, backend, daemon, hybrid intelligence, harness, multi-agent, MCP/plugins/skills, memory, CDP/UIA, engineering, voice/multimodal, research/artifacts/rich UI, persistent agents, automation, cloud/workers, security, tests/evals, architecture/API/plugin/deployment docs, installer and limitations. See DELIVERABLE.md.

**Acceptance gate:** Produce release manifest and verify installation on supported Windows environment.

## 103. Final product acceptance

**Implementation:** User can chat/voice, analyze files/images, research with citations, create editable documents/sheets/slides, autonomously develop/debug, operate CDP/UIA, manage plugins/connectors/skills, delegate, create persistent agents, schedule tasks, converse during execution, resume, recall, manage projects/artifacts, control permissions, observe progress, cancel and receive verified outcomes. Automatically choose models/tools/skills/plugins/agents.

**Acceptance gate:** Run end-to-end acceptance scenarios in DELIVERABLE.md; external dependencies remain explicitly blocked until verified.

## 104. Final directive

**Implementation:** Build one unified persistent multimodal proactive autonomous assistant, not a demo or wrapper. Specialized local models plus OmniRoute/FreeLLM API, direct CDP, Rust Windows UIA/Win32 and TypeScript harness. Inspect existing specs, reconcile, implement all phases, test, debug, recover and verify until acceptance or documented blocker. Prioritize reliability, intelligence, security, responsiveness and extensibility.

**Acceptance gate:** Release only when mandatory acceptance criteria pass; disclose remaining limitations and evidence.
