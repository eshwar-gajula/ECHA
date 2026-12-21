# Local model infrastructure — 2026-12-03

## 2026-12-21 actual local vision probe

Ollama 0.40.25 ran on an isolated loopback port with a project-local Moondream 1.8b model under .data/vision-models. Actual synthetic-image inference passed through the authenticated project API and the streaming registry path, recognizing the red shape. A short question returned an empty response. A descriptive prompt succeeded. The service was stopped after verification. The model files occupy approximately 1.74 GB and are retained for repeatable local vision testing. They are ignored by Git.

To repeat with the project-local model, start Ollama with OLLAMA_HOST set to 127.0.0.1:61624 and OLLAMA_MODELS set to the absolute .data/vision-models path. In a second terminal set ECHA_PROBE_VISION_URL to http://127.0.0.1:61624/v1 and ECHA_PROBE_VISION_MODEL to moondream:1.8b, then run pnpm run probe:project-vision. The probe accepts only a loopback URL and sends a synthetic image. Stop the isolated service when finished.

## 2026-12-20 project-local native toolchain

After explicit user authorization, xwin 0.10.0 extracted Windows SDK 10.0.26100 and VC 14.44.17.14 under ignored `.data/toolchain-probe`. The Rust-bundled LLVM linker passed a native link-and-run probe with scoped environment settings. Fresh builds passed for workspace-fs, windows-uia and terminal-pty. Desktop-shell still requires a compatible C++ compiler. No global toolchain settings were changed.

## 2026-12-20 live provider recheck

`probe-native-ollama.ts` passed actual loopback chat, streaming, structured output and tool calling. The latest `probe-provider-capabilities.mjs` run passed all five checks for FreeLLMAPI. Its stream contained seven content events and a completion marker. OmniRoute discovery passed, but inference returned HTTP 429 and the circuit opened. The cloud probes used only synthetic prompts and process-scoped credentials. These checks do not establish general model quality.

## 2026-12-20 live capability recheck

Actual ECHA registry requests passed discovery, chat, streaming, structured output and tool calls for local Ollama qwen2.5:1.5b at 127.0.0.1:11411 and FreeLLMAPI auto. The FreeLLMAPI stream used seven content events and nine chunks. Earlier attempts timed out or returned one content event. OmniRoute catalog discovery passed, while chat returned HTTP 429 and the circuit opened. Credentials remained in process scope. These narrow probes do not establish general provider quality or availability.

These are local Windows observations. Credential values were never printed or committed. The four files under `.data/` contain current-user DPAPI ciphertext, are ignored by Git, and have ACLs restricted to the current user and SYSTEM.

## Ollama

- Installed executable: `C:\Users\ExampleUser\AppData\Local\Programs\Ollama\ollama.exe`.
- Actual listener: `127.0.0.1:11411`; the earlier `11434` assumption was wrong for this host.
- Installed models: `qwen2.5:1.5b`, `qwen2.5:3b`, `nomic-embed-text:latest`.
- Live `qwen2.5:1.5b` inference returned HTTP 200 with `READY`. An OpenAI-compatible `/v1/chat/completions` request also returned HTTP 200. JSON mode produced a parseable `{"answer":7}` and required tool calling produced `add_numbers({"a":2,"b":3})`. An SSE request returned four frames, including two text deltas, with first text at 116 ms on a warm model. The first cold native request took 7.6 s; these are individual observations, not latency distributions.

## FreeLLMAPI

- Listener: port 3001. Existing local unified API key was read from its SQLite settings table in process and encrypted for ECHA at `.data/freellmapi.key.dpapi` by `scripts/save-local-secret.ps1`.
- Authenticated `/v1/models`, `/readyz` and `/livez` all returned HTTP 200; catalog had 333 entries. The database reported 59 enabled healthy and six enabled unknown upstream key rows.
- Live `auto` chat returned HTTP 200 and `READY.` in 2.49 s. SSE returned six frames and `STREAM.`. JSON mode returned a parseable answer of 7; required function calling returned `add_numbers`.

## OmniRoute

- Listener: `127.0.0.1:20128`. The existing management password in its own `.env` authenticated locally; a management session read the catalog and completed an `auto` chat. This session is not used by ECHA at runtime.
- Created a dedicated `ECHA local integration` inference key through the local management API, with no management scopes, a 90-day expiry and a $1 daily usage cap. Its plaintext was captured only in process and encrypted at `.data/omniroute.key.dpapi`. Authenticated `/v1/models` returned HTTP 200 with 2,144 entries. Live `auto` chat returned HTTP 200 and `READY` via `gpt-5.4-mini` in 18.8 s.
- Revoke the dedicated key in OmniRoute **API Manager → API Keys → ECHA local integration**. Revoking the FreeLLMAPI unified key would affect other clients, so do not rotate it solely for ECHA without reviewing those clients.

## Secret loader and user-supplied template backup

Run `powershell -NoProfile -File scripts/start-local.ps1 -Mode dev` from the ECHA repository. It decrypts the two operational `.data/*.key.dpapi` files into the child process environment and sets Ollama's actual URL. When `ECHA_API_TOKEN` is absent, the launcher creates a random token once and saves it as `.data/api-token.key.dpapi` with the same restricted ACL. The token is never printed on routine startup. Run `powershell -NoProfile -File scripts/show-local-token.ps1` explicitly when the user needs to enter the token in the frontend. Keep terminal history and screenshots containing that value private. DPAPI decryption works only for the Windows user who saved the files.

Two nonempty, user-supplied credential values were found in the tracked `.env.example`. They were validated in process without printing: the FreeLLMAPI value returned HTTP 200 for `/v1/models`; the OmniRoute value returned HTTP 503. Their exact original values are preserved separately as `.data/freellmapi-template-backup.key.dpapi` and `.data/omniroute-template-backup.key.dpapi`. Only those two template lines were blanked; other template content was preserved. The backups are **not** loaded by `start-local.ps1` and do not overwrite the operational credentials.

To recover a template backup, decrypt the matching `.data/*-template-backup.key.dpapi` file with the same Windows user account using `ConvertTo-SecureString` and `SecureStringToBSTR`, then place the recovered value in a secure process environment or credential store. Do not restore it to `.env.example` or another tracked file. Keep the encrypted backup until the owner confirms it is no longer needed.

The operational DPAPI files are local to this Windows profile. Back up the ECHA `.data` directory securely if the host must be restored; DPAPI ciphertext alone is not portable to another user or machine. These probes do not establish latency percentiles, provider quotas or every model's capabilities.

## Isolated ECHA end-to-end check

`pnpm run build` passed. Launched `scripts/start-local.ps1 -Mode start` on isolated port 8768 with a disposable SQLite database and no token environment variable. The launcher persisted a token; `scripts/show-local-token.ps1` retrieved it into the test process without printing it. Authenticated ECHA `/v1/models` reported Ollama available (3 models), OmniRoute available (2,139 models), and FreeLLMAPI available (333 models). ECHA `/v1/chat` returned HTTP 200 with `qwen2.5:1.5b` in local-only mode (119 ms warm) and HTTP 200 with `gemini-3.1-flash-lite` for an explicitly selected cloud-assisted model (9.23 s). The test stopped only the port-8768 listener, confirmed that port closed, and removed its disposable database files. Ports 8766 and 5173 were not touched.

The first isolated launch attempt exposed a Windows PowerShell 5.1 compatibility issue: static `RandomNumberGenerator.GetBytes(32)` was unavailable. The launcher now creates an RNG instance and uses `BitConverter`; the rerun above passed. This remains one smoke run, not a full routing or performance evaluation.

## 2026-12-04 memory, MCP and credential review

- Project memory supports explicit notes, literal search, lexical retrieval, deletion, restart persistence, project isolation and inclusion as untrusted context. Automatic capture is available as a per-project opt-in; see the phase 7 record below.
- MCP can use configured stdio or Streamable HTTP. HTTP authorization credentials remain process configuration; remote HTTP is rejected unless HTTPS is used. Only configured tool names are exposed, and each tool call is journaled without arguments. The implemented protocol versions are 2025-era revisions; modern stateless lifecycle and complete streaming behavior remain open.
- `.env.example` in the working tree now has blank provider credentials and includes blank MCP configuration fields. A prior local Git revision contained nonempty provider credential fields. No remote is configured; commit history is preserved. The existing DPAPI backups and credential rotation impact are documented in BLOCKERS.md.

## 2026-12-04 MCP autonomous tool configuration

- `ECHA_MCP_ALLOWED_TOOLS` controls the authenticated MCP API/UI allowlist. `ECHA_MCP_AGENT_READ_TOOLS` is a separate, maximum-16-name subset for autonomous task discovery; configuring a name there is an operator assertion that the server tool is read-only. ECHA cannot verify a remote or local server's actual side effects.
- Stdio and Streamable HTTP clients now reject unrecognized input-schema assertions, malformed object-root schemas and unsafe field names, validate call arguments before dispatch, and hide unsupported tools. The validator supports a deliberate bounded subset, not all JSON Schema 2020-12. Server-controlled descriptions and annotation prose are removed from model-visible schemas.
- Autonomous calls use `ToolRegistry` with project-scoped `mcp.read` grants, cancellation, idempotency and durable audit/effect events; each result is capped at 8 KiB and the task loop at 16 MCP calls. The configured read list is only exposed in cloud-assisted mode.
- Local-only autonomous runs do not connect to MCP. Current stdio child processes and loopback HTTP endpoints are not OS network-isolated, so a configured MCP server could itself forward data externally. Manual MCP API/UI calls remain available under the explicit API/UI allowlist.
- Verification used a mock model response and a real local stdio subprocess fixture, plus Streamable HTTP fixtures. Live model tool selection, a real third-party MCP server, resources/prompts, progress subscriptions and modern stateless lifecycle remain unverified.

## 2026-12-04 terminal session persistence and restart recovery

- SQLite schema version 10 stores project-scoped terminal session summaries and sequenced output events. Only the fixed command identifier and canonical working directory are persisted; stdin arguments are not recorded. Finalized session records expire after 30 days and are capped at 250, while event volume is capped at 4096 per session.
- The ECHA process has a boot-specific session owner identifier. On service startup, any persisted `starting` or `running` session from a prior boot is atomically changed to `interrupted`; an interruption event is appended, and no command is replayed. Graceful service shutdown marks live sessions interrupted and terminates their child process trees.
- Authenticated session list/detail routes restore prior output. Input and stop endpoints reject interrupted sessions. The React inspector reloads recent session history and disables interactive controls for recovered sessions.
- Verification: real SQLite migration from schema 8, restart recovery and project isolation tests passed. Production CDP smoke created a terminal session, reloaded the page, restarted the isolated ECHA service against the same database, and verified the session was interrupted with no duplicate command. The same run obtained and persisted a live local Ollama answer.
- Scope remains pipe-backed. The smoke verifies a graceful service restart; unit recovery seeds a prior-boot running row and verifies startup conversion. Native Windows ConPTY and broad terminal environment/cwd policy remain unimplemented.

## 2026-12-04 consented project-memory processing

- SQLite schema 10 adds project preferences, a durable capture queue, provenance, confidence, normalized keys, supersession links, and expiry timestamps. Automatic capture defaults off. Each project can opt in and choose 30, 90, or 365 day retention; manually entered notes remain until forgotten.
- Processing is deterministic and local. It extracts only narrowly phrased stable preferences, project facts, and decisions. Secret-like and transient messages are skipped as a whole. Jobs are project-scoped, deduplicated, recover after restart, retry at most three times, and store sanitized failure codes. Contradictory automatic memories supersede the previous active value.
- Hono memory-settings input is checked against a strict TypeBox schema (`typebox` 1.4.7); unauthenticated requests are rejected before mutation. The React panel exposes consent, retention, queue counts, provenance, confidence, expiry, and deletion.
- Verification: root tests 65/65, web tests 10/10, root and web strict typechecks and production builds passed. Direct production CDP verified a real Ollama answer, opt-in memory capture, assistant and memory persistence, API restart recovery, desktop/mobile layouts, and no browser console errors. This verifies deterministic extraction behavior, not semantic AI quality or permanent erasure from backups.
- Live inference used the local `qwen2.5:1.5b` model through the configured `ollama-custom` provider. No credential values were printed. Root production dependency audit passed after the TypeBox dependency update; the web dependency graph did not change.
# 2026-12-03 recovery verification addendum

- The launcher credential filename mismatch was fixed; provider discovery through ECHA authenticates to OmniRoute and FreeLLMAPI without printing credential values.
- Ollama remains available on `127.0.0.1:11411`; local inference and UI persistence were verified. Prior direct probes document streaming, structured JSON and tool calling.
- FreeLLMAPI actual chat through ECHA returned HTTP 200 and a validated response marker.
- OmniRoute catalog discovery returned 2,122 entries, but actual chat and stream returned HTTP 503 because no upstream provider is active. A key/catalog success is not inference verification. No provider was enabled in the shared OmniRoute installation.
- ECHA launcher only uses protected local credentials; `.data/` and environment secrets are ignored and absent from tracked files.

## 2026-12-03 current local Ollama probe

The existing listener at `127.0.0.1:11411` answered real `qwen2.5:1.5b` OpenAI-compatible requests in this session. Non-streaming chat returned content; JSON mode parsed with `x=7`; required function calling returned `add_numbers`; SSE streaming produced three data frames and `[DONE]`. These are direct local endpoint checks, not model-quality benchmarks. No credential values were read or printed.

## 2026-12-04 provider and restart recheck

- Ollama loopback inference passed with installed qwen2.5:1.5b: normal chat, SSE streaming, JSON structured output and required function tool calling. Installed local models included qwen2.5:1.5b, qwen2.5:3b, and nomic-embed-text:latest.
- FreeLLMAPI actual chat through the ECHA adapter returned HTTP 200 with the expected response marker; model discovery also succeeded.
- OmniRoute direct catalog access and actual chat passed; ECHA adapter inference via auto/best-coding also passed. One concurrent ECHA registry probe timed out transiently and catalog counts varied, so discovery reliability and timeout/retry tuning remain open.
- A fresh isolated API process restarted on the same loopback port and temporary database; both health probes returned schema 12, the child exited cleanly and the port closed. This does not resolve the full browser smoke failure at its restart stage.
- All checks used protected local credentials without printing, changing or recording credential values. No shared provider configuration was changed.

## 2026-12-04 Hono and Elysia document route verification

- ElysiaJS 1.4.32 is pinned in the root lockfile. Hono remains the only Node server and applies token authentication plus a 2.8 MB route-specific request limit before delegating `Request` handling to the Elysia sub-app.
- The Elysia route validates the exact request shape with TypeBox, caps decoded content at 2,000,000 bytes and returns bounded local parser output. It does not persist document contents or log document text.
- `node web/scripts/smoke-cdp.mjs --production --live-inference` passed against the built production service. The browser selected a Markdown fixture through CDP, submitted it with keyboard input, received chunk/source references from the real mounted route, cleared the preview, and saw an oversized file rejected before upload. The same run verified a live local model response and the existing memory/knowledge workflows.
- This is actual loopback Node/browser integration evidence for the mounted route; PDF/Office/image parsers, cloud-provider documents, performance benchmarks and packaged Shell runtime remain unverified.

## 2026-12-04 provider inference recheck

This process-level credential-safe probe supersedes the older OmniRoute success and HTTP 503 snapshots above for current status. It did not change source or provider installations and did not print, persist or report credential values or response bodies.

## 2026-12-05 structured output and gateway inference verification

- **Ollama:** The authenticated ECHA chat route passed a real JSON Schema response-format request through `ModelRegistry` to the loopback Ollama model. The response was parsed and validated against the bounded caller schema; this verifies a single local structured-output path, not broad model quality or every schema dialect.
- **FreeLLMAPI:** A credential-safe ECHA adapter probe completed actual inference and returned the expected marker.
- **OmniRoute:** Authenticated discovery remained available, but actual inference exceeded the bounded 30-second request timeout. An earlier probe returned HTTP 429. Current OmniRoute inference is not verified; the upstream/quota cause remains unknown.
- Credential values and provider response bodies were not printed. No provider installation, shared configuration or credential was changed.

- **Ollama:** `127.0.0.1:11411` returned HTTP 200. Installed models included `qwen2.5:1.5b`, `qwen2.5:3b` and `nomic-embed-text:latest`. Real `qwen2.5:1.5b` checks passed for normal chat with a validated `READY` marker, parseable JSON structured output (`answer=7`), required `add_numbers(2,3)` tool calling and SSE streaming with two nonempty text frames.
- **FreeLLMAPI:** The protected local configuration was present. ECHA's `ModelRegistry` discovered 333 models, and an actual cloud-assisted adapter chat returned HTTP success with the validated `READY` marker. This confirms a single inference request, not a quality or availability guarantee.
- **OmniRoute:** Protected local configuration and authenticated model discovery were available; `/v1/models` returned HTTP 200 with 2,098 entries, and a fresh ECHA registry probe reported it available. An actual authenticated `auto` completion returned HTTP 429, so current OmniRoute inference does not pass. The upstream/quota cause was not established. One earlier catalog probe timed out under the registry's existing 3-second deadline, which indicates discovery reliability also needs work.
- **Boundary:** The checks establish actual local Ollama and FreeLLMAPI inference. OmniRoute catalog visibility is not counted as successful inference. Historical counts, provider responses and availability vary by run; no retries or provider changes were made in this recheck.

## 2026-12-04 current-session provider probe (07:05 UTC)

- **Ollama:** Installed `qwen2.5:1.5b` passed actual local chat, SSE streaming, JSON-object output and function tool calling through `http://127.0.0.1:11411/v1`. This probe validated response markers and parsed JSON; it did not measure answer quality or latency.
- **FreeLLMAPI:** The protected DPAPI credential authenticated to the local gateway. `/v1/models` returned 333 models and a real chat-completion returned the requested marker. The credential value and response body were never printed.
- **OmniRoute:** The protected DPAPI credential authenticated to `/v1/models` (HTTP 200) and the catalog returned model aliases. A real `/v1/chat/completions` request returned HTTP 429. No current 401 was observed; the completion limit remains an upstream or quota blocker and was not altered by changing credentials.
- **Compatibility note:** The tool probe used `tools` without `tool_choice`; the [Ollama OpenAI compatibility documentation](https://ollama.readthedocs.io/en/openai/) lists `tools` but marks `tool_choice` unsupported. Ollama's [REST API documentation](https://github.com/ollama/ollama/blob/main/docs/api.md) describes streaming and JSON schema output.
- Provider checks used only loopback endpoints and protected local credentials; outputs contained provider IDs, status codes and pass/fail markers only.

## 2026-12-05 local model and integrated run recheck

- `node scripts/probe-local.mjs` rediscovered qwen2.5:1.5b on `ollama-custom` and obtained an actual `READY` chat response in 284 ms.
- A targeted tool probe returned exactly one valid `task_recordCompletion` function call with the expected evidence from qwen2.5:1.5b (598 ms) and qwen2.5:3b (13,977 ms). A less-specific first prompt yielded no tool call; do not interpret the targeted result as general tool-call reliability or model quality.
- A real SSE stream from qwen2.5:1.5b contained data frames and the requested `READY` marker.
- The built production Node app and direct Chrome CDP completed an ordered two-step local-Ollama plan and persisted its event order. The task remained `verifying` for independent review. The same run exercised persisted per-step model/tool/time limits through keyboard interaction and confirmed the stored values in the authenticated API.
- One earlier run of the identical live smoke exceeded its 120-second task gate. A diagnostic rerun passed; the timeout cause was not established. Keep complex live-task duration and variation as an open evaluation, not a provider success guarantee.
- FreeLLMAPI and OmniRoute were not reprobed in this work unit. The latest protected local probe is dated 2026-12-04: FreeLLMAPI actual inference passed; OmniRoute model discovery was authenticated but actual completion returned HTTP 429. No credential value was printed or changed.

## 2026-12-10 credential-safe provider recheck

- **Configuration and privacy:** The existing DPAPI-protected OmniRoute and FreeLLMAPI credentials were loaded only into a child-process environment using the same local secret-loading routine as `scripts/start-local.ps1`. Values, response bodies and tokens were not printed or persisted. No gateway installation or shared credential configuration was changed.
- **Ollama service:** The existing Ollama installation was present but its configured listener `127.0.0.1:11411` had stopped. With explicit local-service authorization, the existing `ollama serve` process was started hidden using a process-scoped `OLLAMA_HOST=127.0.0.1:11411`; the environment override was removed afterward, and no persistent configuration was changed. Installed models: `qwen2.5:1.5b`, `qwen2.5:3b`, and `nomic-embed-text:latest`. The server remains running.
- **Actual ECHA adapter checks:** `node scripts/probe-local.mjs` passed a real `qwen2.5:1.5b` ModelRegistry chat marker (25.493 s after restart; a separate warm request was 6.241 s). `node scripts/probe-stream.mjs` passed a real SSE marker with 3 data frames (614 ms). `node scripts/probe-structured-output.mjs` passed an authenticated Hono → ModelRegistry → Ollama JSON Schema response. An inline ESM probe calling `ModelRegistry.chatWithTools(..., 'qwen2.5:1.5b', 'ollama-custom')` generated and parsed `lookup_weather({city:'Paris'})` in 18.001 s; the tool itself was not executed.
- **Gateways:** The protected-config `node scripts/probe-gateway-inference.mjs` immediate retry passed actual ECHA ModelRegistry `auto` inference through both FreeLLMAPI and OmniRoute. The same run discovered 327 FreeLLMAPI catalog entries and 2,140 raw OmniRoute entries; a later ModelRegistry discovery reported 2,145 OmniRoute entries. The first concurrent gateway attempt exited 1 because OmniRoute discovery transiently missed while FreeLLMAPI inference passed; an authenticated catalog request followed by an immediate retry passed both providers. A direct unauthenticated environment probe that supplied no protected credentials returned 401/auth-required and is not representative of the configured ECHA route.
- **Limits:** These are individual capability checks, not model-quality, performance-distribution, quota, failover or reliability benchmarks. Only Ollama's structured-output and streaming paths were verified in this recheck; gateway streaming/structured output/tool calling, embedding quality, GPU/RAM load and circuit-breaker behavior remain unverified.

## 2026-12-10 OpenAI Responses provider availability

- The official `openai@7.72.0` Responses adapter is implemented and passed 13 deterministic contract tests plus production UI/API smoke flows. Tests cover text, SSE translation, strict JSON Schema, ECHA function tools and correlated multi-turn function output, retry budgets, pre-token failover, no replay after partial output, explicit reasoning capability mapping and rejection of incomplete/failed/non-terminal responses.
- `ECHA_OPENAI_API_KEY` is absent from the active process. No key was read or emitted. Real OpenAI inference, account access, latency, quota behavior and model capability performance are unverified. Do not count deterministic fetch fixtures as provider inference.
- The OpenAI model list does not advertise the feature capabilities ECHA needs for safe routing. `ECHA_OPENAI_MODEL_CAPABILITIES` is an explicit operator allowlist; an unlisted model remains non-routable. Local-only prompt inference remains excluded from this cloud route.
- The public Codex App Server stdio JSON-RPC task adapter and ECHA run/UI integration are implemented and fake-transport tested. Production task execution remains disabled because this host reports `windowsSandbox/readiness.status = notConfigured`; no Codex inference was attempted. Public Dots describe persistent/proactive agents and activity controls, but no public personal-Dot management API or private technology stack is claimed. ECHA's Dot-like daemon/scheduler remains outstanding.

## 2026-12-10 local Codex App Server protocol check

The installed Codex CLI accepted ECHA's initialize-only stdio probe and returned a sanitized available status. The probe sends no task or workspace content, creates no thread or turn, and starts no inference. ECHA filters ECHA/provider API-key variables from the child environment and requires its bearer token for the status route. This verifies protocol reachability on the current machine only; Codex account access, model inference, task execution, streaming events, approvals, timeout recovery during a turn, and quality remain unverified. Full task integration is the next implementation unit, not an external-service blocker.

## 2026-12-10 hardened Codex client handshake

The reusable Codex App Server client passed an actual initialize-only handshake against the installed CLI with a captured workspace identity and explicit `cloud-assisted` policy. The invocation started no thread, turn, or model inference and sent no task prompt. Command-approval payload parsing is tested against the installed CLI's generated v2 protocol types, including `command`, `humanCommand`, and `writeStdin` kinds. These checks verify transport and local protocol compatibility only; they do not prove account authorization, inference, task completion, or live approval behavior.

## 2026-12-10 Codex task slice and local sandbox status

The source tree now maps Codex App Server runs into durable ECHA task records and reviewable patch proposals. Fake-transport integration tests cover the explicit approval and independent-verification handoff. ECHA sends a bounded text-only snapshot, a restricted read-only root policy and disabled network for the agent's command sandbox. Source files are hash-checked again before ECHA accepts observations or proposals.

No real Codex account or model turn was used. The production client factory is still unavailable. A safe, synthetic-file App Server command probe is being hardened to establish whether the currently installed Windows sandbox really denies reads outside the authorized snapshot. Until that probe proves allowed and denied reads with specific results, do not treat a requested policy payload as verified enforcement. The current state therefore does not verify Codex inference or production sandbox isolation.

## 2026-12-10 verified Codex profile gate

The implemented production factory is connected to the Harness only when an explicit ECHA-managed profile is configured, startup snapshot cleanup succeeds, account metadata is usable, and the installed Windows sandbox passes readiness plus specific allowed/denied synthetic-file checks. The actual installed App Server returned `windowsSandbox/readiness.status = notConfigured`, so the probe stopped before `command/exec`. It performed no account read, credential-file read, thread creation, turn start, or model inference. The production task engine stays unavailable. Profile and task path contract coverage is fake transport and is not evidence of effective OS isolation.

After the startup gate wiring, full root tests passed 321/321, web tests passed 60/60, root/web typechecks and builds passed, and production direct-CDP smoke passed. The CDP smoke verified Codex remains disabled and no task/inference request is sent; the broader smoke verified the existing integrated application workflows without claiming live model inference.

## 2026-12-10 Codex event guard follow-up

The worker's action-event guard and truthful ECHA verification handoff are committed at `5d6f00f`. Focused tests passed 15/15, the root suite 323/323, root typecheck/build and targeted Codex-disabled direct-CDP smoke passed. The installed Windows App Server is still `notConfigured`; the check stopped before execution, account data or inference. No live Codex or OpenAI model request was made. The UIA follow-up is recorded below.

## 2026-12-10 Windows UI Automation live read-only check

The Windows `windows-rs` UIA worker now builds through `scripts/build-workspace-fs.ps1` alongside the existing native filesystem addon. It uses bounded private stdin/stdout IPC, a one-use capability, a 128 MiB per-process job memory cap, authenticated project-scoped target grants, session/user/process-creation checks, unlocked default-desktop checks, process protection/integrity checks, output/node/depth/deadline limits, password-control handling and post-inspection identity revalidation. Only control type, automation ID, geometry, focus and password state are returned; UIA text/value, clipboard, screenshot and file operations are not read.

Live Windows worker check: 19 visible windows enumerated; a test Notepad tree returned 52 controls. Production UI/API direct-CDP smoke also found and inspected a live window, rendering one control. The full Notepad enter/save/read-back acceptance, Explorer/dialogs, UIA mutation patterns and cancellation/privilege denial matrix remain open. This slice is read-only and no user text or UIA tree was sent to a model.

## 2026-12-11 local supervisor capability gate

The REQ-022 start route probes only configured `local` providers and requires a currently available model with an explicit `tools` capability. Provider-reported capabilities are retained; `ECHA_LOCAL_MODEL_CAPABILITIES` can explicitly map a local model ID to supported chat, tools, structured-output and reasoning-effort capabilities when its catalog omits them. The check does not contact cloud gateways, and an existing idempotency key returns its durable run even if later model discovery fails. The supervisor browser smoke used a deterministic test provider; this is not fresh evidence of production inference. Earlier one-off live provider checks remain historical and were not repeated in this work unit.
## 2026-12-11 actual personal-agent inference after ECHA restart

The installed Ollama service answered at 127.0.0.1:11411 with version 0.40.21. A temporary built ECHA API instance used a temporary SQLite database, a loopback-only listener, and no cloud credentials. Two authenticated, project-scoped personal agents with different goals each received one durable queued task and an immutable local-only context snapshot. After clean API shutdown and restart using the same database, both agents, goals, task histories and snapshots were read back.

A real ECHA Harness run then targeted one exact task using provider ollama-custom and model qwen2.5:1.5b under local-only privacy. The successful narrow task returned ECHA_AGENT_CONTEXT_VERIFIED and persisted state verifying. The other agent's task stayed queued. An earlier prompt variant returned prose with fabricated file evidence and did not call task_recordCompletion; the Harness safely persisted blocked rather than accepting it. A narrower retry succeeded. Temporary database/scripts were removed after graceful shutdown.

This is live local inference and durable task continuation evidence for a partial REQ-054 gate. The model-reported result still requires independent review; this does not establish model quality/reliability, gateway availability, daemon operation, schedules, or full personal-agent acceptance. No credential value was read or logged.

## 2026-12-11 REQ-055 actual local daemon inference

The built ECHA production UI/API used an isolated temporary SQLite database and a randomly generated API token. Ollama answered on `127.0.0.1:11411`; the ECHA process advertised `qwen2.5:3b` with explicit `chat` and `tools` capabilities, and the separately launched daemon received only allow-listed local configuration. No cloud provider or credential was supplied to the test.

The CDP acceptance flow granted one local-only personal-agent task in the UI, enabled the separate global daemon setting, then closed the browser and API and restarted the API against the same database. The actual qwen2.5:3b call invoked ECHA's registered `task.recordCompletion` tool successfully; durable events recorded task start, completed tool effect, transition to `verifying`, and daemon stop. The model-reported marker was present in the task's evidence. The test then revoked the one-task grant and disabled the daemon. The task remained in `verifying` for independent human review.

This verifies one real local tool-call inference through the detached daemon and task continuity across an API restart. It does not establish general model quality/latency/reliability, automatic recovery after daemon process failure, event-triggered or recurring schedules, offline misfire behavior, or the complete REQ-055/056 gate. Initial invalid tool arguments were safely rejected; the final acceptance prompt supplied the exact required schema shape. No credential value was read or logged.

The same production-CDP real-inference flow passed a second time after the daemon security-review fixes, with a fresh isolated database and task marker. It again observed the real completion-tool call after API restart and left the task in `verifying`. The reviewed status and grant controls now have OpenAPI contracts, and stop/failure cleanup clears stale active identity. This repeat run is narrow evidence, not a crash-recovery or reliability benchmark.

## 2026-12-11 scheduled personal-agent tasks

Schema 43 stores one-time personal-agent schedules in the ECHA SQLite database. The local scheduler runs inside the opt-in personal-agent daemon and promotes a due schedule only under its current lease; promotion creates one durable task and records lifecycle events. Local date/time input is resolved to a single UTC instant with the supplied IANA time zone, an explicit earlier/later choice for DST overlaps, and rejection for nonexistent DST-gap times. Misfire policy is persisted. Unattended execution remains a separate per-schedule permission and requires local-only agent/model routing plus the global daemon opt-in.

The production direct-CDP schedule acceptance flow used a fresh local test workspace and the real authenticated UI/API. It verified create, default-off background permission, disable, project Activity summaries, and all seven personal workspace screens. No model inference, gateway request, or credential lookup was part of that UI test. Recurring/event triggers and actual scheduled inference have not yet been verified.

## 2026-12-11 uncertain external-effect recovery

The REQ-057 test used a real local SQLite database and a real filesystem write as the external effect. It injected an exception after the write but before the effect result journal could finish, closed and reopened ECHA storage, expired the old task lease and invoked normal recovery. The effect persisted as uncertain, the task was blocked, and the project Inbox returned the exact review item. Reconciliation and queue claims were idempotent; a same-key invocation was rejected without repeating the write. This models the durable boundary locally; it does not claim a live third-party side-effect integration or prove a process kill at the OS level.


## 2026-12-11 REQ-058 runtime boundary

The built web application and local Hono API were exercised with the Elysia feature handler mounted through Web-standard Request/Response dispatch. Direct CDP triggered a real SQLite task-state event and observed the daemon persist one linked follow-up task and Activity notification; UI revocation then stopped its queued work. No model inference or credential lookup was performed in this browser flow. The active detached cancellation test used a deterministic local provider adapter and verified that the worker shared-store authorization policy aborts an in-flight request after trigger revocation. It is test evidence, not production inference evidence. This work unit did not recheck Ollama, OmniRoute, FreeLLMAPI or OpenAI service availability.

## 2026-12-11 voice runtime inventory

`ollama list` returned `qwen2.5:1.5b`, `qwen2.5:3b`, and `nomic-embed-text:latest`; the local health probe at `http://127.0.0.1:11434/api/tags` could not connect, so no current model inference was attempted. These are text and embedding models, not speech engines. No whisper.cpp, ffmpeg, Piper, eSpeak or SoX executable was found. A browser-local Whisper implementation is being developed so audio can stay out of provider and ECHA API requests. Live microphone capture, model download, sample transcription, first-audio latency, TTS and device-disconnect behavior remain unverified until their dedicated checks run.

## 2026-12-11 local voice speech-recognition runtime

The browser uses `@huggingface/transformers` 4.3.2 with the pinned Apache-2.0 `onnx-community/whisper-tiny.en` revision `3a6d57ee9c665610614068e8592d8baee0188181`, q8 weights and one-thread ONNX WASM. The dependency lock resolves ONNX Runtime Web `1.31.0-dev.20260914-8d85527a0`; the web build copies the matching WASM binary into the Vite worker asset graph. The local speech pack is installed under ignored `.data/echa-local-speech/transformers-cache/onnx-community/whisper-tiny.en/<revision>` with `pnpm --dir web exec node scripts/verify-local-stt.mjs --install-only`.

ECHA's Hono API serves only seven known Whisper files from that configured model directory, after the normal bearer-token check, path containment, file-size checks and no-sniff headers. The worker supplies that token only for same-origin `/v1/system/voice/models/` requests, uses browser cache and disables remote model loading. Audio is decoded in memory and transferred to the worker as PCM; no audio route exists. Production Chrome CDP verified real inference and observed no external browser requests or ECHA write calls. The public model installation command uses Node to download public weights when absent; inference itself remains local. CPU offline inference passed (1,412 ms cached model load, 3,773 ms inference); TTS and target-device latency/resource profiling are not verified.

The verified source checkpoint is `0c3e7fb`. Offline CPU inference was repeated from cache with remote model loading disabled; the expected phrase matched (model load 2,221 ms and inference 1,206 ms on this run). Production direct-CDP fake-microphone verification also passed again against the built app and API. This does not establish physical microphone behavior or hardware-disconnect handling.

## 2026-12-11 local speech-synthesis candidate

The current official Transformers.js documentation exposes a text-to-audio pipeline. The Hugging Face Kokoro ONNX model card documents a JavaScript usage path and Apache-2.0 license. The pinned `onnx-community/Kokoro-82M-v1.0-ONNX` repository resolves to revision `1939ad2a8e416c0acfeecc08a694d14ef25f2231`; its q8 model is about 86 MB plus voice embeddings. This candidate status is superseded by the 2026-12-12 local worker verification below. Official references: [Transformers.js text-to-audio pipeline](https://huggingface.co/docs/transformers.js/api/pipelines#texttoaudio-pipeline), [Kokoro ONNX model card and license](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), [Kokoro browser demo](https://github.com/hexgrad/kokoro/blob/main/kokoro.js/demo/README.md).

## 2026-12-12 local TTS verification

All five q8 Kokoro assets at revision `1939ad2a8e416c0acfeecc08a694d14ef25f2231` passed the installer's SHA-256 and byte-size checks (92,361,116 bytes total). The built Chrome worker performed actual local synthesis through authenticated, revisioned same-origin model routes; network inspection showed no external request or ECHA text/audio upload. Chrome decoded the output as a valid 24 kHz mono WAV Blob. The CDP check did not use a provider LLM and left audio paused, so it proves model inference and browser decoding, not speaker audibility or user-perceived quality/latency.

## 2026-12-12 daemon crash infrastructure check

A detached Node fixture process acquired the same SQLite daemon lease used by the manager, claimed one explicitly authorized task and persisted a pending effect. The parent process then killed the actual child and verified the exact task/effect were fenced for review, with no automatic replay. Transient SQLite failures in process-exit, process-error and monitor callbacks are contained so later healthy startup can reconcile durable state. This verifies local process/SQLite crash recovery only; no model provider or external service was exercised. No fresh Ollama, FreeLLMAPI or OmniRoute health result is claimed from this work unit.

After the verified source and documentation checkpoints, the single `.data/echa-backup-195e987.zip` was refreshed and reopened for validation. It contains 255 files, including all four master specifications and both user-pasted source texts; SHA256 is `F8CAE5E7BA7122F807B3EEFEBF475AC9C7EF492E9A559A6087DDFED2AACC3709`. It excludes `.git`, `.data`, environment secrets, credential files, databases, dependencies and generated build directories. Exactly one `.zip` is present in `.data`. The unrelated incomplete parent `.git/objects` directory remains blocked from removal.

## 2026-12-12 refreshed local inference and gateway probe

- **Ollama:** version `0.40.22` answers on its configured `127.0.0.1:11411` listener; the previous `11434` probe targeted the wrong port. Current discovery returned `qwen2.5:1.5b`, `qwen2.5:3b`, and `nomic-embed-text:latest`. Through ECHA's `ModelRegistry`, qwen2.5:1.5b passed a live completion marker (79.277 s on the first cold request), SSE streaming (three data frames, 5.630 s), authenticated Hono-to-Ollama JSON Schema output, and a generated, parsed `lookup_weather({city:"Oslo"})` tool call (0.543 s warm). The tool itself was deliberately not executed. These single-run checks do not establish quality, stable latency or concurrent-load capacity.
- **OmniRoute:** protected process-scoped credential loading enabled fresh authenticated ECHA discovery and real `auto` completion. Probe output contained pass/status metadata only; no credential or model response body was printed.
- **FreeLLMAPI:** its DPAPI credential file is present, but there was no listener on configured port 3001. ECHA discovery reported unavailable and no inference ran. No 401 was observed. Its sibling service was not started because startup also launches scheduled catalog/health/provider probes and uses its existing shared database; this is an unavailable service, not an authentication failure.
- **Service state:** the attempted default `ollama serve` launch reported that port 11411 was already bound; inspection confirmed an existing Ollama process was serving that port. No service configuration or credential was changed.
- **Privacy:** cloud gateway checks used protected credential files loaded into a short-lived process and sanitized status output only. Local Ollama calls used the local-only route. No secret values or response bodies were logged or committed.

## 2026-12-12 local vision model inference

- Ollama `0.40.22` at `127.0.0.1:11411` lists `qwen3-vl:2b`; a live `/api/show` response advertises `vision`. ECHA refuses non-loopback vision endpoints and only offers models that pass that live capability check.
- `node scripts/verify-ollama-vision.mjs` passed through the authenticated ECHA API: a generated PNG was uploaded and bound to the exact saved user message, locally OCR-processed, then analyzed by real `qwen3-vl:2b` image inference through ECHA's streaming route. The model identified the centered circle as red and background as blue; the response did not contain the source bytes. The single observed request took 15.5 seconds and is not a latency or quality benchmark.
- Production direct-CDP `--image-vision-only` passed with the same loopback model: the UI exposed the live-verified model, disclosed that pixels stay local, uploaded the generated fixture and rendered the correct red circle, blue background and yellow triangle answer. Browser network instrumentation observed no external request. This is one generated-shape sample, not broad screenshot, comparison or real-world image evaluation.
- Model failure/unsupported selection has explicit no-cloud-fallback coverage. Camera, screen capture, video, datasets, image comparison, generation/editing, resize/metadata controls, reference deletion and model-quality evaluation remain open.

## 2026-12-12 REQ-064 project artifact inference

The configured Ollama loopback service at `127.0.0.1:11411` and installed `qwen2.5:1.5b` model completed actual local-only inference through the ECHA chat route in the production direct-CDP artifact flow. The saved assistant message was the artifact source; the authenticated UI preview and completed Chrome download matched its persisted text exactly after reload. Artifact creation/removal events appeared in the Activity Center. The browser workflow used no deterministic provider adapter and made no cloud route available because the conversation was local-only.

The small model returned variable nonempty text across smoke attempts and did not reliably follow the earlier exact-marker instruction. The final acceptance verifies actual persisted inference and byte-for-byte source/preview/download integrity without grading response quality. This is one real request, not a quality, latency, throughput or reliability benchmark. The voice, vision and other provider observations in earlier sections remain separately scoped.

## 2026-12-12 artifact-editor inference recheck

Ollama `0.40.22` was reachable on loopback `127.0.0.1:11411`; model discovery returned `qwen2.5:1.5b`, `qwen2.5:3b`, `qwen3-vl:2b` and `nomic-embed-text:latest`. Production direct-CDP completed actual ECHA-routed local-only `qwen2.5:1.5b` inference and then exercised the Markdown artifact editor against the built UI/API. No cloud provider was selected or used. This proves one live task path only; it is not a latency distribution, quality benchmark or broad provider-reliability evaluation. FreeLLMAPI/Ollama gateway availability beyond the documented local Ollama and prior OmniRoute probe was not re-tested during this artifact UI run.

## 2026-12-12 dynamic UI local-inference check

The installed loopback Ollama model qwen2.5:3b completed an actual ECHA-routed local-only chat request through the production UI. The saved assistant answer contained a schema-valid version-1 echa-ui+json calculator for 8 + 9; the shipped React renderer displayed it and keyboard use produced 17. The CDP run made no cloud selection. This is one successful formatted response and does not establish broad model adherence, quality, latency or reliability. Seeded malformed/script-injection/form checks were a separate no-inference run.

## 2026-12-12 immutable-revision PDF export

The root lockfile now pins PDFKit `0.21.0`, Marked `18.4.1`, Noto Sans `5.3.1`, and Noto Sans Devanagari `5.3.2`; the PDF renderer resolves fonts locally and makes no network request. Unit/API tests parse generated files and extract Latin, accented Latin and Devanagari content. Production direct-CDP used actual loopback Ollama `qwen2.5:1.5b` inference through ECHA, selected saved revision 2 while revision 4 was current, downloaded the PDF, extracted the version-specific text and rasterized a nonblank page. This is one local inference and one Markdown PDF workflow, not a provider reliability or quality benchmark. PDF/UA tagging is not claimed. No current OmniRoute, FreeLLMAPI or OpenAI probe was run during this work unit.

## 2026-12-13 artifact export inference recheck

Production direct-CDP on the built application completed an actual ECHA-routed local-only `qwen2.5:1.5b` response, then exported the selected historical Markdown revision as PDF, DOCX, XLSX and PPTX and reopened each file through ECHA's parser. The browser workflow did not select a cloud route. This demonstrates one integrated local task path; it is not a quality, latency, concurrency or reliability evaluation. OmniRoute and FreeLLMAPI were not re-probed in this work unit, and their previously documented statuses remain unchanged.

## 2026-12-13 task controls and Home verification

The production direct-CDP personal-workspace flow exercised persisted task-state/API/UI integration and project-backed activity using local fixtures. It made no provider/model request. Provider, Ollama, OmniRoute, FreeLLMAPI and remote worker availability were not probed during this UI/task-state unit; keep the prior verified infrastructure evidence separate.

## 2026-12-13 Phase 8 local form action infrastructure evidence

- An installed Chrome/Edge browser and loopback fixture verified one authenticated ECHA task through direct CDP. The production UI smoke verified the visible approval path with a deterministic local adapter; it did not exercise a real provider/model.
- No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex-account or remote-worker probe was run for this work unit. Earlier provider records are unchanged and may be stale.
- A same-origin page event attempted an unapproved GET during reviewed value injection; the browser integration test caught it. CDP now fences requests before input/change events. This is request-level fencing only, not a host/OS network sandbox.
- The primary archive was refreshed and reopened after source `6ec0bba` and records checkpoint `dc597d0` (329 entries; SHA-256 `11E0E03B57BEFFEDD8B24B432D0DB411B664056CA3D5BA8927077F8D42BB1C35`). It contains the four master specifications, both user-pasted sources and the implementation records, and excludes `.data`, databases and secret-file paths. Two archives remain because automatic review blocked removal of `.previous`; do not claim single-archive retention.

## 2026-12-13 Phase 8 actual-browser recovery evidence

Installed Chrome/Edge and loopback test servers exercised the exact one-time local form POST, cancellation before/after dispatch, HTTP 302/500, response timeout, actual Harness process termination after POST receipt, process restart reconciliation and retry/no-replay behavior. A production direct-CDP UI smoke verified the failure/review path using a deterministic test adapter. No provider/service inference probe was run for this work unit; this evidence does not establish production model inference. A same-origin CDP request fence is still not an OS network sandbox.
## 2026-12-13 Phase 8 observed DOM and native request provenance

The installed Chrome/Edge loopback fixture verified that a one-use reviewed form grant is bound to the exact original form, field and submitter DOM objects and rejects same-ID replacement before any POST. A page `formdata` handler issued a same-origin scripted Fetch with the exact reviewed body plus a custom header; it did not consume approval. The native main-frame `Document` POST with URL-encoded content type was accepted exactly once. The isolated task bypasses service workers, and actual cancellation/302/500/timeout/crash/restart/no-replay behavior remains covered by the focused root suite. Production Tasks/Activity/Inbox CDP passed using a deterministic adapter; this work unit did not probe Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex accounts or cloud workers and did not use production inference. This is not OS-level network isolation; REQ-038–042 remain partial.

The verified primary recovery ZIP after source `8096eaa` and records `311c999` reopens to 332 entries with SHA-256 `77c5420c78cdae0b32e1f5b1c62fc5fa13cf792d5af240e44cfc7012618f3225`. It includes all master specifications, both user-pasted sources and project implementation records, and omits secret/database/runtime paths. The additional `.previous` archive remains because the normal file removal was blocked by automatic review.

## 2026-12-13 Phase 8 link navigation runtime evidence

Installed Chrome completed actual isolated direct-CDP navigation for the verified success, stale-anchor, redirect, attachment-denial and cancellation cases in the root suite. The production built-UI smoke also passed through Tasks, Activity, the authenticated local API and Harness; its provider adapter was deterministic and must not be counted as production inference. No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account or remote worker was probed for this work unit; earlier availability observations may be stale. The CDP fence remains local-only request policy, not OS-level isolation.

## 2026-12-13 Home background-status UI verification

Production direct-CDP exercised the built ECHA UI/API and verified Home's background worker label against the authenticated daemon endpoint, the real route to Personal Agents controls, and the mobile-sized action. This used local fixtures and no model inference. No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex-account or cloud-worker status was probed for this UI work unit; use the existing dated records only as historical evidence, not as confirmed current availability.

## 2026-12-13 Home status accuracy follow-up

Installed Edge production direct-CDP verified the corrected daemon lease versus active-task semantics and WCAG normal-text contrast against the card surface. The flow used a deterministic local fixture and no inference. No model or remote infrastructure probe ran. Current live provider availability remains unverified in this work unit.

## 2026-12-13 CDP protocol negotiation

The isolated launcher negotiated `/json/version` and `/json/protocol` on its loopback Edge process before WebSocket connection. Root tests verified installed Edge product/version reporting, protocol 1.3, the required command/event set, command enforcement, and a real local page/form workflow. Chrome product parsing is covered by a descriptor contract test; this work unit did not run an installed Chrome binary. No provider or cloud inference was used.

## 2026-12-13 bounded browser accessibility read

The installed Edge descriptor advertised `Accessibility.getFullAXTree`; the authenticated local-only Harness called it on a loopback fixture and passed only a bounded, sanitized summary to the deterministic test model adapter. The first browser run revealed that a text input value could appear as a descendant static-text name, so descendants of value-bearing controls are now removed before the tool result is serialized. The unavailable-command and cancellation paths also passed with controlled unit adapters. Production direct-CDP browser-link smoke passed against the built UI/API using a deterministic adapter. None of these checks is model inference. Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account/sandbox and remote-worker status were not re-probed for this work unit.

## 2026-12-13 Activity UI verification boundary

No model provider or remote infrastructure was contacted for source ed16a2f. The preceding accessibility slice has a separate verified actual local-only Ollama qwen2.5:3b tool-use result in the earlier entry above; this UI verification used deterministic local fixtures and does not add provider evidence.## 2026-12-13 ECHA local browser screenshot inference

The production screenshot smoke passed through the authenticated ECHA task API and Harness, a fresh isolated installed browser, direct CDP viewport capture, local-only provider routing and Ollama vision inference. The live fixture contained a large purple rectangle near the lower center, and the actual model report described it as a solid purple rectangle near the bottom. Screenshot bytes were held only in memory, zeroed after inference, and absent from stored events/effects; the report remained under human review. This verifies one actual local vision request, not general vision quality, latency or reliability. The run did not re-probe OmniRoute, FreeLLMAPI, OpenAI or the Codex account/sandbox.

## 2026-12-14 upload and local browser UI work

The installed Edge browser passed the exact reviewed upload and page-script replacement refusal tests in the root suite. The new authenticated status route reports only availability and static task/loopback/session boundaries; it omits executable paths. Production direct-CDP verified the built Connected Apps screen using the local API and no model inference. Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account/sandbox and cloud workers were not re-probed during this work unit.## 2026-12-14 browser download verification

The isolated installed Chrome production-CDP run passed the built Tasks review, authenticated API and Hono/Harness download transfer, redacted Activity link, scoped one-use receipt and user Save flow. Installed Edge/Chrome task tests passed success, >512 KiB refusal, declared-length truncation refusal and mid-transfer cancellation with no receipt or replay. The production smoke used a deterministic local model adapter and makes no production inference claim. Browser downloads remain limited to exact user-reviewed loopback links and TXT/CSV/JSON/PDF <=512 KiB.

## 2026-12-14 Inbox work unit provider status

No infrastructure probe ran during Inbox implementation. The deterministic provider adapter used by the built direct-CDP flow is test infrastructure and is not production inference evidence. Retain the latest actual provider results as dated: Ollama and OmniRoute each passed narrow earlier ECHA-routed inference checks, while FreeLLMAPI had no listening service on port 3001 and no 401 was observed. OpenAI live inference and remote workers remain unavailable or unconfigured as recorded above.

## 2026-12-14 Project contents UI verification boundary

No provider or cloud infrastructure was contacted for source `e45a659`. Production direct-CDP exercised the built web client against an isolated local ECHA API and temporary SQLite database using installed Microsoft Edge; it verified project API/UI integration only and ran no model inference. Current provider availability remains historical until a protected infrastructure probe is performed.

## 2026-12-14 indexed-source UI verification boundary

The REQ-037/072 source-list work used a local temporary SQLite database and an isolated project workspace under the repository's allowed workspace root. Installed Microsoft Edge drove the production-built React app through direct CDP. The API listing returned only relative metadata; opening used the existing Hono source endpoint with the exact indexed SHA-256; modifying the fixture made the same row return a stale-source notice without showing changed text. This verifies the API/UI path and privacy behavior, not semantic retrieval or model inference. No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account or cloud worker was probed. Current provider availability remains historical.

## 2026-12-14 integrated Dots UI verification boundary

The production direct-CDP journey used the built React UI and local Hono API with a new temporary SQLite database. Its model endpoint was a deterministic loopback test adapter advertising one synthetic local-only model. The adapter verified request shape and task-scoped answer context; it is not Ollama inference. No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account or worker probe ran for source `030792b`.

The ZIP at `.data/echa-backup-195e987.zip` was present and its SHA-256 still matched `77c5420c78cdae0b32e1f5b1c62fc5fa13cf792d5af240e44cfc7012618f3225`. `.data/echa-backup-195e987.previous` also remains. One-backup retention is unresolved; no archive was modified or deleted.

## 2026-12-14 recovered REQ-041 / Developer UI verification boundary

No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account/sandbox or remote worker endpoint was probed during the REQ-041/Developer recovery. The installed-Edge production CDP smoke used the isolated local API/database and a real bounded local Node version command; it did not send a model inference request. Provider results above remain historical. The project-switch terminal output and one-use approval behavior are browser/API evidence, not provider availability evidence.

## 2026-12-15 REQ-071 real local inference — Ollama at 127.0.0.1:11411 advertised qwen2.5:3b. Production UI direct CDP used that actual model for source read and validation, with durable successful tool effects and a TS2322 result. Default Ollama port 11434 was unavailable. Other providers and credentials were not probed.

## 2026-12-15 isolation probe — Docker Desktop was started from its installed launcher. Engine 29.8.1 is available. Local image echa-repair-runner:local resolved to SHA-256 8322617997831b4b501eb12e63ccd1b85c71adb59b4212f5835870c00c3dd7a0 and ran Node v22.23.4 with networking disabled, read-only root, dropped capabilities and an unprivileged user. No project test has yet run in that container.

## 2026-12-15 gateway recheck

The existing OmniRoute listener accepted TCP on its configured loopback port. Health, model discovery and an authenticated inference request each timed out within 30 seconds. No HTTP authentication response or model result was received. Protected credentials were used only in process and no shared configuration was changed. The service remains unverified until it responds. FreeLLMAPI authenticated inference and the separate Ollama streaming benchmark were verified earlier in this session.

## 2026-12-18 local video extraction

A project-local verification installation of ffmpeg-static 5.3.0 supplied FFmpeg 6.1.1 on Windows. A synthetic MP4 was extracted through the authenticated ECHA API and produced a verified 320 × 180 PNG. The binary is an optional operator-provided dependency configured through ECHA_FFMPEG_PATH. It is not bundled in the ECHA release. Review the executable and its license before redistribution. The test runs only when ECHA_TEST_FFMPEG_PATH is explicitly set.


## 2026-12-19 gateway recheck

Protected local credentials were used in process only. FreeLLMAPI authenticated discovery and real inference succeeded both directly and through the ECHA registry. OmniRoute discovery succeeded, and a previous completion succeeded, but subsequent completion attempts returned HTTP 429. The registry now honors longer Retry-After hints and preserves authorized fallback. Availability and rate limits remain provider dependent.

## 2026-12-19 live provider recheck

Actual ECHA registry requests passed Ollama qwen2.5:1.5b chat, SSE, JSON schema and function tools. FreeLLMAPI auto chat and SSE passed, while structured and tools each exceeded 45 seconds. OmniRoute catalog returned HTTP 200 in 3.6 seconds and direct chat returned HTTP 429 in 2.8 seconds without Retry-After. Protected credentials stayed in process. Availability is time-dependent.
