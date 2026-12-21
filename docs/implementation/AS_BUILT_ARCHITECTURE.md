# ECHA as built

## Dependency boundaries and provider replacement

`pnpm check:architecture` parses the selected pure contract and policy modules with the pinned TypeScript 5.9 compiler API. It rejects dependencies outside that domain set, unapproved external modules, nonliteral dynamic dependencies and cycles. The allowlist is intentionally explicit in `scripts/check-architecture.mjs`. Infrastructure modules remain outside this initial boundary and require further coverage. The compiler API version is pinned separately from the TypeScript build compiler because the APIs can change across major versions. The [TypeScript compiler API guide](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) describes the parser used here.

`test/provider-replacement.test.ts` exercises the same authenticated chat API with two interchangeable local provider configurations using controlled transports. This verifies the API and dependency inversion contract without changing the UI. Actual provider inference is verified separately in the recorded live probes.

This is the current implementation map for requirement 006. The release contract and architecture specification describe the intended product. The diagrams below describe the paths present in the repository and distinguish product gaps from verified behavior.

## Components

```mermaid
flowchart LR
  Web["React workspace and API client"] --> Api["Hono gateway"]
  Api --> Db["SQLite store and event journal"]
  Api --> Parser["Elysia document parser"]
  Api --> Router["Model registry"]
  Api --> Harness["Bounded task harness"]
  Api --> Terminal["Bounded terminal sessions"]
  Api --> Knowledge["Project knowledge index"]
  Api --> Memory["Opt-in memory pipeline"]
  Harness --> Router
  Harness --> Tools["Tool registry and grants"]
  Harness --> BrowserTask["Task-scoped read-only browser"]
  BrowserTask --> Cdp["Direct CDP with request interception"]
  BrowserTask --> Db
  Harness --> Skill["Project skills and declarative plugin guidance"]
  Tools --> Workspace["Workspace capability"]
  Tools --> Mcp["Configured MCP client"]
  Workspace --> Native["Windows Rust N-API add-on"]
  Harness --> Db
  Knowledge --> Db
  Memory --> Db
  Terminal --> Db
  Web -->|"Bounded file bytes and idempotency key"| Api
  Parser -->|"Validated bytes, parsed chunks and references"| Db
  Web -->|"Saved userMessageId"| Api
  Api -->|"Server-resolved untrusted attachment context"| Router
  Cdp --> Browser["Isolated Chrome or Edge"]
  Smoke["Production smoke runner"] --> Browser
  Browser --> Web
```

- The web entry point mounts React and TanStack Query, and the gateway serves the production assets and authenticated REST and SSE routes. [Web entry](../../web/src/main.tsx) · [Web API client](../../web/src/api.ts) · [Node entry](../../src/main.ts) · [Gateway](../../src/api.ts)
- The task harness selects guidance and dispatches admitted operations. The native add-on provides handle-relative workspace operations on Windows. [Harness](../../src/harness.ts) · [Tool registry](../../src/tools.ts) · [Skills](../../src/skills.ts) · [Plugin contracts](../../src/plugins.ts) · [Native loader](../../src/native-workspace.ts) · [Rust filesystem](../../native/workspace-fs/src/windows_fs.rs)
- Data and document processing are separate from model selection. [SQLite store](../../src/storage.ts) · [Document handler](../../src/document-api.ts) · [Knowledge index](../../src/knowledge-index.ts) · [Memory pipeline](../../src/memory-pipeline.ts) · [Model registry](../../src/models.ts) · [Terminal sessions](../../src/terminal-sessions.ts)
- Conversation uploads are parsed before storage; schema 24 keeps bounded original bytes, source-referenced chunks, and idempotency records in SQLite. User messages bind attachment IDs transactionally, and chat resolves only attachments linked to the scoped saved user message. Parsed content remains untrusted model context; the browser sends IDs and user text, not trusted extracted text. [Attachment routes and context](../../src/api.ts) · [Attachment persistence](../../src/storage.ts)
- The harness can open one user-selected loopback origin in a fresh browser profile for an authenticated local-only task. A single `browser.readPage` tool returns a bounded title/text snapshot; CDP Fetch interception rejects other origins and non-GET/HEAD requests. The event journal stores only task ID/outcome, and successful page output is redacted from the durable tool-effect result. This is a real task-level read slice, not general browser automation or an OS network sandbox; no click, form, download, screenshot, cookie or external navigation tool is exposed. [Browser task](../../src/browser-task.ts) · [Harness](../../src/harness.ts) · [CDP client](../../src/cdp.ts) · [Browser task integration test](../../test/browser-task.test.ts)

## Task execution and recovery

```mermaid
sequenceDiagram
  actor Operator
  participant Web as React workspace
  participant API as Hono gateway
  participant DB as SQLite journal
  participant Run as Task harness
  participant Model as Configured model
  participant Tools as Tool registry
  Operator->>Web: Queue a task
  Web->>API: Create task with bearer token
  API->>DB: Persist task and event
  Operator->>Web: Run next queued task
  Web->>API: Submit run settings
  API->>Run: Run next task for project
  Run->>DB: Claim task and bind workspace when selected
  Run->>Model: Send objective and enabled tool schemas
  Model-->>Run: Return tool request or text
  opt Tool request is admitted
    Run->>Tools: Dispatch scoped operation
    Tools->>DB: Record claim and outcome
    Tools-->>Run: Return result or error
  end
  alt Model reports completion
    Run->>DB: Record verifying state and evidence
    Operator->>Web: Submit independent verification evidence
    Web->>API: Verify task
    API->>Run: Check persisted scope and claims
    Run->>DB: Record verified completion or blocked state
  else Process restarts with unfinished execution
    API->>DB: Mark pending effects uncertain and interrupted tasks blocked
  end
  Web->>API: Read or reconnect to project events
  API->>DB: Read events after cursor
  API-->>Web: Return ordered events
```

Task execution is currently request driven and bounded. A restart does not replay interrupted tool effects. Verification for workspace claims checks the persisted workspace identity and file evidence. [Run, verify and event routes](../../src/api.ts) · [Harness](../../src/harness.ts) · [Startup reconciliation](../../src/main.ts) · [Restored database tests](../../test/database-recovery.test.ts)

## Trust boundaries

```mermaid
flowchart LR
  Browser["Browser and operator input"] -->|"Loopback HTTP and bearer token"| Gate["Request validation and project lookup"]
  Gate -->|"Scoped request"| Runtime["Gateway and task harness"]
  Runtime -->|"SQL parameters and project keys"| Data["Private SQLite data"]
  Runtime -->|"Explicit capability and approval"| Files["Selected Windows workspace"]
  Runtime -->|"Allowlisted tool and scoped grant"| MCP["Configured MCP process or HTTP service"]
  Runtime -->|"Route selected by provider kind and privacy"| Model["Local model or configured gateway"]
  Model -->|"Untrusted tool request"| Policy["Tool validation and decisions"]
  MCP -->|"Untrusted result"| Runtime
  Policy --> Runtime
  Files -->|"Untrusted text"| Runtime
  Doc["Selected document bytes"] -->|"Bounded upload and validated format"| Parse["Document parser"]
  Parse -->|"Bytes, parsed chunks and source references"| Data
  Browser -->|"Saved userMessageId"| Runtime
  Runtime -->|"Read scoped stored chunks"| Data
  Data -->|"Untrusted, source-labelled context"| Model
```

- The API bearer token gates `/v1/*`. Project lookups and separate tool grants enforce narrower scopes behind that boundary. The browser is a local client, with a single operator token rather than a multiuser identity system. [Gateway](../../src/api.ts) · [Tool policy](../../src/tools.ts)
- Model routing excludes providers marked as cloud gateways in local-only mode. This route filter is not an OS network sandbox, and operators must point the local provider configuration at a trusted local service. MCP servers and tool outputs are separate trust surfaces. [Model registry](../../src/models.ts) · [MCP configuration](../../src/mcp-config.ts) · [MCP HTTP transport](../../src/mcp-http.ts)
- The native filesystem anchors operations to the authorized root identity. Its documented Windows rename limitation remains an acceptance gap for competing processes with directory write access. [Workspace identity](../../src/workspace-boundary.ts) · [Native filesystem limitations](../../native/workspace-fs/README.md)

## Local deployment

```mermaid
flowchart TB
  subgraph Host["Windows host"]
    Browser["Chrome or Edge browser"] -->|"Loopback, same origin in production"| API["Node 24 process on 127.0.0.1"]
    API --> Assets["Vite build in web/dist"]
    API --> SQLite["SQLite in configured local data path"]
    API --> Addon["Compiled Windows workspace add-on"]
    Addon --> Workspace["Authorized local workspace"]
    API --> Ollama["Configured local Ollama endpoint"]
    API --> Gateway["Optional locally configured gateways"]
    Launcher["PowerShell launcher"] --> API
    Recovery["Local recovery CLI"] --> Snapshots["Validated database snapshots"]
    SQLite --> Recovery
  end
  Gateway -.-> External["Configured upstream services"]
```

The normal build produces a Node service and production web assets. The Windows filesystem add-on is built from the Rust crate. SQLite recovery snapshots are produced through the local command and restored to a new directory; backup can read committed data while the source service is live. [Build scripts](../../package.json) · [Web build](../../web/package.json) · [Launcher](../../scripts/start-local.ps1) · [Native build](../../scripts/build-native-workspace.mjs) · [Recovery CLI](../../scripts/database-recovery.mjs)

## Recorded cross-layer evidence

| Path | Evidence recorded in the repository |
| --- | --- |
| Browser → authenticated gateway → SQLite | Checkpoint `976b617`: backend and web builds, focused API contracts, production CDP pagination with 50 messages initially and 51 after loading the older page. |
| Browser → authenticated attachment upload → parser/SQLite → saved message → model context → preview | Checkpoint `0c9ead1`: 244 root tests, 48 web tests, 9 focused attachment tests and production direct-CDP upload/send/reload/preview/focus restoration with a deterministic test provider; not live inference. |
| Browser → plugin grant and settings → task harness → Ollama | Checkpoint `ec1cab4`: production browser run selected a granted plugin skill and Ollama returned the expected saved configuration through a task tool result. The task entered verifying. |
| Tasks UI → authenticated run API → Harness → isolated Chrome/Edge → task journal | Source checkpoint `8d1107c`: actual-browser fixture opens an exact loopback URL, reads visible text through the registered tool, blocks POST and cross-origin requests, verifies safe persisted event payloads and redacted effect output. Deterministic local model adapter; not production inference or full browser automation. |
| Restored database → startup reconciliation → API and SSE | Checkpoints `58e3256` and `e422e12`: production restored startup blocks the interrupted task, replays one uncertain-effect event, and accepts an audited review without changing execution state. |
| Browser/orchestration boundary | Existing CDP fixture demonstrates direct browser control. Autonomous browser delegation is a separate acceptance gate. |

Evidence and limitations are recorded in [TEST_RESULTS.md](TEST_RESULTS.md). Reproduce the production path from the repository root with `pnpm build`, `pnpm --dir web build`, and `node web/scripts/smoke-cdp.mjs --production --live-inference` when a supported local browser and Ollama model are available. These commands are prior evidence references, not tests run while writing these diagrams.

## Remaining architecture gates

The installed Windows desktop and Shell bridge, independent background daemon and scheduler, distributed workers, native UI Automation, concurrent voice, broader multimodal workflows, and operational telemetry remain separate product gates. The architecture contract requires deployment and cross-layer evidence for those paths as they become available. See [TRACEABILITY.md](TRACEABILITY.md) and [QUEUE.md](QUEUE.md).
