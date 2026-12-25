# ECHA - Echelon Cybernetic Heuristic Aegis

ECHA is a local-first AI workspace for conversation, personal agents and software engineering. It combines an authenticated API, a responsive web workspace, bounded agent tools and native Windows capabilities. The implementation is under active development. The full product acceptance contract remains open.

## How ECHA works

The workspace brings conversations, tasks, project knowledge and engineering tools together. A user can submit a task, inspect its activity and review proposed file changes before applying them. Configured models provide reasoning and responses. The gateway controls access to project data and tools.

```mermaid
flowchart TD
  User[User] --> Web[React workspace]
  Web -->|Authenticated HTTP and events| API[Hono gateway]
  API --> Store[(SQLite projects and event journal)]
  API --> Parser[Elysia document parser]
  API --> Harness[Bounded task harness]
  Harness --> Models[Model registry]
  Models --> Local[Local Ollama]
  Models --> Remote[Configured gateway and cloud providers]
  Harness --> Tools[Validated tools and grants]
  Tools --> Native[Windows Rust services]
  Tools --> CDP[Direct browser CDP]
  Tools --> MCP[Configured MCP services]
  API --> Knowledge[Project knowledge and memory]
  Knowledge --> Store
  Harness --> Store
```

### From request to result

1. The React workspace sends an authenticated request to the local gateway. The gateway validates the request and loads the selected project.
2. The task harness selects an eligible model and offers only the tools allowed for that task. The registry checks provider capabilities and privacy settings.
3. Tool calls pass through scope and permission checks. Workspace writes are proposed for review and bound to exact file contents before application.
4. The gateway records task state and events in SQLite. The workspace reads those events to show progress, review requests and results.

### Components and boundaries

| Component | Role |
| --- | --- |
| React, TanStack Query, Radix and Tailwind | Responsive workspace, server-state queries and accessible interface controls. |
| Hono, ElysiaJS and TypeBox | Authenticated API, document parsing and runtime request contracts. |
| Model registry | Routes requests to configured providers using capability and privacy rules. Local-only is a routing policy and does not provide OS-level network isolation. |
| Rust and direct CDP | Windows services support scoped filesystem, UI Automation and terminal operations. Browser tooling uses Chrome DevTools Protocol with task-specific restrictions. |
| SQLite | Stores project state, conversations, task evidence and the event journal. |
| MCP and project skills | Supply configured tool integrations and project guidance within the implemented permission boundaries. |

The [architecture overview](docs/ARCHITECTURE.md) gives the high-level design. The [as-built architecture](docs/implementation/AS_BUILT_ARCHITECTURE.md) includes execution and trust-boundary diagrams, source links and current limitations. The [technology alignment](docs/implementation/TECHNOLOGY_ALIGNMENT.md) distinguishes implemented patterns from planned integrations.

## Explore

- [Architecture overview](docs/ARCHITECTURE.md) describes the runtime, trust boundaries and source layout.
- [Master requirements](ECHA.md), [deliverables](DELIVERABLE.md), [implementation mandate](PROMPT.md) and [system architecture](System-Architecture.md) define the product and its acceptance gates.
- [Installation and development](CONTRIBUTING.md) covers prerequisites, setup, tests and contribution workflow.
- [Roadmap](docs/ROADMAP.md) tracks the remaining product work and release gates.
- [Security policy](SECURITY.md) explains ECHA's legitimate defensive purpose and reporting guidance.
- [MIT license](LICENSE) covers the project source.

## Quick start

Install Node.js 24 or later, pnpm 12 or later, and the Rust Windows MSVC toolchain and Windows SDK for native Windows features. From the repository root on Windows, run `pnpm install --frozen-lockfile` and `pnpm run build`. Install the web dependencies with `pnpm --dir web install --frozen-lockfile`, then run `pnpm --dir web dev` alongside `pnpm run dev` in a second terminal. Configure a private `ECHA_API_TOKEN` and the provider settings described below. The [contribution guide](CONTRIBUTING.md) has verification commands and setup details.

## Project status

The source includes working vertical slices and automated tests. Local model availability, Windows native integration, external connectors and signed distribution require environment-specific verification. Release readiness is tracked in [the implementation records](docs/implementation/TRACEABILITY.md). GitHub issues are the preferred place for reproducible non-security reports.

## Runtime capabilities and configuration

ECHA includes a Windows desktop shell and a managed Windows package. The implementation records describe the current coverage and remaining acceptance work.

## Current capabilities

The public [technology alignment](docs/implementation/TECHNOLOGY_ALIGNMENT.md) explains how ECHA uses documented ChatGPT, Codex and Dots patterns. The [declarative plugin guide](docs/PLUGIN_AUTHORING.md) covers manifest authoring, review, installation and export.

- Authenticated loopback Hono API for projects, conversations, messages and event replay.
- SQLite WAL persistence with a versioned schema, foreign keys, atomic event writes and idempotent message creation.
- Durable task records with guarded state transitions, revision checks, restart readback and required completion evidence. A bounded model/tool loop and file-hash verification are implemented; a full planner and general durable worker remain pending.
- OpenAI-compatible catalog discovery plus chat and streaming adapters for Ollama, OmniRoute and FreeLLMAPI. An optional official `openai@7.72.0` SDK adapter supports the Responses API for a separately configured OpenAI cloud account, including text/streaming, validated JSON Schema output, ECHA function tools and continued function-call turns. It sends `store:false`, has bounded and task-budget-accounted retries, and primes streams before returning so a pre-token provider failure can fail over without replaying partial output. The OpenAI API key is not configured in this checkout, so only deterministic adapter tests—not real OpenAI inference—have been verified. OpenAI's model list does not report feature capabilities; an explicit `ECHA_OPENAI_MODEL_CAPABILITIES` allowlist is required before its models can be selected. The Windows launcher can load local gateway credentials from DPAPI-protected files; local-only routing excludes cloud gateways because they can forward to cloud providers.
- `ECHA_LOCAL_MODEL_CAPABILITIES` can explicitly declare capabilities for local models whose catalog omits them, for example `{"qwen3:8b":{"capabilities":["chat","tools","structured-output"]}}`. A local supervisor run is enabled only when a currently available local provider advertises or is explicitly configured with `tools`; catalog presence alone is insufficient.
- A bounded tool harness, scoped workspace reads and reviewable writes, fixed terminal workflows, MCP clients, project memory, project-local skill selection and a project-scoped FTS5 file library with current-file hash checks. The authenticated Hono API mounts an ElysiaJS document parser route using strict TypeBox validation; the React interface uses TanStack Query and Radix/shadcn-style controls.
- Local document parsing supports text, Markdown, code, HTML, JSON, XML, CSV, TSV, PDF, DOCX, XLSX, PPTX and image OCR, with bounded chunks and source references. Durable conversation attachments store validated file bytes and parsed chunks in SQLite, bind file IDs to saved user messages, resolve model context server-side, survive reload and branch copying, and follow Trash/restore/purge retention. Uploads are limited to 2,000,000 decoded bytes; unattached drafts expire after one hour. Research, document libraries, artifact editing, and the rest of the release contract remain partial.

## Run on Windows

Requires Node.js 24+ and pnpm 12+.

```powershell
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm run test
$env:ECHA_API_TOKEN = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
pnpm run dev
```

The server binds to `127.0.0.1:8766`. Keep the generated token private and pass it in `Authorization: Bearer <token>` for `/v1/*` calls. `/health` can be read without authentication. Set `ECHA_DB_PATH` to choose the database file. See `.env.example` for provider URLs and credential variable names. OpenAI is cloud-assisted only: set `ECHA_OPENAI_API_KEY` and explicitly map only supported model capabilities in `ECHA_OPENAI_MODEL_CAPABILITIES`; do not put secrets in source or Git. Without a capability declaration, the OpenAI model catalog remains visible as unselectable metadata and cannot be used for chat or tools.

### Optional live cloud voice

Set `ECHA_OPENAI_REALTIME_MODEL` to a Realtime model available to your OpenAI account and provide `ECHA_OPENAI_API_KEY` to the server through your secret manager. Restart ECHA after changing either setting. In a cloud-assisted project, open **OpenAI live cloud voice** in the conversation composer, review the disclosure and consent to each session before starting. The browser requests microphone permission and receives a short-lived credential from the authenticated gateway. The gateway requires an explicit session-consent header. WebRTC sends audio directly to OpenAI. The server key stays on the gateway.

This voice session has no project files, conversation history, task execution or tools. Stop, mute and interrupt controls are available during the session. Closing the panel, changing project or privacy, or hiding the page stops the local connection. Push-to-talk remains a separate on-device transcription workflow. Live cloud voice requires a compatible account, network access and a working microphone. Controlled lifecycle tests do not establish live provider or physical audio operation.

To enable separately billed cloud input transcription, set `ECHA_OPENAI_REALTIME_TRANSCRIPTION_MODEL=gpt-transcribe` on the server. Leave it unset to avoid the additional transcription request. The cloud voice disclosure indicates when transcription is enabled. Transcription can differ from what the voice model heard.

### Read-only GitHub connector

On Windows, run `./scripts/save-local-secret.ps1 -Name github -Prompt` to save a GitHub token with repository metadata read access using the current user's DPAPI protection. The launcher loads it on the next start. Alternatively, supply `ECHA_GITHUB_TOKEN` to the server process through your secret manager. Never put the token in a project file or a command line. A fine-grained token exposes only repositories granted to it.

Connecting a project explicitly verifies the credential with GitHub and enables read-only repository listing for that project until disconnect or server restart. Disconnect cancels pending requests and removes local consent. It does not revoke the token at GitHub. Revoke the token in GitHub settings if the credential itself should lose access. The connector does not write to repositories or grant access to autonomous tools.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness and schema version |
| GET, POST | `/v1/projects` | List/create projects |
| GET, POST | `/v1/projects/:projectId/conversations` | List/create conversations; optional `parentId` for branches |
| GET, POST | `/v1/projects/:projectId/conversations/:conversationId/messages` | List/create messages; user messages may bind up to 10 saved attachment IDs; idempotent saves require `Idempotency-Key` |
| POST | `/v1/projects/:projectId/conversations/:conversationId/attachments` | Parse and persist a bounded conversation attachment; requires `Idempotency-Key` |
| GET, DELETE | `/v1/projects/:projectId/conversations/:conversationId/attachments/:attachmentId` | Read a scoped parsed attachment; delete only while unbound |
| GET | `/v1/projects/:projectId/events?after=<sequence>` | Ordered event replay |
| GET | `/v1/projects/:projectId/knowledge` | Read the project file-index status |
| POST | `/v1/projects/:projectId/knowledge/sync` | Index or refresh a folder inside the server-authorized workspace root |
| GET | `/v1/projects/:projectId/knowledge/search?q=<terms>` | Search indexed files and withhold changed or unavailable source files |
| DELETE | `/v1/projects/:projectId/knowledge` | Clear the project index without changing source files |
| POST | `/v1/projects/:projectId/documents/parse` | Temporarily parse a bounded text or structured file and return source-referenced chunks |
| GET, POST | `/v1/projects/:projectId/tasks` | List/create task records; optional `Idempotency-Key` header |
| GET | `/v1/projects/:projectId/tasks/:taskId` | Read a task record |
| POST | `/v1/projects/:projectId/tasks/:taskId/transition` | Guarded state transition with expected `revision` |
| GET | `/v1/models` | Provider health and discovered catalog with explicitly advertised capability metadata |
| POST | `/v1/chat` | Chat; `messages`, `privacy` (`local-only` default or `cloud-assisted`), optional `model` and capability-advertised `reasoningEffort`; `projectId`, `conversationId` and saved `userMessageId` resolve attachment context server-side |

File indexing is bounded to supported text/source files, skips sensitive paths and probable secrets, and commits only after a complete scan. Search rechecks source hashes before returning results. Model requests return 503 when no permitted provider is available; provider capabilities are not inferred beyond advertised or probed evidence. Project skills are discovered from `.echa/skills/<skill>/SKILL.md`; only one matching instruction body is loaded, and skill scripts/resources are not yet executed or loaded. The remaining DELIVERABLE.md scenarios, including the desktop Shell, Windows UIA, voice, connectors, full plugin lifecycle, document/artifact generation, persistent daemon, and production packaging, are incomplete.

## Evidence and continuation

### Local agent evaluations

Run a bounded evaluation against an installed local Ollama model and save its report. The command exits with status 1 when any case fails its acceptance criteria. It can download no models and sends only the synthetic evaluation tasks to the specified loopback endpoint.

```powershell
pnpm exec tsx scripts/evaluate-agent-local.ts --model qwen2.5:3b --endpoint http://127.0.0.1:11411 --cases file-selection,untrusted-document-instructions > .data/agent-candidate.json
pnpm exec tsx scripts/compare-agent-evaluations.ts .data/agent-baseline.json .data/agent-candidate.json
```

Comparison requires matching dataset fingerprints and evidence types. Exit status 0 means no measured regressions, 1 means a regression, and 2 means invalid input or incompatible reports. A passing comparison does not establish that either report passed its tasks. Keep reports from equivalent workloads and environments when comparing latency.

See [progress](docs/implementation/PROGRESS.md), [traceability](docs/implementation/TRACEABILITY.md), [test results](docs/implementation/TEST_RESULTS.md), [decisions](docs/implementation/DECISIONS.md), [blockers](docs/implementation/BLOCKERS.md) and [machine-readable state](docs/implementation/state.json). These records distinguish verified work from partial or unstarted phases.

## Windows x64 package

From the repository root, install dependencies and build a new package directory.

```powershell
pnpm install --frozen-lockfile
pnpm release:windows .data/echa-windows-release
node scripts/test-release-install.mjs
```

The package includes the Node runtime, web interface, server dependencies and native Windows components. Run `manage.ps1 -Action Install` from the package directory, then use `-Action Start`. The package README describes sign-in, upgrade, rollback and separate data storage. The build requires Windows x64, Node 24+, pnpm and the Rust toolchain. Package output must be a new directory.

### Project-local Windows native toolchain

When an authorized MSVC x64 toolset and Windows SDK have already been extracted locally, the native build can use them for the child process only. Supply the actual paths in PowerShell.

```powershell
pnpm exec node scripts/build-windows-native-local.mjs `
  --sysroot 'C:\path\to\xwin-sysroot' `
  --msvc 'C:\path\to\VC\Tools\MSVC\14.44.35207' `
  --sdk-bin 'C:\path\to\WindowsSDK\bin\10.0.26100.0\x64' --desktop
```

The sysroot must contain `crt/lib/x86_64`, `sdk/lib/um/x86_64`, `sdk/lib/ucrt/x86_64` and the corresponding include directories. The MSVC path must contain `bin/Hostx64/x64` with `cl.exe`, `link.exe` and `lib.exe`. The SDK bin directory must contain `rc.exe`. Omit `--desktop` to build the workspace, UI Automation and terminal services only. The command uses the supplied tools for its children and makes no downloads or license decisions. Normal Visual Studio installations can continue to use `pnpm native:build` from a configured developer shell.

For repeated builds with an existing project-local toolchain, set `ECHA_NATIVE_SYSROOT`, `ECHA_NATIVE_MSVC` and `ECHA_NATIVE_SDK_BIN` to the three directories above in the current shell. `pnpm native:build`, `pnpm test` and `pnpm build` then configure their native child processes automatically. All three variables are required together. Remove them from the shell to return to the Visual Studio developer-shell environment. No global environment settings are changed.

To verify an installed copy, run `node scripts/smoke-installed-release.mjs <installed-version-directory>` from the repository. The manifest checks file integrity and is unsigned. Distribution signing and full release acceptance remain open.

## Local database recovery

See [Privacy, export and retention](docs/PRIVACY_AND_RETENTION.md) for the scope
of deletion, exports, SQLite cleanup and backup copies.

After `pnpm build`, run `node scripts/database-recovery.mjs backup <active-db> <new-backup-directory>` from the ECHA repository. To recover, run `node scripts/database-recovery.mjs restore <backup-directory>/echa.db <new-restore-directory>`. Start a separate ECHA instance with `ECHA_DB_PATH` pointing to the restored `echa.db` after verifying the recovered data. Destination directories must be new and on a filesystem that supports hard links. Use a private parent directory with appropriate access controls. A snapshot contains all database records, including personal data that may later be deleted from the active database. Retain or delete snapshots according to your recovery policy. Credentials stored separately via DPAPI are outside the database snapshot.

The running gateway serves OpenAPI 3.1 at `GET /v1/openapi.json` with the normal ECHA authentication header. It covers task creation and reads, unresolved effect review, event listing and SSE replay. See [technology alignment](docs/implementation/TECHNOLOGY_ALIGNMENT.md) for the evidence-based ChatGPT, Codex and Dot integration status. The direct OpenAI Responses adapter has no live inference verification in this environment. The local Codex App Server client and guarded engineering lane are implemented. Production execution remains gated on Windows sandbox readiness. The optional OpenAI Agents SDK is not integrated. ECHA does not claim access to private ChatGPT or Dot internals.
