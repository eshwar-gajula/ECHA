# Specification reconciliation and existing-app inventory

**Inspected:** 2026-12-03 on the Windows development machine. This record distinguishes observed files from intended architecture. It does not establish that the old Shell or new Agent is release-ready.

## Source authority and locations

The current user mandate names the following files as the product baseline and release contract:

| Current source | Role |
|---|---|
| `C:\Users\ExampleUser\Desktop\AI\ECHA.md` | 104 numbered requirements and 19 implementation phases |
| `C:\Users\ExampleUser\Desktop\AI\DELIVERABLE.md` | Final release scenarios and acceptance gates |
| `C:\Users\ExampleUser\Desktop\AI\PROMPT.md` | Autonomous execution, evidence and checkpoint mandate |
| `C:\Users\ExampleUser\Desktop\AI\System-Architecture.md` | Current proposed technology and component baseline |

Six earlier **ECHA v3.0** specifications were found and read completely at `C:\Users\ExampleUser\Documents\Codex\2026-12-02\new-chat\`:

1. `C:\Users\ExampleUser\Documents\Codex\2026-12-02\new-chat\ECHA- complete system architecture & component design.md`
2. `C:\Users\ExampleUser\Documents\Codex\2026-12-02\new-chat\ECHA - Complete Implementation Roadmap.md`
3. `C:\Users\ExampleUser\Documents\Codex\2026-12-02\new-chat\ECHA - Engineering Refinements & Reliability Specifications.md`
4. `C:\Users\ExampleUser\Documents\Codex\2026-12-02\new-chat\ECHA - Technology Stack & Build specifications.md`
5. `C:\Users\ExampleUser\Documents\Codex\2026-12-02\new-chat\ECHA - multi-agent system Architecure & design specifications.md`
6. `C:\Users\ExampleUser\Documents\Codex\2026-12-02\new-chat\ECHA - Prompt.md`

That directory also contains `ECHA - Interactive Architecture.html`, a design artifact. The six Markdown files are the five engineering specifications referenced by the older v3.0 prompt plus that prompt itself. Their location resolves the earlier missing-specification search blocker. They remain useful design constraints where compatible with the current mandate. When they disagree, follow the current user's ECHA.md / DELIVERABLE.md / PROMPT.md requirements and record the technical choice and its evidence. A design difference alone does not satisfy an acceptance gate.

## Explicit reconciliation

| Topic | v3.0 requirement | Current baseline and observed code | Resolution / required proof |
|---|---|---|---|
| Agent HTTP framework | ElysiaJS on Node, after compatibility proof. | `System-Architecture.md` proposes Hono; the new Agent foundation already runs Hono on Node 24 with typecheck, tests and a real loopback HTTP test. | Keep Hono for the working foundation because the newer architecture proposes it and it is verified locally. Keep route contracts independent of Hono; add runtime schemas. Record this as a deliberate departure from v3.0, and verify streaming, security and Tauri packaging before release. No Elysia compatibility proof has been run. |
| Runtime contracts | TypeBox schemas and validation at every trust boundary. | The new foundation uses manual route checks and TypeScript types. | Implement shared versioned runtime schemas and test malformed IPC/API/model/MCP inputs. Existing manual checks are not equivalent to the full v3.0 requirement. |
| Roadmap | Fourteen phases, numbered 0–13. | `ECHA.md` defines nineteen phases, numbered 0–18. | Use the current 19 phases for checkpoints. Map older concerns into them: v3.0 Shell-Agent bridge → current foundation/UI/Shell work; v3.0 policy/accounts → current security and connectors; v3.0 registry/MCP → current tools and plugin phases; v3.0 model routing → current intelligence; v3.0 supervisor/coding/specialists → current harness, engineering and multi-agent; v3.0 memory/RAG → current memory/research; v3.0 automation/voice/integrations → current CDP, Windows and voice; v3.0 release validation → current hardening and packaging. An older phase label never overrides a current acceptance gate. |
| Agent roles | One Supervisor, six initial specialists: Research, Coding, Document Intelligence, Security, Automation, Testing and Review. No separate Planning, RAG or OSINT agents. | Current ECHA.md lists a broader eventual specialist inventory. | Start with the v3.0 six as logical roles under one Supervisor; add broader roles as needs and tests justify. Planning stays with Supervisor, RAG and routing are shared services, and OSINT remains scoped Research work. No specialist receives independent authority. |
| Tool authority | Every native/MCP operation passes the custom registry, grants, exact approval when needed, validation and audit. | The older Shell React UI invokes Rust commands directly. The new backend has no tool registry yet. | Keep legacy controls behind a compatibility boundary until a scoped Agent policy bridge exists. Do not expose the Shell's direct privileged handlers to model output or imported MCP tools. |
| Secret and account storage | OS credential store; SQLite contains only safe references. | The foundation uses environment keys for optional gateway adapters. | Treat environment configuration as a development transport only; implement OS-protected storage before connected-account or packaged release claims. Never copy key values into documentation, logs or prompts. |
| Product shape | Single-user, local-first Tauri desktop. Optional cloud inference does not imply hosted multi-user ECHA. | Current ECHA.md also asks for optional cloud/workers and responsive web/CLI. | Build local desktop first while keeping web/CLI on the same authenticated backend. Hosted and remote-worker features require separate identity, tenant and transport security evidence. |

## Existing implementation inventory

### ECHA Shell

Observed path: `C:\Users\ExampleUser\Desktop\F-END\ECHA-shell`. It is a Tauri v2 / React / Rust project with `package-lock.json` and `src-tauri/Cargo.lock`; it is **not a Git repository** in the inspected location. No files in it were changed during this audit.

| Component | Source evidence | Reuse condition |
|---|---|---|
| Window and application lifecycle | `src-tauri/src/lib.rs`, `src/App.tsx`, `src-tauri/tauri.conf.json` | Preserve native Shell behavior; add authenticated Agent lifecycle/IPC and regression tests. Current close event opens a power modal. |
| CPU/RAM/process telemetry | `src-tauri/src/telemetry.rs`, React telemetry hooks | Useful native read-only capability. It emits every 3 seconds; GPU is explicitly reported as **not monitored**, not as a measured zero. |
| ConPTY terminal | `src-tauri/src/commands/pty.rs`, `src/components/Terminal/Terminal.tsx` | Reuse only after command policy, session scope, cancellation, audit and process cleanup are enforced. |
| Installed-app scanner and file browser | `src-tauri/src/scanner/`, `src-tauri/src/commands/scanner.rs`, `src-tauri/src/commands/fs.rs` | Reuse scanning and UI patterns after path/resource grants. `fs_nav.rs` currently accepts arbitrary `target_path` without a workspace boundary. |
| Windows settings, power and hardware controls | `src-tauri/src/commands/{system,power,launcher}.rs`, HUD controls | Retain user-facing behavior, add exact approvals and readback tests for consequential changes. Do not infer working hardware control from source alone. |
| Contract checks | `scripts/check-contracts.mjs`, `scripts/check-hardware-contracts.mjs` | Run as baseline before integration and extend with Agent IPC and policy tests. Existing checks are static, not native acceptance proof. |

### Integration risks observed in source

- `src-tauri/tauri.conf.json` sets `app.security.csp` to `null`; establish a restrictive content security policy before exposing remote or generated content.
- `src-tauri/src/lib.rs` registers native commands directly for React `invoke()`. `src/utils/tauriCommands.ts` includes terminal and system controls. The v3.0 rule that UI cannot directly invoke privileged handlers is not yet enforced in this Shell.
- `src-tauri/src/commands/powershell.rs` interpolates supplied command text into `powershell -Command` and specifies `-ExecutionPolicy Bypass`. It is not a suitable autonomous tool boundary; introduce a scoped, policy-checked execution path and preserve the existing manual terminal separately until verified.
- `src-tauri/src/scanner/fs_nav.rs` accepts arbitrary directory paths; traversal or out-of-scope reads must be denied by the Agent policy before autonomous use.
- The Shell has no Agent sidecar supervision, per-launch Agent credential, task event stream, or restart reconciliation. Its README explicitly describes a Tauri IPC application without a separate HTTP backend.
- Native Windows build, installed-app behavior and hardware controls were not verified in this read-only audit. The Shell README itself distinguishes static checks from native acceptance testing.

### ECHA Agent

No pre-existing ECHA Agent source repository was found under the inspected `C:\Users\ExampleUser\Desktop` development directories or `C:\Users\ExampleUser\Documents\ECHA\workspace` (empty at inspection). The new implementation at `C:\Users\ExampleUser\Desktop\AI\ECHA` is currently the Agent foundation. This is a scoped search result, not proof that no historical copy exists elsewhere on the machine.

## Next integration evidence

1. Run the older Shell's static checks and Windows build without modifying its source; record results and any baseline failures.
2. Introduce versioned runtime contracts, protected Shell-Agent IPC and lifecycle monitoring in an isolated integration branch or project copy.
3. Put terminal, filesystem and system-control calls behind a policy broker with grants, exact approvals, cancellation and audit before Agent access.
4. Verify one integrated desktop vertical slice with conversation/task events while confirming telemetry and manual Shell controls still work.

## 2026-12-11 Dots-inspired interaction and schedule slice

The supplied ChatGPT/Codex/Dots technology and experience breakdown is treated as a public capability reference, not a source for private product internals. ECHA's React/TanStack/Radix-shadcn-style interface keeps Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox as distinct workspaces; schedule creation and review are integrated with authenticated Hono/TypeBox APIs, SQLite persistence and actual daemon events. The schedule form clearly marks one-time-only scope, exposes IANA time zones and DST decisions, requires separate consent for local unattended execution, and explains when ECHA is offline. Direct CDP verified this real UI/API behavior. The ECHA product remains partial against the broader master specs; this slice does not claim recurring/event automation, full Dot parity, or actual scheduled model inference.

REQ-057 recovery now treats unresolved external effects as a hard task-lease boundary after startup reconciliation. A fault-injected filesystem effect confirms that ECHA blocks uncertain work and surfaces a task-specific Inbox review rather than treating the model/tool result as success. The local effect journal and idempotency key do not provide a distributed transactional outbox for arbitrary third-party APIs; that remains a release requirement.


## 2026-12-11 REQ-058 reconciliation

The ChatGPT/Codex/Dots reference and ECHA §58 support an activity-centered personal assistant with visible background work, project-scoped events, notification controls and explicit revocation. This slice implements only future project task transitions to failed or blocked; it does not claim arbitrary file/web/email/calendar monitoring, recurring schedules, OS notifications or full Dot behavior. Follow-up tasks remain reviewable and use the existing shared Harness/daemon policy. Local test-adapter cancellation is recorded separately from production CDP, which verified real event persistence but started no model inference. Public APIs and interaction patterns guide the integration; private ChatGPT/Codex/Dot internals remain unknown and are not inferred.

## 2026-12-12 supplied ChatGPT, Codex and Dots technical breakdown

The complete user-pasted technical breakdown and Dots-inspired seven-screen layout were read. Treat its React/Next.js/Tailwind/shadcn/TanStack/Hono/Elysia/TypeBox matrix as the user's design guidance, not as a verified description of OpenAI's private stack. This checkout is already React + Vite + TypeScript + Tailwind + Radix/CVA shadcn-style primitives + TanStack Query, with a Node/Hono API gateway, selected ElysiaJS handlers, TypeBox contracts, SQLite, Rust native components and direct CDP. Keep this compatible working architecture; do not migrate to Next.js based on a pasted assumption.

The seven requested workspaces are Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox, alongside the ECHA personal agent. Their current UI is data-backed by scoped APIs and persisted agent/task/event/review state. The mobile quick-navigation row has five visible, distinctly named controls with at least 48 px hit targets at 320 px and 390 px. Connected Apps currently means the project plugin catalog; external OAuth connectors remain unimplemented. Activity events are real persisted events, not static animation. These are evidence-backed partial UI capabilities, not full Dots parity.

Public Codex source and protocol documentation inform the local App Server integration. Public Dots documentation informs durable agents, background work, memory, activity and approval behavior. Neither source reveals the private ChatGPT or Dots internal frontend/runtime stack, so no private implementation details are asserted. References: [Codex App Server architecture](https://openai.com/index/unlocking-the-codex-harness/), [Codex Rust workspace](https://github.com/openai/codex/blob/main/codex-rs/Cargo.toml), [Dots overview](https://learn.chatgpt.com/docs/dots), [Dots tasks and memory](https://learn.chatgpt.com/docs/dots/tasks-and-memory).

### 2026-12-12 generated mini-app security reconciliation

REQ-069 now accepts a user-explicit, strict-schema `html-app` component. It does not widen the `srcdoc` shell policy: generated source is posted to an authenticated API and served once from a short-lived opaque capability route with a child CSP, `sandbox allow-scripts`, no shared origin, no ECHA bridge, no conversation/project/file/API-token data and no persistence. The app can navigate its own frame away, so the user-facing warning names that boundary. The built browser test attaches to Chromium's OOPIF target and verifies the sandbox properties. This closes only the standalone HTML launch slice, not broader model-output-quality or assistive-technology acceptance. Relevant platform references: [W3C CSP Level 3](https://www.w3.org/TR/CSP/#security-inherit-csp), [MDN iframe sandbox](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe).

## 2026-12-13 Dots-inspired browser activity slice

The supplied ChatGPT/Codex/Dots breakdown asks for a calm assistant workspace with distinct Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox screens, and an Activity Center that reflects real agent work. The existing React/Vite/Tailwind/Radix-shadcn-style/TanStack UI and Hono/Elysia/TypeBox backend remain in place; the exact private OpenAI product stacks are not publicly established, so no internal stack is inferred.

This Phase 8 slice connects a reviewed local browser destination to the selected task and to persisted, redacted Activity, with the user decision in Tasks. The built application was exercised through direct CDP at desktop and mobile sizes. Connected Apps still represents project plugin lifecycle; external OAuth connectors, successful file transfers and full Dot parity remain unimplemented.

## 2026-12-14 selected-project indexed sources

The supplied Dots-inspired Projects screen now shows a bounded project-owned index of source metadata alongside saved conversations and artifacts. It follows the requested quiet, assistant-centered interaction and makes staleness visible; source contents are not embedded into the project list. The existing React/Vite/TypeScript, Tailwind, Radix/CVA shadcn-style, TanStack Query, Hono, TypeBox, SQLite and direct-CDP stack remains authoritative. The screen opens through the existing developer source preview, which rechecks project identity and the exact indexed hash before reading. This is one project-workspace vertical slice, not complete file/repository/agent management or broad Dot parity.

## 2026-12-13 Home status integration from the Dots-inspired design

The supplied design asks that background work be easy to monitor and that Activity represent real agent behavior. ECHA Home now reads its actual opt-in daemon status endpoint, shows authorized queued-work counts and maps status failures to retryable UI. The management action opens the existing Personal Agents worker controls, and the production CDP fixture checks label/API agreement and mobile hit sizing. This keeps the React/Vite/TanStack and Hono/Elysia/TypeBox architecture already required by ECHA's specifications; it does not infer OpenAI's private product stack. The daemon is optional and default-off, so the interface says when background work is off rather than suggesting always-on execution. REQ-055/066 remain partial.

## 2026-12-13 Home daemon status semantics follow-up

Review clarified that `running` means a live daemon lease and `activeTaskId` identifies active task execution. The current Home interface now distinguishes disabled, enabled-but-starting, ready/idle, working, attention, checking and unavailable states. Its rendered foreground contrast is verified against the opaque card surface. This refines the supplied Dots-inspired Activity Center request while preserving ECHA's specified React/Vite/TanStack and Hono/Elysia/TypeBox stack. Production CDP uses local deterministic fixtures and does not claim model inference.

## 2026-12-13 CDP capability negotiation

ECHA now validates the isolated browser's advertised protocol and required command/event surface before connecting, then prevents later calls to unadvertised commands. This meets the current metadata/capability gate for CDP 1.3 and an installed Edge runtime. It does not imply broad backward compatibility: upstream CDP documentation states it does not guarantee backward compatibility. Accessibility, DOMSnapshot, screenshots, uploads/downloads and the remaining browser acceptance gates are still open.

## 2026-12-13 Dots-inspired browser accessibility activity

The Activity Center now receives a real task-scoped event when the local Harness reads an approved page's accessibility summary. The browser tool is read-only, optional by negotiated CDP capability and local-only; it exposes bounded role/name/description summaries while dropping identifiers, control values and value-bearing subtrees. Activity reports the outcome without storing page text. This extends the requested inspectable personal-agent activity loop without claiming screenshots, general desktop/browser control, remote browsing or private OpenAI implementation details.

## 2026-12-14 Dots-inspired selected-project content

The supplied seven-screen design asks Projects to hold conversations and documents inside an independent workspace. The Projects screen now lists actual selected-project conversations and saved artifact metadata, with exact navigation into the existing Chat and Artifacts workspaces. Queries are keyed and cancelled by project identity; list rows omit content and workspace paths. A production direct-CDP run verified two-project isolation, exact opening of a non-first artifact and mobile stacking at 390px. This closes only the conversation/artifact browsing slice; indexed source files, agent membership, broader project search/export and full workspace acceptance remain open.


## 2026-12-14 Dots-inspired project source browsing

The supplied personal-assistant design treats Projects as a workspace for its own files, conversations and results. ECHA now shows selected-project indexed-source metadata without leaking content or absolute roots and opens source text only through the exact-hash preview route. Focus behavior follows the real workspace transition. The Dots-like visual model does not change the specified React/Radix, TanStack Query, Hono/Elysia and TypeBox architecture, and no private OpenAI implementation detail is inferred.

## 2026-12-14 — Dots-inspired Home → Activity → Tasks → Inbox journey

The pasted interface concept requests an assistant-centered Home, a chronological real Activity Center, a task workspace and an Inbox with explicit decisions. The current React/Vite/Tailwind/Radix-shadcn-style/TanStack Query client and Hono/TypeBox API were retained. The direct-CDP production smoke now follows one Home-created task through its saved event, exact Tasks detail, persisted clarification, explicit Inbox answer and separately requested continuation. This verifies continuity across those surfaces while leaving all applicable requirement statuses Partial. The model turn uses a deterministic local adapter and is not provider inference. Other supplied screens remain implemented as separate data-backed workspaces, with broader acceptance still open.

## 2026-12-14 Dots-inspired Developer workspace and public technology boundaries

The attached “Complete technical breakdown: ChatGPT, Codex, and Dots” recommends React/TypeScript, Tailwind, Radix/shadcn-style accessible components, TanStack Query, streaming events, an agent harness, model/tool routing, durable tasks and project-scoped activity. Its Next.js recommendation is advisory; ECHA's master architecture and actual application use React/Vite with Hono/Elysia/TypeBox and SQLite, so the implementation retains that compatible existing stack instead of re-platforming. The attachment explicitly says ChatGPT and Dots private production stacks are not established; ECHA records public Codex interfaces and observed user-facing capabilities, not invented private internals. A new Developer route is distinct from Chat, project-scoped and backed by real task, status, terminal and review APIs. Production direct-CDP verifies the project switch and ensures prior output and grants do not carry into the next workspace. This is one integrated UI slice; it does not satisfy the full 104-requirement product contract.
