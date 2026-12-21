# Architecture decisions

## D001 — Establish a new implementation root

The path explicitly named in ECHA.md, `C:\Users\ExampleUser\Desktop\AI\ECHA`, was absent. The available `ECHA-shell` is a separate Tauri v2 UI and Rust IPC project without an HTTP backend. Create the platform at the specified path and preserve the Shell until an integration can be built and regression tested. No source migration is assumed.

## D002 — Build the smallest verified vertical foundation

Use Node 24 TypeScript, Hono and built-in `node:sqlite` on this Windows machine. SQLite WAL and foreign keys are enabled. Project and conversation writes atomically append events. Explicit idempotency keys prevent duplicate message writes. The API is loopback-only and fails startup without a long token. This establishes contracts and security boundaries before side-effecting tools.

## D003 — Reconcile proposed architecture with existing Shell

System-Architecture.md proposes Hono HTTP/SSE and a React/Tauri Shell; the existing Shell README states it has only Tauri IPC. Both can coexist: the new backend serves web/CLI and the future Shell adapter calls it through a scoped local bridge. Native telemetry/system controls remain in Rust. This is a design decision, not completed integration.

## D004 — External capability claims

Gateway reachability, model capability, Windows UIA, voice, cloud and installer behavior require live evidence. They remain unverified until tested; configuration alone will not count as implementation.

## D005 — Treat loopback gateways as cloud capable

OmniRoute and FreeLLMAPI can forward requests to external providers. Their local HTTP address does not make their model execution local. The registry therefore marks them `cloud-gateway`; local-only routing permits only the Ollama adapter. Both gateways require configured keys for use. This is a deterministic privacy gate outside model reasoning.

## D006 — Keep autonomous MCP out of local-only runs until egress is enforceable

Configured stdio child processes and loopback Streamable HTTP services can initiate external network calls, and the current runtime cannot prove that they are network-isolated. Therefore autonomous tasks do not connect to MCP in `local-only` mode. In `cloud-assisted` mode only the separately configured `ECHA_MCP_AGENT_READ_TOOLS` subset is exposed through `ToolRegistry`. “Read-only” remains an operator assertion because ECHA cannot inspect or enforce server-side behavior.

## D007 — Persist terminal history, never replay interrupted commands

Persist the fixed command identifier, canonical working directory, bounded stdout/stderr events and exit metadata in the local SQLite database. On a new process boot, recover prior `starting` or `running` sessions as `interrupted`; do not respawn their command. The browser can restore the saved history and only a new explicit user action may create another session. Retain at most 250 finalized sessions for up to 30 days, and cap each session at 4096 events.

## D008 — Revalidate project knowledge against bounded source scans

Project file search uses SQLite FTS5 over an allowlist of text and source files. A sync builds a complete bounded snapshot before one transactional incremental update; interrupted, incomplete, oversized, or conflicted scans preserve the prior index. Sensitive path/content filters run before persistence, each result is revalidated against the current file identity and SHA-256 before display, and syncs use an optimistic index timestamp so an older scan cannot overwrite a newer snapshot. This is keyword retrieval only; semantic embeddings and automatic filesystem watching remain pending.

## D009 — Keep Hono as the API runtime and defer a second listener

ECHA's authenticated HTTP, event stream, static assets and direct CDP smoke currently share the verified Hono Node listener. Current Elysia Node v2 installation guidance uses the `elysia@rc` and `@elysia/node@rc` release-candidate packages and distinguishes the v1 adapter line. Adding a second listener before a voice/realtime slice would duplicate authentication, lifecycle and deployment boundaries. Revisit Elysia when implementing a measured realtime service and prove a stable Node integration first; this records an implementation sequence, not a permanent rejection of the user's requested ElysiaJS use.

## Public references consulted

- Hono documentation: https://hono.dev/docs/
- Hono WebSocket helper: https://hono.dev/docs/helpers/websocket
- TanStack Query installation: https://tanstack.com/query/latest/docs/framework/react/installation
- shadcn/ui manual installation: https://ui.shadcn.com/docs/installation/manual
- TypeBox: https://github.com/sinclairzx81/sinclair-typebox

- Elysia request handling: https://elysiajs.com/patterns/unit-test
- Elysia Node integration: https://elysiajs.com/integrations/node
- Elysia validation: https://elysiajs.com/essential/validation
- SQLite WAL documentation: https://www.sqlite.org/wal.html
- Tauri v2 documentation: https://tauri.app/start/
- MCP specification: https://modelcontextprotocol.io/specification/2025-11-25

## D010 - Use unique sync generations for file-index snapshots

knowledge_roots.generation_id is a UUID compare-and-swap token updated for every successful project sync. SQLite transaction checks the generation captured before scanning, preventing same-millisecond timestamp collisions and stale snapshot replacement. An in-process project lock rejects overlapping scans before their first asynchronous filesystem operation. Failed scans preserve the last complete index.

## D011 - Parse supported text formats locally and fail closed on unsupported binaries

The initial document parser handles bounded text, Markdown, code, HTML, JSON, XML, CSV and TSV with source references and chunk limits. It rejects malformed or oversized structures and does not attempt PDF, Office, image or OCR parsing until a dedicated bounded adapter and acceptance tests are available. This is a partial implementation record, not a completed document-intelligence claim.

## D012 - Keep query caches project scoped and user-visible UI native

TanStack Query keys include project IDs; task requests forward abort signals, refresh active tasks faster than idle tasks, and refresh from project event streams. Authentication changes clear the cache. UI primitives preserve native button/input semantics and visible keyboard focus; production CDP covers the current knowledge workflows and responsive layout.

## D013 - Keep Hono as gateway and mount ElysiaJS feature routes in process

The current user explicitly requested Hono and ElysiaJS together. Hono remains the only Node listener for authentication, API limits, events and static hosting. The document parser is an ElysiaJS sub-app mounted through `handle(Request)` after Hono authentication and bounded body middleware, with strict TypeBox validation at the request boundary. This proves the in-process route on the current Node runtime and production browser path; it does not establish every Elysia adapter, streaming mode or packaged desktop configuration. See the official [Elysia request handling](https://elysiajs.com/patterns/unit-test) and [Node integration](https://elysiajs.com/integrations/node) guidance.

## D014 - Load one project skill as bounded, lower-priority context

The initial skills slice reads metadata from project `.echa/skills/<skill>/SKILL.md`, ranks by explicit activation keywords or description overlap, resolves name/version conflicts deterministically, and loads only one selected instruction body. It rejects unsafe links and over-limit files. Skill text remains untrusted context; `allowed-tools` is inert metadata and scripts, templates, examples, references, user skills and plugin skills are not yet loaded or executed.

## D015 — Validate strict structured output before returning it

Authenticated chat accepts only a bounded provider-compatible strict JSON Schema subset. Object roots and nested objects must declare all properties required and disallow additional properties; returned JSON is validated before it is exposed, and ambiguous multi-choice responses are rejected. Unsupported schemas fail before provider access. SSE explicitly rejects structured-output requests rather than omitting validation. The implementation uses actual local Ollama inference; broader provider compatibility remains unverified. References: https://developers.openai.com/api/docs/guides/structured-outputs and https://ollama.com/blog/structured-outputs.

## D016 — Interpret per-step model-call limits as provider attempts

`maxModelCalls` bounds every actual provider completion request, including retry and failover attempts, separately from harness-turn and tool-call budgets. It blocks before dispatch when exhausted and resets for each claimed plan step. Replan reuse compares the known budget fields by value, independent of serialized property order.

## D017 — Persist assistant citations only from server-issued answer receipts

Retrieved project source content remains untrusted context, and the model can refer only to request-local labels that map to sources revalidated by ID, workspace root, file identity and indexed SHA-256. Citation markers are stripped from visible text; clients cannot submit arbitrary paths or citation rows. Non-streaming responses and a dedicated SSE citation event expose only source ID, hash and bounded line range. The server issues a short-lived in-memory receipt bound to exact answer text, project and conversation; persisting those citations requires the same receipt and an idempotency key. This deliberately means receipts expire across process restart and cannot be replayed with changed content or a different save key. A source can become stale after generation; the existing source-open route revalidates it and withholds changed content.

## D018 — Adopt public ChatGPT, Codex and Dot patterns behind ECHA boundaries

Use published OpenAI APIs and the public Codex App Server as optional integrations, while keeping ECHA's provider-neutral TypeScript harness, local-only routing, TypeBox contracts, policy broker, task/event journal and UI authoritative. Build Dot-like continuity as ECHA-owned persistent agents, memory, scheduling, connectors and activity controls. Public sources describe Dot behavior but do not document a private implementation stack or personal-Dot management API. The direct Responses provider and guarded Codex worker adapter are implemented; live OpenAI inference is unavailable and the Codex production worker remains gated on verified sandbox isolation. Project-isolated personal-agent profiles and task-history continuation are implemented as a partial REQ-054 slice; the durable opt-in daemon remains outstanding. See D019 and [Technology alignment](TECHNOLOGY_ALIGNMENT.md) for implementation and verification boundaries.

## D019 — Keep the direct OpenAI Responses provider explicit and capability-gated

Use the official `openai@7.72.0` SDK only when `ECHA_OPENAI_API_KEY` is configured, in cloud-assisted mode. The adapter sends `store:false`, converts Responses text and function-call data into ECHA's existing chat/harness contracts, and preserves function call IDs across subsequent tool turns. It disables hidden SDK retries and performs bounded retries through ECHA's provider-attempt callback; it reads a stream frame before returning so pre-token failures can fail over, but never retries after visible output. The OpenAI `/models` catalog does not advertise feature capabilities, so ECHA only routes models listed in the validated `ECHA_OPENAI_MODEL_CAPABILITIES` JSON map. The current environment has no configured `ECHA_OPENAI_API_KEY`; mocked fetch tests prove adapter mapping and policy behavior only and do not prove real inference. Local-only policy continues to exclude this cloud provider. This adapter does not integrate private ChatGPT internals, the OpenAI Agents SDK, Codex App Server, or a personal Dot API.

## D020 — Keep project source listings metadata-only and verify at open time

The Projects workspace requests at most 100 indexed-source metadata rows for the selected project. The Hono route returns only opaque source ID, safe relative path, SHA-256 and bounded file timestamps/size; it omits indexed content and configured workspace roots, marks truncation, and is authenticated with `private, no-store`. The UI labels these records as potentially stale and opens a row only after rechecking the active project, source ID and indexed hash. Content is read exclusively through the existing bounded source endpoint, which rechecks file identity, containment and SHA-256 before returning a preview. A stale file produces an accessible explanation and does not silently refresh or expose the changed contents. This uses the existing Hono/TypeBox contract, TanStack project-keyed cache and React/Radix shadcn-style UI.


## D021 — Restore focus only after the destination is committed

A project-source action changes the active workspace before its asynchronous preview completes. Focusing the destination in the fetch callback races React's commit, so preview and stale-source focus now follow committed state. Navigation origin determines whether to focus the new result or preserve the visible in-workspace trigger; closing a Projects-origin preview returns focus to the visible Developer search instead of a hidden Projects control.
