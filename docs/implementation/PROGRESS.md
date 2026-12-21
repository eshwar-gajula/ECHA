# ECHA implementation progress

## 2026-12-21 live agent and failure recovery

`09bc784`, `fb67a77` and `43afb74` return bounded, filtered assertion details to the local agent without journaling output, and allow correction of invalid test selections before Docker dispatch. `10f0cfd` adds an opt-in real local model probe. `53fe4f0` adds a recovery evaluation case, which the live 1.5B model failed. `9fadc9c` and `b6f8f97` verify real TLS worker recovery after lost acknowledgments and process crash, including lease expiry and reviewed replacement. `4481c7f` stops wake listening when input identity changes or cannot be checked. Full acceptance remains open.

## 2026-12-21 engineering diagnostics and recovery

`aa881ac`, `d548e29`, `f08e99d` and `f1d8832` extend independent review with return-path, unreachable-code, switch-fallthrough and nullable-access findings. Native review tests exercise exact review acknowledgment and stale fingerprints. `b673fae` lets a consented native agent run selected isolated tests for diagnosis while requiring a full passing suite for completion. `291e067` prevents cyclic task-plan dependencies and stale reuse. `0dd1286` resumes prepared local speech after pause or autoplay blocking. `1188d44` compares client CPU and peak RSS with noise floors. `3296c51` enables scoped numeric worker containers. Full acceptance remains open.

## 2026-12-21 isolated execution, research and worker checkpoint

`435451d` binds agent completion to a current passing isolated-test snapshot and enforces project terminal permissions at dispatch and evidence recording. `2c6cd92` verifies task consent and actual Docker execution through production Edge with a deterministic model adapter. `a703547` and `14f0052` add explicit claim conflicts and source-duplication observations to research reports. `5e1c356` and `d503514` verify real local TLS worker lifecycle and repair the fresh container build dependency closure. `f70bdad` adds independent review of unresolved relative source imports. All affected full acceptance gates remain partial.

## 2026-12-21 isolated engineering and release recovery

`ec9a036`, `e3b28d3`, `f270a05` and `4879c17` integrate explicit build/test/optional lint selection, current fingerprint attestation, stale evidence rejection and a full production Edge completion using the real pinned Docker runner. Docker Desktop was started locally; its pinned image was already installed. `4941a3e` and `bc0ee5d` close linked-tree coverage and uncaptured claim verification gaps. `c25b5ca` and `968d6de` restore focus and protect drafts in the developer workspace. `2497939`, `4c347ba` and `38a7bd6` verify upgrade, rollback and damaged installation handling on Windows. `09ec9cb` repairs stylesheet import placement. `9623fba` separates linked-tree and complete-tree test cases. Full release acceptance remains open.

## 2026-12-21 engineering, release and accessibility checkpoints

`552b534`, `e49c1d9`, `12c8f96` and `b8a3ea3` improve native patch proposals, hash-bound exact edits, malformed tool recovery and independently verified applied-file claims. A live loopback Qwen 2.5 3B synthetic fixture completed the restricted read/edit/completion tool flow, human approval, Node fixture test, TypeScript lint/build and independent verification. The probe restricts advertised tools and uses a host test only for the exact authored fixture. Docker-isolated tests remain unavailable.

`321cc36` adds bounded TypeScript lint through the tool registry and authenticated API. `a56a91c` adds the accessible Developer UI and verified native Edge workflow. `45f204c` invalidates stale execution grants on permission changes. `7665179` reports actual online remote capabilities. `4e00d81`, `df90f7a`, `9ea08d2` and `94e94b3` improve keyboard navigation and focus recovery.

`247caec` and `9d7805d` verify installed desktop shutdown and live database backup/restore against an unsigned Windows candidate built from `e49c1d9`. These checks establish this host's behavior only. All full product gates remain partial.

## 2026-12-21 verified vision, desktop and recovery slices

The clean 4fcbb2f regression passed 1,780 root tests with 17 skipped and 762 web tests. Both typechecks passed. Subsequent scoped commits add saved image reference selection (c5d7327), native desktop retry (f1f4aa7), local project vision error handling (f8215c7), invalid trigger recovery (421a5f5), saved image conversion and PNG persistence (cdf205f), and strict vision stream completion (1ceaf0a). Actual local Moondream inference passed through the authenticated project API and streaming registry path. 063f5fa adds explicitly reviewed image observations to project memory with provenance. All affected requirements remain partial.

## 2026-12-21 project library and recovery

`ea1fe84` stages verified saved images for chat. `fb902a6` compares saved images locally. `09876cc`, `a9a2b6e` and `0ebade0` integrate privacy-safe lifecycle activity, filtering and portable history. `4fcbb2f` repairs database recovery and runtime contract regressions. `1d76d9a` adds consented local vision analysis and `e9273f9` adds searchable, paginated artifact access.

## 2026-12-21 chat recovery and project images

`80760a6` publishes the authored artifact API contract. `67ebdde` adds durable chat reload recovery, explicit model capability verification and a project image library. `0b10129` repairs web regression fixtures and synchronizes the generated dark theme. `f3ff76d` verifies the v87 image migration and portable export with standalone artifacts. The full acceptance contract remains open.

## 2026-12-20 transport, diagrams and diagnostics

`b6eea4e` improves signed chart geometry and supports 24 categories. `ca0a154` adds opt-in local OTLP downloads. `a5e59a7` renders validated directed diagrams with a textual alternative. `3a4c757` runs the protected Hono routes through Elysia's Node adapter. Live provider probes passed Ollama and FreeLLMAPI chat, streaming, structured output and tools. OmniRoute discovery passed and inference returned HTTP 429.

## 2026-12-20 chat recovery and authored artifacts

`d2ac06a` and `4ef1c1a` complete bounded conversation export with cancellation. `f7415a0` adds editable native XLSX charts. `4db4a51` persists authored charts and diagrams, renders validated chart fences, and reconnects durable chat streams without repeating inference. Focused tests, typechecks, production Edge smoke and Excel COM checks passed. Full acceptance remains open.

## 2026-12-20 paused checkpoint

The latest verified focused source commit is 6359396. fe85502 protects automatic memory capture from recognized credentials. 6359396 adds bounded historical Git file diffs with real Git and Edge verification. b4fa43b passed the final isolated production Edge chat Stop/disconnect smoke. A clean integrated regression at b4fa43b was interrupted before a result was collected.

Uncommitted conversation export UI, helper and tests are present. Two focused tests and web typecheck passed before the final cancel-control edit. The Edge export smoke was interrupted. The unfinished chat stream journal and partial API wiring remain in src/chat-stream-journal.ts and src/api.ts. Review these before running checks or committing them. Specialist work has been stopped.

## 2026-12-20 focused recovery and engineering checkpoint

Source checkpoint b4fa43b includes focused research comparisons, read-only Git changed-path inspection, idle browser-download erasure, schedule corruption isolation and chat session ownership. The individual slices are committed and their focused tests passed. The production Edge research and Git smokes passed. The chat Stop/disconnect smoke passed using a deterministic local provider. A clean integrated regression is in progress at b4fa43b. Acceptance remains partial for all 104 requirements and 19 phases.

## 2026-12-20 speech, worker and cleanup checkpoint

5c6ea41 fixes asynchronous draft clearing and passes five focused tests and production Edge draft navigation. 231c0a6 implements explicit sequential local speech with real Kokoro synthesis in Edge and a controlled playback-ended event. d6b9c76 adds capability-matched numeric jobs and server verification. Twelve focused worker tests, including a real loopback worker and migration, passed. Both typechecks and the web build passed.

Cargo removed 6,618 generated files totaling 2.8 GiB from the unused project-local native build cache. The authorized MSVC/SDK toolchain and verified native binaries remain. Older generated release and isolated browser-profile directories were moved to the Recycle Bin, which may retain disk usage until emptied. The latest verified release and modified worktrees were preserved.

## 2026-12-20 local Git fetch, inference monitoring and UI performance

`4ed3815` adds approved local Git fetch with a dedicated tracking ref. `8831735` adds opt-in inference queue monitoring. `149ed62` adds bounded concurrent workload benchmarks. `2baf949` adds keyboard quick-task creation with IME safeguards.


## 2026-12-20 native cancellation and GPU profiling

`0dc386f` adds Windows Job Object containment for bounded commands when the newly probed helper is available. `f750a6f` samples NVIDIA device telemetry during the opt-in local inference profiler. Legacy helpers retain the existing fallback.


## 2026-12-20 research documents and Git inspection

`7625fab` adds final receipt-bound research PDF and DOCX downloads, cached Git upstream divergence inspection and bounded Git object batches in the terminal. Production Edge verified the durable report workflow and downloads, Git divergence, and terminal output. These slices leave their broader gates partial.


## Worktree inventory and current input comparison

`ad041c0` adds read-only Git worktree inventory and a current-input comparison for historical workspace receipts. Completed tasks retain their identity requirement, which is reauthorized against the current configured root before scanning. Comparisons repeat bounded observations and report unstable or incomplete inputs. The scan does not execute tests.


## Repository history and native probe recovery

`1878399` adds task-scoped, paginated Git history with a HEAD fence and an accessible repository disclosure. It resolves an absolute Git executable outside the workspace and rejects shallow metadata. `2432889` adds bounded read-only Notepad discovery and fail-closed process/window preflight. The live Notepad edit/save probe remains unverified because Windows handed the fixture to a pre-existing process.


The live owned-Notepad probe initially exhausted UIA admission during discovery. Read-only discovery now uses bounded, cancellable retries. A subsequent live probe exhausted discovery without finding the pinned child window. Investigating the Windows Notepad process handoff while preserving ownership checks.

## 2026-12-20 hybrid knowledge search

`11657fc` adds verified hybrid project search to the knowledge controls and command palette. It checks source hashes, a common canonical boundary and index generation before ranking. The Edge smoke used a controlled local embedding service.

## 2026-12-20 native builds, voice turns and editor drafts

`a3f6dd4` adds a process-scoped local Windows toolchain runner. `f306423` retains up to 32 unsaved file drafts in the open task workspace. `fa212b4` corrects a stale activity test expectation found by the clean regression. `d271fa8` scopes cloud voice playback and interruptions by response ID and reports browser-observed turn timing. The voice smoke used controlled media and upstream events.

Fresh Windows release builds succeeded for workspace-fs, windows-uia, terminal-pty and desktop-shell. Rust tests passed 25/25 and isolated TypeScript native integration tests passed 31/31. Actual Windows UI Automation enumeration returned 18 windows. The desktop linker reported missing debug PDB warnings. A fresh desktop executable also launched, rendered the application and shut down normally in an isolated mixed-provenance fixture. The scoped runner passed its full detached build.

## 2026-12-20 distributed recovery and workspace navigation

`930cc1d` rechecks release file and directory observations after verification. `633a58e` adds searchable specialist activity with accessible expansion. `ae25dbd` opens workspace search results at the exact Monaco line. `93a2ea7` exposes older distributed jobs through scoped, state-filtered pagination and integrates review controls. Production Edge smokes passed for all three interfaces. Full acceptance remains open.

## 2026-12-20 memory, provider and MCP lifecycle

`9a3a9df` retains video resources during bounded child cleanup. `01b80b2` classifies streaming routing outcomes after completion. `7304403` scopes effect review to the selected task and effect. `c1759cf` rejects forged citation frames. `274c505` confirms memory deletion. `67bd03c` repairs admission retention through provider cancellation, and `123dfcc` holds MCP admission through session shutdown. Full acceptance remains open.

## 2026-12-20 selected task and stream recovery

`c3ca4d6` validates MCP watch frame order and content before notifying the interface. The clean `99a4e1a` regression passed with prebuilt native artifacts.

`c1c29b2` corrects the citation test credential length. `4b3c8b2` runs the selected queued task with the existing project and privacy controls. `ec978b7` prevents stalled cancellation from blocking project activity and MCP watch recovery. `078a9a4` bounds UI Automation child cleanup before releasing admission. Full acceptance remains open.

## 2026-12-20 automation, release and recovery checkpoint

`4cff274` corrects recurring schedule recovery across repeated DST hours. `9a9387b` binds installer payload hashes to protected Windows file handles. `252a150` rejects directional controls in research review context. `12e2371` prevents stalled provider cleanup from blocking chat streams. `64d7eb6` reconciles uncertain assistant saves using the same request key, with formatting in `1131f5e`. Full acceptance remains open.

`64d1d92` verifies a lost-save acknowledgment in Edge. `99a4e1a` adds project decision search and expansion, verified against persisted tasks. `b05f217` preserves UI Automation grant safety when auditing fails.

## 2026-12-20 chat and local tool checkpoint

`401045a` bounds browser chat stream parsing and `e5963df` verifies response limits and cancellation. `83ad3e5` adds keyboard-accessible bounded code previews with full-source copying. `5bfe7bf` corrects Ollama tool transcript pairing and requires a later turn for workspace-based completion. Focused verification passed. Live exact-answer quality remains below acceptance and full release remains open.

`bb16524` bounds upstream chat streams before issuing citation receipts. The clean `5cf27e3` regression passed 1,673 root tests with 11 skipped and 705 web tests using prebuilt native artifacts. The production UI benchmark passed all seven host-specific synthetic budgets.

## 2026-12-20 workspace and recovery checkpoint

`ac6ac52` adds bounded, inert Mermaid flowcharts with source fallback to completed Markdown. `9d52eda` limits Markdown parsing frequency for long streamed responses. `8b16e92` extends the persistent sidebar rail to Chat. `a7dd8d7` rejects unexpected SQLite schema programs during recovery. The clean `e04190c` root and web regressions passed with 11 root skips. Native and full product acceptance remain open.

## 2026-12-20 activity and infrastructure checkpoint

`9a74733` adds an expandable, keyboard-accessible decision queue backed by persisted reviews. `49cae18` aligns the worker proxy allowlist with abandonment. `3dd35e9` streams release inventory hashes with identity checks. `5ef44c0` binds inference comparisons to live Ollama model digests. `ea467f3` rejects private worker claims immediately and `e04190c` separates image validation from browser styles. Sidebar collapse and persistence are undergoing production browser verification. Full acceptance remains open.

## 2026-12-20 recovery and performance

`49ff610` adds safe microphone failure guidance. `723a5b6` improves video frame review focus and cleanup. `a40465a` preflights managed upgrades and validates rollback targets. `16e6549` validates storage benchmark comparability. Focused tests and integration checks passed within the documented boundaries. Full acceptance remains open.

## 2026-12-20 integrated activity and terminal checkpoint

`efe887f` verifies source recheck response binding and keyboard focus. `30b6a3e` adds versioned ConPTY Git policy negotiation with a legacy pipe fallback. `dd0a85e` provides timeline pause and resume while live work continues. `2512e35` and `d58581d` add browser timing and verify controlled voice alongside a running local task. Focused verification passed within the recorded limits. Clean integrated regression and installer recovery work are in progress.

## 2026-12-20 voice input and worker recovery

`290fd54` integrates microphone selection, revocation and explicit voice-task creation verification. `67bc978` recovers uncertain worker claims, completions and heartbeats within bounded lease rules. Focused checks, typechecks, production web build, Edge smoke and staged secret scans passed. A clean regression exposed terminal test contract failures under the governed Git transport. The terminal fixture correction is in progress. Full acceptance remains open.

## 2026-12-20 resumed checkpoint

`f0d5647` connects cloud transcript review to task creation with keyboard focus. `cac4ac5` adds local image comparison inspection and zoom. `fd26f81` records distributed lease quarantine and revocation atomically. Focused tests, typechecks, browser smokes and staged secret scans passed. Full acceptance remains open.

## 2026-12-20 transcript and terminal checkpoint

`dfe1120` hardens release SBOM reads. `9285ca0` bounds cloud voice credential issuance and rechecks privacy during active sessions. `e778843` adds optional separately consented cloud transcription and temporary transcript display with explicit draft insertion. `381b449` applies the Git policy to interactive terminal sessions. The terminal uses pipes for governed Git commands because the current ConPTY helper cannot forward the required environment. All changes passed focused checks and staged secret scans. Full acceptance remains open.

## 2026-12-20 voice and specialist checkpoint

`4e79f3d` adds consented OpenAI Realtime voice and exact voice-task navigation. `afa67ce` enforces session consent at the gateway and adds an Edge smoke for privacy, mute, interruption and cleanup. Media and cloud responses in that smoke were controlled fixtures. `a4bcc72` validates specialist evidence and preserves invalid historical drafts as stale. Plugin import/export, release evidence binding, bounded local asset reads and search startup work were also checkpointed. Full acceptance remains open across 104 requirements and 19 phases.

Clean `4e79f3d` root and web regressions passed with 10 root skips and prebuilt native artifacts. Later changes have focused tests and typechecks. A fresh native build remains blocked by the missing Windows linker.

# 2026-12-20 continuation checkpoint

Recovered and committed task follow-up navigation, Home artifact navigation, catalog duplicate handling, bounded acceptance receipt reads, isolated test skip handling and the declarative plugin import backend. All changes have focused verification and staged-secret scans. The plugin import UI is being integrated separately. Clean `7a94d90` root tests with hash-checked prebuilt native artifacts passed 1,410 with 10 skipped. Its web suite passed 673/673 with typecheck and production build. The diagnostic prebuilt package passed inventory and managed lifecycle on this host with unavailable source provenance. Fresh native compilation remains blocked by missing MSVC/Windows SDK. All 104 requirements and 19 phases remain partial.

## 2026-12-20 cancellation, review and release checks

`512dd8c` retains streaming inference admission through provider cancellation. `1e74794` opens saved personal-agent tasks for independent review. `cc5eb72` handles disabling a starting daemon. `6c076d9`, `560a0d8` and `f0d2c5f` correct evaluation metrics, validate reports and expose comparison from the CLI. `0c1c594` and `e697545` strengthen release verification. The full product gate remains open.

## 2026-12-20 project history and release integrity

`f16afae` and `1226107` connect project task search and paginated history to the workspace. Production Edge checks used the real API and SQLite. `caa3ae3` keeps local inference slots occupied during shutdown until expiry. `7e08e42` checks release file identity while hashing. `a7d35f4` adds privacy-preserving exact-answer diagnostics and clarifies completion instructions. The live 3B model still fails the two exact-answer cases. The clean `9fca14c` Windows package passed inventory and managed lifecycle on this host. Clean root and web regression runs for `a7d35f4` are in progress.

## 2026-12-20 evaluation and performance checkpoint

`e31d562` adds bounded idle memory expiry cleanup. `86cb0d6` surfaces open agent questions in Activity. `39e7c94` and `7a4e898` compare compatible production UI benchmarks. `bada95f` expands the agent evaluation dataset and fixes selected-model Ollama discovery. The clean `d831d84` root regression passed 1,593 tests with 10 skipped. The web regression at the `86cb0d6` source state passed 667/667. Live evaluation reached the model and exposed a native missing-path error, which is being corrected with bounded read recovery. Both live cases remain unsuccessful on the recorded run.

## 2026-12-20 activity and recovery checkpoint

`597b857` extends the MCP credential guard to prompt arguments. `3ef833c` restores keyboard focus after research confirmations. `da230d7` and `f4408d3` journal local knowledge refresh state changes and atomically record revocations. `2ee58e3` links current work to the exact task timeline. `d831d84` replaces a polling browser fixture with an acknowledged navigation and runtime-generated test credentials. A clean root regression is running against that commit. All affected requirements remain partial.

## 2026-12-20 MCP privacy and knowledge status

`fb63f03` blocks known credentials in MCP tool arguments before dispatch. `abc9a3d` displays local knowledge scan timing, including pending state after restart. Real Edge, SQLite and API verified the scan and project isolation. The clean `96fed37` Windows package passed inventory and managed lifecycle with clean source identity. All affected gates remain partial.

## 2026-12-20 recovery and workspace search

`0ecc7c5` includes TSX tests in the isolated test runner. `d94e289` corrects the lost-claim regression to verify one execution after same-lease recovery. `03a9f42` adds accessible project search and `0fc27c7` adds search of saved research sources. `b5bd3f7` regenerates the dark theme. `f553364` validates historical backup schema requirements. Browser search checks used real API and SQLite with synthetic records. The research smoke reported a retained isolated browser profile during cleanup. Full acceptance remains open.

## 2026-12-20 receipt and provider checkpoint

`96fed37` adds authenticated project-scoped historical workspace receipts in Tasks, bound to the completion journal. The production Edge smoke exercised real HTTP, SQLite and native verification without model inference. Legacy unbound receipts return 404. `862c545` improves streaming probe validation and records protocol counts without generated text. Live Ollama and FreeLLMAPI passed the narrow capability checks. OmniRoute remained rate-limited. Full acceptance remains open.

## 2026-12-20 verification attestations and diagnostic navigation

`749956d` adds privacy-preserving diagnostic spans and parent relationships. `de738ba` exposes full identifiers and keyboard navigation to retained parent spans. `752f9ec` adds task ID search and sorting while preserving selected task details. Focused tests and web typechecking passed. Production Edge verified task filtering and selection.

`584bdc6` binds workspace completion to a single-use, task- and workspace-scoped attestation issued after a genuine independent review. Claimed files are reread after review. Focused tests cover forged, copied, replayed and wrong-workspace receipts, and both typechecks passed. Workspace review covers bounded source snapshots; other claimed files receive separate native rereads.

The full root run in `.data/root-checkpoint-163ae51.log` failed because concurrent worktree edits temporarily introduced an import before its export existed. That run is invalid for checkpoint acceptance. A clean detached-worktree regression has been requested. The `7466488` Windows package passed inventory and managed lifecycle. The schema 85 package from `163ae51` built and passed inventory, but its source provenance was unavailable and needs investigation.

## 2026-12-20 native controls, task focus and distributed recovery

`7466488` bounds native UIA starts and concurrency, fences overlapping discovery, and blocks screenshot capture when the accessibility tree is incomplete or contains a password control. Rust tests passed 4/4 and the optimized build passed. Live owned-window probes passed ordinary capture and password rejection. A foreign-process hosted subtree was checked in code, with no live hosted-control fixture available. Focused UIA tests passed 17/17.

`b7c0251` moves keyboard focus to the exact task heading from workspace navigation. Production Edge verified Home and Activity navigation using real API and SQLite data. `163ae51` adds scoped durable remote claim receipts, schema 85 migration and backup validation. Focused recovery tests and root typechecking passed. The complete root regression is running in `.data/root-checkpoint-163ae51.log`.

An isolated clean Windows release build and managed smoke are running from `7466488`. That package predates schema 85 and requires a fresh build for the final integrated source. All affected requirements remain partial.

## 2026-12-20 composer and artifact navigation

Source checkpoint `6267be7` adds recent project artifacts to Home and configurable, IME-safe chat send shortcuts with automatic input resizing. Production Edge verified both navigation and keyboard workflows against the application API and SQLite. The composer smoke used a deterministic model adapter. Web regression passed 659/659, typechecking and production build passed with the existing large-chunk warning.

The root regression at `3441449` had 45 browser and 1,513 other passes, nine skips and one failure. A workspace inspection fixture marked a task running without a lease, allowing the recovery supervisor to quarantine it. The fixture now claims a real lease and its two focused tests pass. The full regression will be repeated after the current native and remote-worker changes are integrated. A Windows package attempt used an extra pnpm argument, producing a dirty source package and an invalid verification invocation. That attempt is not release evidence.

Root and web production dependency audits passed after the Zod update in `3441449`. The primary recovery ZIP hash still matches. The older `.previous` remains after automatic review rejected its removal. Full product acceptance remains open.


## 2026-12-19 memory, research, microphone and engineering checkpoint

The stable root regression passed 1,344 tests with six Docker-dependent skips. The web regression passed 585 tests and the production build passed. Subsequent focused checks passed for shared chat/evaluation memory ranking, exact research unit comparison, explicit microphone recovery and bounded TSX preparation. A live local Ollama embedding probe completed ten synthetic queries with no failures. Production CDP verified microphone selection after an injected device removal. Physical audio remains unverified. A fresh full root run is in `.data/root-checkpoint-389f960.log`.

The isolated engineering runner now binds the compiler preparation and selected scope to its receipt while retaining the original snapshot for freshness checks. Docker is unavailable on this host, so the container execution gate remains open. Continue with source-context citation review and long-answer speech sections after the full regression.

## 2026-12-18 workspace history and OAuth checkpoint

Implemented active-message FTS search, direct target windows, virtualized conversation history and an optional resizable artifact/task panel. Added the Google Calendar desktop OAuth setup, DPAPI storage, refresh and separately confirmed revocation. All related requirements remain partial. Production Edge verified the workspace and 2,200-message history flows. The root regression passed 899/903 with four environment-dependent skips, and web passed 305/305. See TEST_RESULTS.md for the verification boundaries. Live Google authorization and revocation remain unverified. The next executable action is to rebuild the Windows package against schema 63 and verify its inventory and isolated installation, then continue the outstanding research and retrieval gates.

## 2026-12-03 checkpoint 1

- **Target:** `C:\Users\ExampleUser\Desktop\AI\ECHA` (new Git repository). The specified target did not exist at preflight. The older `C:\Users\ExampleUser\Desktop\F-END\ECHA-shell` was inspected and left untouched.
- **Phase 0:** Partial. Read ECHA.md, DELIVERABLE.md, PROMPT.md and System-Architecture.md in the parent directory. Located the Shell README and manifests. The five older specifications referenced in ECHA.md were not present at the target or Shell root; see BLOCKERS.md.
- **Phase 1:** Partial. Added TypeScript/Hono loopback API, SQLite schema migration, project-scoped conversations/messages, idempotent message writes and a replayable event journal. A real loopback HTTP smoke test passed. Remaining: richer contracts, persistent task state, event streaming, backup/restore and cross-layer tests.
- **Phase 2:** Partial. Added OpenAI-compatible model catalog probes and chat adapter for local Ollama, OmniRoute and FreeLLMAPI. Local-only selection filters out gateway models. No model response or benchmark was verified because both running gateway catalog endpoints returned HTTP 401 without credentials and Ollama was not listening.
- **Phase 3:** Partial task-state groundwork only; no executable harness or recovery loop.
- **Phases 4–18:** Not started. No release claim is made.
- **Dependency security:** `@hono/node-server` was advanced from 1.19.9 through 1.19.18 to 2.1.11 after production audit findings. The final `pnpm audit --prod` found no known vulnerabilities.
- **Checkpoint 2:** Added schema version 2 task records, guarded state transitions, optimistic revision checks, idempotent task creation and migration/restart tests. This is task state storage, not an autonomous execution harness. Phase 1 remains partial; phase 3 has partial persistence groundwork.
- **Changed files:** `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `.env.example`, `.gitignore`, `src/{storage,api,main,models}.ts`, `test/{foundation,models}.test.ts`, `scripts/generate-traceability.mjs`, and docs/implementation records.
- **Next executable action:** Add executable harness steps with a tool policy gate, cancellation and recovery reconciliation. Then establish event streaming, model streaming, browser and native capabilities in dependency order. Revisit Shell integration after API contracts are stable.

## Run

```powershell
cd C:\Users\ExampleUser\Desktop\AI\ECHA
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm run test
$env:ECHA_API_TOKEN = '<random secret at least 32 characters>'
pnpm run dev
```

The API binds only to `127.0.0.1:8766` and requires a Bearer token on all `/v1/*` routes. `/health` is unauthenticated. See `.env.example` for configuration names.

## 2026-12-03 recovery and vertical-slice checkpoint

- **Recovered tree:** Started from `a866465`; pre-existing staged and unstaged interrupted changes preserved. Backup exists at `C:\Users\ExampleUser\Desktop\AI\ECHA-recovery-backup-20261203` with `.git` and source (13,419 entries). `.data` secrets, SQLite files and API token are ignored; `git check-ignore` passed and no secret files are tracked.
- **Phase 2 live evidence:** Ollama at `127.0.0.1:11411` has qwen2.5:1.5b, qwen2.5:3b and nomic embed models. ECHA local inference passed (cold 7,441 ms), SSE passed (239 ms in earlier probe), and previous local structured JSON and tool-call probes are documented in INFRASTRUCTURE.md. FreeLLMAPI catalog and actual chat now pass through ECHA (HTTP 200, response marker validated). OmniRoute catalog auth now works through the launcher credential, but chat reports HTTP 503 because no upstream provider is active. No OmniRoute inference success claim.
- **Phase 3/5:** Added bounded provider-backed harness, rejects arbitrary tool names, gates tools through scoped ToolRegistry, journals effects, and exposes run-next/cancel/verify API and React task controls. Workspace list/search/read is bounded, skips sensitive paths and symlinks, and requires a selected server-approved root. Task claims include hashes from actual reads; independent verification rechecks current file hashes before completion. Editing, terminal and git actions remain unimplemented.
- **Launcher fix:** DPAPI key filename mismatch corrected; explicit provider URL defaults set and child environment values cleared at exit. `ECHA_DB_PATH` must name a database file (for example `.data/echa.db`).
- **Tests:** Recovery checkpoint rerun root 28/28, web 6/6; next workspace/verifier slice root 30/30, web 6/6. Frozen installs, typechecks, builds and production audits passed at recovery checkpoint; next slice typechecks/builds passed and its 30/30 root tests reran green. Direct production CDP smoke passed twice; second run included live local inference and persisted assistant response. Browser screenshots are in `web/evidence/production-*.png` and live reply evidence in `live-inference-cdp.png`.
- **First verification failures fixed:** nested task transaction; pre-aborted provider signal; UI nullable conversation in event callback. Tests rerun green after fixes.
- **Credentials:** DPAPI operational key files ignored. OmniRoute key probe failed; FreeLLMAPI key probe and inference succeeded. Do not expose key values. Details in INFRASTRUCTURE.md/BLOCKERS.md.
- **Latest verified Git commit:** `ef8d673` recovery vertical slice. Workspace context/verifier work remains uncommitted while continuing.
- **Next executable action:** Add integration tests for API workspace-root confinement and verification denial, then run all suites, record this checkpoint and implement approved atomic file patching with rollback.

## 2026-12-03 workspace context and verifier checkpoint (pending commit)

- **Implemented:** Scoped workspace file listing, bounded text search and UTF-8 read; omits `.git`, `node_modules`, `.data`, symlinks, large files and binary files. Configured root confinement is enforced by the run API. React task panel now accepts a workspace folder.
- **Verification:** Model completion enters `verifying`, persists hashes only for successful workspace read results, and UI/API accepts independent verification evidence. Server re-reads claimed files and compares current SHA-256 before the task may be completed; missing or changed claims leave it blocked.
- **Safety:** Completion transition requires the task be in verifier state and include `verified:` evidence. Unauthorized tools, root escapes, malformed claims and absent read proof cannot produce a completed task.
- **Tests:** Root 31/31, web 6/6; root/web typecheck and build; both production dependency audits clean. Workspace tests use temporary fixtures. CDP/live Ollama UI smoke was not rerun after these changes.
- **Files changed:** `src/{api,harness,main,storage,tools}.ts`, `test/{harness,tasks,tools}.test.ts`, `web/src/{App,api}.tsx/ts`, `scripts/generate-traceability.mjs`, queue and implementation records.
- **Current working tree:** This slice remains uncommitted after verified checks. Latest committed checkpoint `ef8d673`; secrets remain ignored.
- **Next executable action:** Run `git diff --check`, review staged/unstaged source and records, commit this verified slice; then implement explicitly approved atomic workspace patching with backup, rollback and hash verification. Continue toward process/Git policy after that.

## 2026-12-03 approval and patch implementation (in progress)

- **Implemented:** SQLite schema v4 stores scoped approval IDs bound to task, expiry, path, original hash and proposed hash; revoke endpoint and store operation added. Workspace patch tool validates input, rechecks expected hash, requires exact approval, stages beside target, atomically renames, restores the backup on replacement failure and returns rollback metadata.
- **Safety boundary:** Harness does not autonomously issue approvals. Patch tool is omitted from tool schemas without a supplied grant ID; web UI does not expose a freeform grant ID. A reviewable proposal-and-approve handoff and durable rollback route are still needed before connecting writes to agent execution.
- **Tests:** Root typecheck passed; root 33/33 passed, including approval binding/revocation and temp-file atomic replacement. Full web/build/audit rerun pending after final integration.
- **Next executable action:** Implement patch proposal preview, then approval acceptance in the UI, pass only its grant to a bounded resumed tool step, persist backup path safely and add explicit rollback endpoint. Then run all suites and checkpoint.

## 2026-12-03 reviewable workspace patch slice (verified)

- **Implemented:** The harness can save a bounded full-file replacement proposal with old/new SHA-256 hashes and no file mutation. The React task panel refreshes from the event journal and displays the proposed content, explicit approval, apply and rollback actions. Approval is task-bound and verifies the original file hash. Apply is a same-directory atomic replacement with backup and post-write hash verification; rollback restores the backup only if the applied bytes remain unchanged.
- **Verification:** 34/34 root tests and 7/7 web tests pass. Root and web TypeScript checks and production builds pass. `git diff --check` passes. The first test run caught the workspace-root direct-child guard bug; the first web run caught payload narrowing and relative-URL test issues; all were repaired and checks rerun.
- **Current Git base:** `c7f0d49`; changes in this slice are verified but uncommitted at this record update. Backup remains `C:\Users\ExampleUser\Desktop\AI\ECHA-recovery-backup-20261203`.
- **Next executable action:** Harden proposal/apply/rollback against concurrent requests and filesystem races, add failure-path tests, then refresh checkpoint records and commit this verified slice. Continue with remaining phase 5 process/Git capabilities, then phase 2 routing and phase 3 orchestration work.

## 2026-12-03 patch concurrency and recovery hardening (verified)

- **Implemented:** Proposal transitions reserve a patch before filesystem mutation, blocking duplicate concurrent apply or rollback. Failures return the proposal to a retryable state when safe. Rollback now preserves intervening user changes, and attempts to recover target/backup names after filesystem errors. Added duplicate-action and user-edit-preservation assertions. Added permanent repository `AGENTS.md` instructions tied to the master specifications.
- **Verification:** Root 34/34 and web 7/7 pass; root/web typechecks and builds pass; root and web production audits report no known vulnerabilities; `git diff --check` passes. No live browser smoke rerun.
- **Current Git base:** `3fe17d9`; hardening and AGENTS.md are verified but pending commit.
- **Next executable action:** Complete this checkpoint and begin a bounded terminal engineering tool with explicit command allowlist, timeout/output limits, process cancellation, and audit journal; expose it through the existing task UI with approval and evidence requirements.

## 2026-12-03 terminal and model capability slice (verified, pending commit)

- **Implemented:** Provider catalog capabilities are preserved where advertised; tool routing excludes models that explicitly lack tool support while maintaining local-only selection. A direct-process terminal runner confines working directories to a configured workspace and enforces command, argument, time and output limits with cancellation. An authenticated project route and explicit UI controls run fixed read commands (Git status, Git diff summary, Node version), and results are journaled as project events.
- **Verification:** Root 37/37 and web 7/7 tests pass; root and web production builds pass. The terminal test checks exit-code fidelity, denied commands, workspace escape, output truncation and cancellation. Agent-driven terminal access and persistent ConPTY sessions remain pending.
- **Current Git base:** `a436819`; this slice is uncommitted at this record update.
- **Next executable action:** Commit after diff/security review, then add command-specific durable approval and process/session recovery; continue model routing fallback and live capability verification.

## 2026-12-03 chat fallback and terminal approval slice (verified, pending commit)

- **Implemented:** Unpinned chat tries up to three discovered routes on HTTP 429/5xx or network failure, preserving local-only filtering and explicit model/provider pins. SQLite schema v7 records project, command, canonical cwd, expiry and one-time use for terminal approval. The authenticated UI/API now supports separate approve and run actions for fixed Git log arguments. Other terminal commands remain fixed read actions.
- **Live local evidence:** Ollama `qwen2.5:1.5b` answered chat, JSON output, required tool calling and SSE streaming at the running loopback endpoint. Details in INFRASTRUCTURE.md.
- **Verification:** Root 39/39, web 7/7, root/web production builds pass. Migration fixture corrected to drop dependent tables before rebuilding schema 1. No claim of live OmniRoute inference or persistent ConPTY sessions.
- **Current Git base:** `153205e`; this slice is uncommitted at this record update.
- **Next executable action:** Commit after security and staged-file checks, then implement terminal session recovery and streaming/tool fallback with bounded retries; continue the queue.

## 2026-12-03 interactive terminal and MCP stdio slice (verified, pending commit)

- **Implemented:** A bounded process-backed Git `cat-file --batch-check` session accepts only hexadecimal object IDs, retains incremental output events and exit status, and offers start/input/refresh/stop controls through authenticated project API and UI. A configured MCP stdio client negotiates a legacy protocol with a real subprocess, discovers only allowlisted tools, invokes them through authenticated project routes and UI, bounds messages/time, supports cancellation, cleans up child processes and journals call outcomes without arguments. Health now reports SQLite schema v7.
- **Verification:** Root 43/43 and web 7/7 tests pass; root/web production builds pass. MCP tests use a real subprocess fixture and authenticated API. Session tests exercise bounded input/output and cancellation. This is pipe transport, not ConPTY, and sessions do not survive server restart. MCP Streamable HTTP and unified ToolRegistry authorization remain pending.
- **Current Git base:** `76049f8`; changes are uncommitted at this record update.
- **Next executable action:** Check dependency audit, secret exclusions and staged diff, commit this slice, then implement MCP policy integration/HTTP support and terminal restart recovery.

## 2026-12-04 project memory retrieval, Streamable HTTP MCP and secret cleanup (verified, pending commit)

- **Recovered changes:** Continued the uncommitted schema v8 project memory slice, schema v7 terminal approvals, MCP stdio and pipe-backed sessions, and the MCP Streamable HTTP client/test files from the prior working tree. Preserved all changes.
- **Implemented:** Project memory is retrieved lexically and inserted into chat as bounded untrusted project context. MCP API/UI now selects configured stdio or Streamable HTTP transport under the same explicit allowlist and journals calls. Failed MCP initialization closes an established HTTP session. `.env.example` provider key fields were cleared and blank MCP configuration added; no secret value was copied into code or records.
- **Verification:** Root 47/47 and web 8/8 tests pass; root and web typechecks/builds pass. Production dependency audits are clean. Direct CDP production flow with a real Ollama reply passed; it verified assistant persistence. `git diff --check` passed. Direct Ollama chat/JSON/tool/SSE probes are recorded above.
- **Security limitation:** A local historical Git revision had nonempty provider credential fields. Current sample configuration is blank and no remote is configured. History was not rewritten; determine whether an external copy exists and rotate keys with service impact considered.
- **Current Git base:** `f21ff01`; all changes in this record remain uncommitted pending final checkpoint.
- **Next executable action:** Commit the verified memory/MCP integration and credential cleanup, then integrate MCP calls with the common ToolRegistry and autonomous harness; continue terminal restart recovery and remaining requirements.

- **Checkpoint:** Verified slice committed as `68694be`; working tree was clean after commit. Current state record now points to this checkpoint.

## 2026-12-04 bounded MCP schema and autonomous ToolRegistry integration (verified, pending commit)

- **Recovered state:** Working tree started at `80f11aa` with uncommitted MCP config/schema changes. Confirmed the `20261203` recovery backup and created `C:\Users\ExampleUser\Desktop\AI\ECHA-recovery-backup-20261204-mcp` with the exact changed sources, `.env.example`, Git status/diff, and pre-smoke screenshots.
- **Implemented:** MCP tool inputs now pass a bounded JSON Schema validator in stdio and Streamable HTTP clients. Unsupported assertions, invalid schemas and tool names fail closed. MCP config has a separate, bounded agent read-tool subset. Autonomous cloud-assisted tasks expose only those configured tools through `ToolRegistry` with `mcp.read` grants, schema validation, cancellation, idempotency keys, bounded results and durable effect/policy events. Model-visible schemas omit server-controlled prose. The root launcher passes configuration into the harness.
- **Privacy boundary:** Autonomous tasks never connect to MCP in `local-only` mode. Configured MCP servers are not currently OS network-isolated, and the configured “read-only” label is an operator assertion that ECHA cannot independently prove; no local-only MCP execution claim is made.
- **Verification:** Focused MCP/schema/harness checks passed 11/11. Full root suite passed 53/53; web suite passed 8/8. Root/web strict typechecks and production builds passed. Both production dependency audits found no known vulnerabilities. `git diff --check` passed before documentation updates. Direct production CDP smoke passed project/conversation/task creation, cancellation, branching, desktop/mobile layout and a real local Ollama reply persisted in chat.
- **Failures repaired:** The first full test attempt caught a stale HTTP MCP test request-count expectation after adding invalid-schema coverage; fixed the expected connection sequence and reran the focused and full suites. The first CDP run caught a stale `:has()` selector for the conversation form; changed it to the adjacent form selector and reran the full production smoke successfully. A later adversarial-metadata assertion initially matched the generic word “lookup” in the safe tool description; the generic description was made identifier-free, the focused suite passed 11/11, and the final root suite passed 53/53.
- **Evidence and limits:** MCP autonomous integration uses a mocked model response and a real local stdio subprocess fixture. It does not verify tool selection by a live model or a real third-party MCP service. `web/evidence/production-desktop-cdp.png`, `production-mobile-cdp.png` and `live-inference-cdp.png` were refreshed; their previous versions are in the recovery backup.
- **Current Git base:** `80f11aa`; source, tests, smoke selector and records are verified but uncommitted. `.env.example` has blank provider/MCP credentials; historical local credential text remains a documented distribution blocker.
- **Next executable action:** Inspect the complete staged diff, rerun the secret/ignore scan and `git diff --check`, commit this verified MCP integration, record that commit in `state.json`, then implement safe terminal restart recovery.

## 2026-12-04 MCP failure isolation follow-up (verified, pending commit)

- **Implemented:** A non-cancellation failure from an autonomous MCP call is recorded by the existing ToolRegistry effect journal and returned to the model as a sanitized `MCP_TOOL_FAILED` result. The failed MCP binding is removed from the next model request to avoid repeated calls to a dead service; duplicate calls already returned in one response receive `MCP_TOOL_UNAVAILABLE`. The harness continues with its other granted capabilities; cancellation still stops the task. Added a subprocess-crash fixture that verifies an MCP process failure followed by a native workspace read and completion review.
- **Verification:** Focused MCP/schema/harness suite 12/12; full root suite 54/54 with no skips; web suite 8/8. Root and web strict typechecks and production builds pass. The focused and full tests use a mock model for tool choices; the MCP crash is a real local subprocess fixture.
- **Recovered edge case:** The first new test omitted the explicit workspace root and therefore correctly failed its own native-tool authorization. Supplying the root made the intended cross-capability fallback test pass; no harness policy was weakened.
- **Checkpoint:** Verified source and test slice committed as `d185bb7`; `state.json` records this hash. Tests, typechecks and builds passed before commit. The post-commit working tree was clean.
- **Next executable action:** Implement durable terminal session and event records. On process restart, mark prior live sessions interrupted, retain their last output and exit state, and never replay a command. Add migration, API and UI recovery coverage before continuing the queue.

## 2026-12-04 terminal session restart recovery (verified; committed)

- **Implemented:** SQLite schema v9 stores project-scoped session summaries and sequenced output. A boot-specific owner ID lets startup atomically mark old `starting`/`running` sessions interrupted, append a recovery event, and avoid command replay. Graceful API shutdown also interrupts sessions and terminates child trees. Output history is capped at 4096 events per session; finalized history is pruned to 250 sessions and 30 days. The authenticated API now lists and reloads persisted sessions, rejects input/stop for interrupted sessions, and the React inspector restores the last session across page loads.
- **Verification:** Root suite 57/57, web suite 9/9; root/web typechecks and builds passed. Targeted terminal/foundation/migration tests passed 17/17. Production CDP ran the task/chat UI, created a live terminal session, reloaded the page, restarted the isolated ECHA server against the same SQLite database, and verified the session becomes interrupted, its actions are disabled and no duplicate command is created. The same run persisted a real local Ollama response.
- **Failures repaired:** The first restart test had a missing local token fixture; corrected the test. A first CDP attempt found a malformed page-evaluation selector; the smoke script now JSON-escapes dynamic selectors. A later restart smoke exposed that its verification was waiting for an exit label after the server had correctly marked the session interrupted; the check now validates the interruption notice and disabled controls.
- **Limits:** This remains a pipe-backed fixed Git object command. Native Windows ConPTY and broader cwd/environment controls remain open under requirement 050.
- **Checkpoint:** Committed as `138ec80` after staged source review, credential-pattern scan, ignored-data checks, 104-row traceability validation and `git diff --cached --check`. Recovery backups exist at `C:\Users\ExampleUser\Desktop\AI\ECHA-recovery-backup-20261203` and `C:\Users\ExampleUser\Desktop\AI\ECHA-recovery-backup-20261204-mcp`.
- **Next executable action:** Inspect memory storage, retrieval, chat event flow and controls; implement phase 7 automatic project-memory capture and restart-safe consolidation with tests and UI/API integration.

## 2026-12-04 consented memory capture, retention and API contracts (verified; committed)

- **Git base and checkpoint:** implementation started from `db433c4` and was committed as `496a04c`. Recovery backups preserve the pre-TypeBox memory patch and the complete final diff/new files at `C:\Users\ExampleUser\Desktop\AI\ECHA-recovery-backup-20261204-phase7-checkpoint`.
- **Implemented:** SQLite schema v10 stores typed memory provenance, source messages, normalized keys, supersession and expiry; a durable local processing queue captures only eligible stable preferences/project facts/decisions after a project opt-in. Secret-like/transient messages are skipped; duplicates refresh, contradictions supersede, restart recovers pending jobs, and retries stop at three with sanitized errors. Automatic capture expires after selected 30/90/365 days; manual notes remain until forgotten. The UI exposes opt-in, retention, queue state and provenance. Hono settings use strict TypeBox contracts. Project bootstrap merges stale initial results so a just-created project is retained.
- **Verification:** Root suite 65/65, web suite 10/10, root/web strict typechecks and production builds passed. Frozen-lockfile installation and root production audit passed after adding TypeBox 1.4.7. Production direct CDP passed project/chat/task flows, API restart recovery without command replay, local Ollama inference and memory capture, desktop/mobile layout, and no browser console errors. `git diff --check` and the credential-pattern scan passed (zero hits); `.data/` and `.env` remain ignored.
- **Failures repaired:** Web typecheck initially found the `expiresAt` field missing from the frontend memory type. Initial CDP exposed a stale project-list response racing with project creation. Both were fixed and the relevant type/build/browser checks passed again. FTS5 availability was separately verified with a real Node `node:sqlite` in-memory database.
- **Evidence and limits:** The local inference check used `qwen2.5:1.5b` via `ollama-custom`; provider credentials were not printed. This is deterministic local extraction, not semantic AI memory quality. Temporary-session exclusion, embeddings/vector retrieval, hybrid precision evaluation, manual edit/export and permanent deletion from backups remain open. No web dependency changed; web audit evidence remains from the prior clean audit.
- **Next executable action:** Implement requirement 037 using FTS5-backed project file indexing: bounded secure scan, content-hash incremental updates, transactional deletion reconciliation, and project-scoped UI/API search. Add failure/truncation tests proving a partial scan cannot prune valid index entries.

## 2026-12-04 resumed implementation checkpoint (work in progress)

- Recovered the active a866465-lineage worktree without reset/clean and created recovery archive C:\Users\ExampleUser\Desktop\AI\ECHA-recovery-backup-20261204-resume-091130 containing the binary diff, status, base commit and all then-modified files.
- Requirement 037 remains partial: bounded secure FTS5 keyword indexing, project isolation, generation-based compare-and-swap sync, in-process duplicate-sync rejection, stale source hashing, authenticated Hono endpoints and keyboard-accessible knowledge controls are implemented. Semantic retrieval and change monitoring remain open.
- Requirement 036 remains partial: bounded parsers/chunkers with source references cover text, Markdown, code, HTML, JSON, XML, CSV and TSV. PDF/Office/image/OCR, API and artifact integration remain open.
- Requirement 066 remains partial: TanStack Query v5 project/task data flow, cancellation, project-isolated task cache, adaptive polling and event refresh; Tailwind v4 and shadcn-style button/input primitives are integrated into the project knowledge UI. Broader UI adoption and desktop Shell remain open.
- Root suite 81/81, web suite 16/16, root/web typecheck and builds, both production dependency audits, and git diff --check passed after the changes. See TEST_RESULTS.md.
- Current production CDP smoke passed initial auth, project/conversation/task create/cancel, branching and terminal-history reload. It failed while waiting for the smoke-owned API restart; post-restart inference, screenshots, memory and knowledge-browser checks were not reached. An isolated same-port/schema-12 API restart with a fresh temporary DB succeeded; continue to reproduce and fix the smoke-specific failure.
- The verified Git base remains 32b08fe; implementation work is uncommitted pending final browser verification and a coherent code checkpoint.
- Exact next executable action: rerun node web/scripts/smoke-cdp.mjs --production --live-inference after the isolated restart reproduction. If it fails at restart again, add diagnostics around the smoke-owned child and terminal recovery, repair the cause, then rerun the full smoke before updating its acceptance status. After the checkpoint, integrate the document parser through authenticated TypeBox API and the interactive web UI.

## 2026-12-04 production CDP acceptance follow-up

- The full production CDP smoke now passes after the UI’s Clear index control received an explicit accessible name and the browser check switched from a presentation CSS class to that accessible label.
- Verified in the real app: authenticated unlock; projects, conversations, task creation/cancellation, branch flow; terminal history restore and interrupted-session recovery without command replay; real Ollama response through the UI; opt-in memory capture with provenance; keyboard indexing/search/clear; stale source withholding, refresh and deletion reconciliation; desktop and mobile layouts; no browser console errors.
- Current CDP screenshots: web/evidence/production-desktop-cdp.png, web/evidence/production-mobile-cdp.png, web/evidence/live-inference-cdp.png.
- Root suite 81/81 and web suite 16/16, typechecks, production builds, dependency audits and diff check pass. Requirement 094 remains Partial because broad security/performance/recovery and workload evaluations are outstanding.
- Exact next executable action after checkpoint: implement requirement 036 API integration for the bounded parser and a keyboard-accessible file-selection/preview flow. Preserve request-size caps and project auth. Use ElysiaJS as the actual document-route handler integrated with the existing Hono server, using its TypeBox validation; verify Node compatibility and direct HTTP behavior before proceeding. Keep PDF/Office/OCR unsupported until isolated parsers and acceptance tests exist.

## Verified Git checkpoint 2026-12-04

- Code checkpoint: e1adca6 (feat: add secure project knowledge and document slices).
- Recovery archive before staging: C:\Users\ExampleUser\Desktop\AI\ECHA-recovery-backup-20261204-precommit-094423; it contains the prior HEAD, full binary diff and every modified/untracked project file.
- The checkpoint is a descendant of requested baseline a866465. It contains only reviewed implementation, test, evidence and implementation-record changes; staged secret-path and secret-pattern scans both returned zero.
- Current verification: root 81/81, web 16/16; root/web typecheck and production build; both production dependency audits clean; direct production CDP with local inference passed.
- Next exact action: install the stable ElysiaJS Node adapter line, compose a real authenticated document parse handler with the existing Hono service, enforce streaming body caps and project authorization, then integrate file selection and source-reference preview into the React UI. Verify supported/malformed/oversized/unauthorized cases and repeat the full browser smoke.

## 2026-12-04 document and skills vertical slices (verified; checkpoint pending)

- **Base:** verified code at `e1adca6`, records at `ab4efeb`; working tree was recovered without reset/clean and the checkpoint archive `C:\Users\ExampleUser\Desktop\AI\ECHA-checkpoint-20261204-req36-094818.zip` exists.
- **Requirement 036:** added a bounded ElysiaJS document route mounted inside the authenticated Hono gateway, strict TypeBox request validation, a 2.8 MB raw request cap and 2,000,000-byte decoded cap. Added a local-only file picker, cancellation/clear/error states, temporary chunk/source-reference preview and responsive layout.
- **Requirement 030 and 020:** added safe project-local skill metadata discovery and matching, SemVer conflict resolution, one-instruction-body progressive loading, and lower-priority untrusted harness context. Standard optional frontmatter is inert. Scripts and extra resources are explicitly unavailable.
- **Changed implementation files:** `package.json`, `pnpm-lock.yaml`, `src/api-schemas.ts`, `src/api.ts`, `src/document-api.ts`, `src/harness.ts`, `src/skills.ts`, `test/document-api.test.ts`, `test/skills.test.ts`, `web/src/App.tsx`, `web/src/api.ts`, `web/src/styles.css`, `web/test/api.test.ts`, `web/scripts/smoke-cdp.mjs`.
- **Verification:** root suite 94/94; web suite 17/17; root/web typecheck and production builds pass; root/web production audits report no known vulnerabilities; smoke syntax and diff whitespace checks pass. Production direct-CDP with `--live-inference` passed document selection, keyboard submit, source references, clear, oversize rejection, mobile control bounds, live Ollama answer, memory provenance, knowledge change/delete reconciliation, terminal restart recovery, desktop/mobile layout and no console errors.
- **Known limits:** document parser is text/structured only; skills are project-local and instructions only. This does not complete either requirement or the product. Plugin lifecycle is the next selected work unit; phase 0–5 acceptance gaps and other phases remain in the queue.
- **Checkpoint status:** source and evidence are verified, but the new implementation and records remain uncommitted. Recovery backup `C:\Users\ExampleUser\Desktop\AI\ECHA-working-backup-20261204-req036-req030.zip` contains the binary diff, base commit `ab4efeb`, worktree status and all untracked source/tests/screenshots.
- **Exact next executable action:** run the final staged secret/path checks, commit the verified document+skills slice, update `latestVerifiedCommit` to the actual code commit in a records checkpoint, then immediately begin requirement 027 plugin manifest/lifecycle work.

## 2026-12-04 nested workspace binding and skill resources (focused verification)

- **Recovered defect:** A nested workspace passed the API allowlist but did not match the harness's constructor-root set. Workspace tools and skill discovery were therefore absent for ordinary selected project folders. The reproducer failed before the fix because no selected-skill context was sent to the model.
- **Implemented:** The API now canonicalizes the validated directory, rejects non-directory roots and passes only that canonical path to the harness. The harness resolves it again under its configured boundary, creates per-run workspace tools for that exact project root, and retains a 30-minute task-scoped root binding for independent hash verification. Sibling traversal is rejected; verifier state is cleared after use or expiry.
- **Remaining workspace recovery gap:** The canonical root binding is currently in memory only. After an ECHA process restart, independent verification cannot recover that selected root and fails closed; persist the binding in the task store and add restart verification coverage before treating recovery as complete.
- **Skills:** Project-selected skill metadata now exposes bounded paths for reference/template/example resources without loading their contents. The harness offers a scoped, audited `skill_loadResources` tool with manifest-limited paths and byte/count bounds. Scripts remain unavailable. Resource bodies remain untrusted lower-priority context.
- **Verification so far:** Focused skill/resource/harness/workspace suites pass 23/23 with no skips; root TypeScript typecheck passed before the final API-boundary assertion/test addition. A successful nested run read and verified the selected README without receiving sibling contents; a traversal to a sibling secret failed closed. A selected-skill reference was loaded only after the model explicitly requested it, and unrelated example/script contents were absent. The prior root/web full-suite results (94/94 and 17/17) predate these added tests and must be rerun before checkpointing.
- **Live infrastructure recheck:** Local Ollama passed real chat, SSE, JSON output and required tool calling; FreeLLMAPI passed an actual adapter chat; OmniRoute model discovery worked but its current `auto` completion returned HTTP 429. See the latest section in `INFRASTRUCTURE.md`.
- **Backup:** `C:\Users\ExampleUser\Desktop\AI\ECHA-working-backup-20261204-nested-scope-skills.zip` captured `src`, tests, web sources/scripts/evidence, implementation records, AGENTS.md, README and root package manifests. It predates the in-progress document-adapter and plugin lifecycle tasks; refresh it before their checkpoint.
- **Current status:** Requirement 030 remains partial because user/plugin skill scopes and script authorization/execution are incomplete. Requirement 036 remains partial while binary formats/OCR and artifacts are unverified. Document-adapter and plugin lifecycle work are active in separate independent slices.
- **Exact next executable action:** Wait for the document-adapter and plugin-lifecycle implementation reports, review shared diffs, reconcile overlap, run focused and full suites, builds, audits, and production CDP, update records and create a fresh backup; then commit only verified changes and continue the queue.

## Workspace verification recovered

- Root replacement regression now exercises the directory identity guard instead of filename filtering. Full backend suite passed 151/151. Changes remain in the working tree based on ab4efeb. Next run pnpm build and node web/scripts/smoke-cdp.mjs --production --live-inference, then verify plugin settings UI and checkpoint reviewed changes.

## 2026-12-04 durable plan-step execution checkpoint

- Requirement 018 remains partial. Schema 19 adds transactionally claimed plan steps with dependency gating and restart reconciliation. The bounded harness advances only through ready steps and enters final verification after all steps are reported complete. Authenticated API and task UI display persisted progress.
- Evidence: root tests 168/168, web tests 27/27, both typechecks/builds, production direct-CDP smoke, focused plan/API tests 7/7 and focused harness tests 10/10, production dependency audits without known vulnerabilities.
- Limitation: a model reports each step complete; only final task completion has independent workspace-hash verification. Generic step acceptance, replanning, parallel scheduling, budgets and live planned-model UI run are outstanding.
- Next action: implement independent step evidence and replan support, then verify a planned run with a real provider through the production UI.

## 2026-12-04 plan evidence, replan and live Ollama

- Schema 19 plan claims now check workspace read hashes before advancing a step. New plan revisions reset progress by default; optional reuse is restricted to unchanged model-reported completed steps and dependency closure. Pending or unresolved uncertain effects block replanning. The authenticated API and accessible editor expose an explicit reuse choice.
- Verification: root 173/173, web 27/27, focused harness/plan 20/20, both typechecks/builds, both production audits clean, and production direct-CDP with real local Ollama planned task passed. The task remained verifying for independent final review.
- A first production browser run used a stale compiled backend after a storage edit and rejected plan save; rebuilding and rerunning passed. Generic step acceptance is still model reported. Parallel scheduling, resource budgets, milestones and durable worker leases remain.
- Next action: implement independent acceptance adapters for non-workspace steps and durable worker leases; test crash/restart and multi-step real-provider behavior through production UI.

## 2026-12-04 schema 20 leases and step acceptance

- Schema 20 adds owner-scoped task run leases. Harness renews every 10 seconds and stops on lost ownership. Startup preserves unexpired live tasks, pending effects and plan steps, while expired work is quarantined. Tests cover ownership, expiry and migration from schema 19.
- Plans may require a successful current-step MCP read or skill resource load. This proves an audited invocation, not the truth of its result. The plan editor exposes the choice. A bounded reminder handles a first prose-only model response without silently completing the step.
- Verification: root 179/179, web 27/27, typechecks/builds, production audits, deterministic CDP smoke, and production CDP with a real two-step Ollama task passed. The task remained verifying and ordered start/finish events persisted. Prior complex live fixtures timed out or returned prose, so those workloads remain an evaluation gap.
- Next action: test lease loss during a live tool call and budget/waiting/parallel-ready scheduling; continue model failure and API-contract work.
- Follow-up verification: root 180/180 after adding a live inference lease-loss test; the 10-second heartbeat aborted the request and blocked the task. Next implement plan resource budgets and waiting/parallel-ready scheduling.

## 2026-12-05 provider reliability, per-step budgets and contract/UI verification

- Provider requests now bound JSON bodies to 2 MB and SSE bodies to 16 MB, apply one operation deadline across retries/routes, retry transient network errors, HTTP 429 and 5xx once, propagate caller cancellation, and fail over only before streamed bytes have been delivered. Retry/fallback tests preserve local-only and explicit-route rules.
- Plan steps support bounded model-call, tool-call and timeout budgets. The harness enforces and resets limits per step, cancels on timeout without accepting completion, and the accessible React plan editor saves/displays these limits using shared shadcn-style Button/Input primitives. Replans cannot reuse a completed step after its budget changes.
- Generated knowledge API contracts now match authenticated index, sync, search and clear responses and reject malformed/NUL/out-of-scope requests.
- Actual loopback evidence: qwen2.5:1.5b chat passed in 284 ms; local streaming returned the requested marker; targeted tool probes produced a valid completion call on qwen2.5:1.5b and qwen2.5:3b. A less targeted prompt once returned no tool call, so these probes establish capability, not dependable tool selection or quality.
- Verification: root suite 194/194, web suite 27/27, root/web typechecks and production builds passed. Production direct-CDP with live Ollama passed the two-step dependency plan, ordered step events, final verification state, opt-in memory, plugin consent/settings, document parser, knowledge workflows, recovery and desktop/mobile checks; browser console stayed clean. The first live browser run timed out at 120 seconds; the diagnostic rerun passed. See TEST_RESULTS.md.
- Active requirements include provider reliability/routing, plan acceptance/scheduling and API contract breadth. Structured outputs are proven only by prior direct provider probes; an authenticated response-format contract is the next provider work unit. Parallel plan execution, generic semantic step acceptance, voice, native Windows UIA, daemon, Shell and packaging remain open.
- Exact next executable action: implement structured-output request options and schema validation from the authenticated Hono route through ModelRegistry, then run actual local Ollama JSON-schema output and verify malformed-output rejection. Continue the queue after that unit.
- Checkpoint: changes are verified in the working tree but are not yet committed; refresh the single external recovery archive after the commit.

## 2026-12-05 structured output, provider budgets and accessible plan controls

- Phase 2 structured output now flows from the authenticated Hono `/v1/chat` contract through capability-aware `ModelRegistry` routing. The bounded strict JSON Schema dialect rejects unsupported schemas before provider access, validates returned content, rejects multiple choices, and does not silently drop schema requirements on the SSE endpoint.
- Phase 3 plan budgets now count actual provider inference attempts, including retry and route fallback. An exhausted provider-attempt budget stops before another request; tool and time budgets remain independently enforced. Replan reuse compares numeric budget fields by value rather than JSON key order.
- The React plan controls expose accessible model, tool and time limits. Production CDP reads the persisted API values and measures rendered helper contrast at 9.31:1. A pagination selector race in the CDP smoke was corrected; the final full smoke passed.
- Verification: root tests 208/208; web tests 27/27; root/web typechecks and production builds passed; both production dependency audits were clean. Direct production CDP passed with local Ollama, and authenticated Hono-to-Ollama JSON Schema inference passed. FreeLLMAPI real inference passed; OmniRoute discovery worked but current inference timed out after 30 seconds. A transient live planned-task failure occurred during one intermediate CDP retry; the final run passed and the cause remains unknown.
- Active requirements 009–018 and 066 remain partial. The 104-section contract is not complete. Current staged/unstaged changes are pending a coherent Git checkpoint.
- **Exact next executable action:** implement requirement 067 branch history semantics in storage/API/UI, add API and CDP regressions, then continue the Phase 2/3 queue.

## 2026-12-05 verified checkpoint rerun

- Re-ran root tests (208/208) and web tests (27/27), both typechecks, both production builds, both production dependency audits, `git diff --check`, and the direct-CDP production live-inference smoke against the verified implementation. Local authenticated Ollama JSON Schema inference passed; FreeLLMAPI inference passed; OmniRoute timed out at the bounded 30-second limit.
- The checkpoint includes strict structured-output validation, provider-attempt budgets that count retries and fallback, budget-safe plan reuse, scoped knowledge API contracts, and accessible persisted plan budget controls.
- Verified source checkpoint: `03b1425` (`feat: verify structured outputs and bounded task execution`). The exact next work unit is requirement 067 branch history semantics; no phase or product completion is claimed.
- **Exact next executable action:** implement requirement 067 branch history semantics so a branch receives an independent, ordered copy of the parent transcript, then verify project isolation and continued conversation through authenticated API and direct CDP.

## 2026-12-05 conversation branch history

- Implemented atomic, project-scoped branch creation that copies parent messages into independent rows with new IDs, preserved timestamps and stable order. Branch copying does not replay message-created events or memory-capture jobs.
- Updated the accessible Branch action and confirmation copy; production direct CDP seeded a source message through the authenticated API, branched in the UI, and confirmed the inherited message rendered. The final live-inference flow also retained its two-step Ollama task verification.
- Verification: foundation tests 11/11; full root tests 211/211; web tests 27/27; root and web typechecks/builds passed; production CDP with live inference passed; syntax and diff checks passed.
- **Exact next executable action:** implement user-message edit and assistant response regeneration across storage, authenticated API and UI, preserving the original transcript and verifying idempotency, cancellation and reload.

## 2026-12-05 non-destructive edit and regenerate

- Added a project-scoped TypeBox/Hono endpoint that forks only the transcript prefix through an edited user turn. The parent remains unchanged; repeated idempotency keys replay the same child, changed reuse conflicts, and opt-in memory capture runs only for the edited user turn. An injected mid-transaction failure proves the child, messages, event marker and memory job roll back together.
- Added inline keyboard-accessible edit and regenerate controls. Regeneration uses the saved edited user message without duplicating it; navigation locks while streaming, focus/labels are tested, and branch titles retain one edit suffix.
- Verification: root tests 214/214; web tests 28/28; root/web typechecks and production builds passed. Foundation/API contract tests passed, focused and full production direct-CDP flows passed with live Ollama, including edited `READY` response markers, source/parent preservation, mobile layout, and desktop/mobile application workflows. Production dependency audits were unchanged since the prior clean run.
- **Exact next executable action at that checkpoint:** implement keyboard-accessible rename and archive operations, then recoverable conversation deletion and temporary chat; follow with the requirement 068 code-copy and long-output-expansion slice.

## 2026-12-05 conversation lifecycle and rich code controls

- Schema 21 adds a transactional `archived_at` migration that preserves existing messages, events, memories and capture jobs across restart. Authenticated Hono/TypeBox/OpenAPI now provides project-scoped conversation rename, archive and restore; active/archive list and search filters apply before recent-message caps. Archived content is read-only and archiving a parent does not affect its active child. The rename contract rejects blank/padded or over-200-character titles consistently with route validation.
- The React sidebar adds accessible rename/archive/restore actions, busy guards, progress announcements, focus restoration, archived read-only state and active/archive search. Sending from an empty archived-only view cannot create an invisible active conversation. Production CDP verifies keyboard flows, pending requests, duplicate suppression, parent-child behavior and reload persistence.
- Requirement 068 now includes sanitized GFM rendering with stable heading and message-scoped code block IDs, keyboard-accessible code copy, explicit clipboard-denial guidance, and expand/collapse controls for long fenced blocks. A real temporary Chromium CDP check copied the fenced source through the browser Clipboard API (Windows normalized line endings to CRLF) and verified the expansion region/state; no clipboard mock was used.
- Verification: root tests 217/217; web tests 32/32; root/web typechecks, production builds, production dependency audits, CDP syntax and diff checks passed. The final full no-live production smoke passed lifecycle, Markdown, restart recovery, history pagination, task plans, plugins, documents, knowledge and desktop/mobile checks. Earlier attempts failed at task-card and pagination waits; scoping the recovered-effect selector to the interrupted task ID resolved the final no-live run. The focused page API check returned 50 recent messages plus 1 older message (51 unique). A separate full live-inference smoke failed to observe the regenerated assistant response; no provider/model quality claim is made from that run.
- Verified source checkpoints: `0830007` (`feat: add conversation lifecycle and rich code controls`) and `54e18f2` (`test: scope recovery smoke to task fixture`). One older valid archive remains and its refresh remains blocked by automatic review as recorded in BLOCKERS.md.
- **Exact next executable action:** implement recoverable conversation deletion and temporary chat for requirement 067, including migration, memory/privacy rules, accessible UI and tests. Continue requirement 068 with incremental sanitized streaming and the remaining rich output features; do not mark Phase 15 complete.

## 2026-12-05 schema 22 conversation lifecycle and privacy slice

- **Requirement 067:** Added schema 22 fields for temporary-session expiry and recoverable Trash, project-scoped active/archive/trash/temporary list and search views, 30-day restore window, 24-hour temporary sessions, guarded permanent purge, bounded expiry cleanup and SQLite secure deletion settings. Persistent deletion removes source-derived automatic memories and pending capture jobs; temporary chats neither retrieve nor create saved memory. Restoring a trashed conversation does not recreate removed automatic memories. Branches are independent copies and are explicitly disclosed. Server-side memory retrieval requires a paired active persistent conversation and project.
- **UI/API:** Added accessible view selection, temporary-chat start/end, Trash/restore/purge confirmations, read/write guards, expiry-aware composer state, no-store lifecycle routes, and updated OpenAPI contracts. Browser memory context injection was removed; the server applies lifecycle checks before retrieval.
- **Verification:** Root tests **223/223**; web tests **33/33**; root/web typechecks, root/web builds, root/web production audits, smoke-script syntax and `git diff --check` passed. Full production direct-CDP passed four-view lifecycle, expiry boundary, memory/task exclusions, Trash restore, archived-state preservation through Trash restore, confirmed purge, keyboard focus/status, clipboard, plugin/knowledge/document flows, history pagination, restart recovery and desktop/mobile checks. This was a no-live-inference run; it does not resolve the separate live regenerate failure.
- **Changed source:** `src/api.ts`, `src/schema-version.ts`, `src/storage.ts`, `src/task-contracts.ts`, lifecycle and migration tests, `web/src/App.tsx`, `web/src/api.ts`, `web/src/styles.css`, `web/src/ui/conversation-search.tsx`, `web/test/api.test.ts`, `web/scripts/smoke-cdp.mjs`, and production CDP evidence screenshots.
- **Verified source checkpoint:** `276a73d` (`feat: add conversation trash and temporary chat`), based on `5857f98`. Working tree was clean immediately after the code/evidence/records commit; `state.json` records `276a73d` as the latest verified implementation commit.
- **Limits:** Requirement 067 remains partial because attachments, citations, model/reasoning controls, feedback and other conversation acceptance gates remain. SQLite `secure_delete` and WAL checkpointing are best effort; filesystems, backups and independent branch copies can retain data. Do not claim universal or permanent erasure.
- **Exact next executable action:** begin Phase 15 requirement 068 with progressive sanitized Markdown rendering in the existing stream UI; add focused tests for growing prefixes and unsafe/incomplete Markdown, then verify through production direct CDP. Citation/source opening is a separate follow-up because message records do not yet carry validated source identity. Requirement 068 remains partial and Phase 15 is not complete.

## 2026-12-05 progressive Markdown response streaming

- **Requirement 068:** In-flight assistant output now uses the saved-message safe GFM renderer, including raw-HTML skipping, safe URL transformation, and no remote image loading. Provider snapshots are coalesced to one update per animation frame and published through an external store subscribed to only by the stream view, so token updates do not rerender the full React workspace. The stream keeps stable per-conversation heading/code namespaces, exposes one polite status announcement, and marks the changing message body `aria-live="off"`.
- **Tests and browser evidence:** Added growing Markdown-prefix checks for stable headings, emphasis, incomplete fences, unsafe links and raw HTML; coalescer tests for frame limits/final flush/cancel; and external-store snapshot/subscription tests. A real Chrome CDP app flow uses a deterministic local SSE test adapter to verify an early heading before later emphasis/list deltas, sanitized DOM, scoped local-model request fields and persisted final response. This test adapter proves UI/parser integration only, not live inference.
- **Verification:** Web tests **37/37**, web typecheck and production build passed. Smoke syntax check passed. Full no-live production direct-CDP passed after the smoke selected the restored terminal history row before asserting its controls. Root tests remain **223/223** from the immediately preceding lifecycle checkpoint; no root implementation changed in this UI-only work unit.
- **Verified code checkpoint:** `3290fd8` (`feat: render streamed responses as safe markdown`), based on `a1ce7c5`. The state file now points to this implementation checkpoint; the subsequent records-only commit preserves the same clean working-tree state.
- **Exact next executable action:** implement lazy accessible Shiki highlighting for saved code blocks with plain-text progressive rendering, preserving clipboard fidelity and long-code controls. Verify supported/unknown languages, incomplete fences, long output, theme contrast, keyboard accessibility, cancellation and production direct CDP. Then continue with validated citation metadata/source opening. Requirement 068 and Phase 15 remain partial.

## 2026-12-05 lazy syntax highlighting and browser recovery regression

- **Requirement 068:** Added Shiki 4.6 with a fine-grained lazy bundle: one cached core, JavaScript regex engine, GitHub Light theme and an explicit 26-language grammar allowlist. Only saved, supported code blocks within 50,000 characters and 2,000 lines tokenize. Active responses stay plain text; old/unmounted work is ignored and an AbortSignal prevents tokenization after cancellation where possible. Token output is rendered as escaped React spans, with color validation and a WCAG AA contrast gate against the light code surface. Clipboard still receives the original Markdown code string; unknown languages and oversized blocks keep plain text.
- **Adjacent regression fixed:** The restored task effect disclosure used React state to fetch details but left the native `<details>` element uncontrolled. Binding its `open` attribute kept the visible disclosure synchronized after the recovery flow rerendered.
- **Verification:** Web tests **40/40**, web typecheck/build and production audit passed. Focused Chrome direct-CDP validated highlighted saved JavaScript, plain text blocks, original clipboard content, long-block expansion, safe unhighlighted streaming and the completed-stream transition to Shiki. The full no-live production CDP suite passed, including task recovery, plugins, documents, knowledge, history and desktop/mobile behavior. The SSE adapter remains test-only UI/parser evidence. Root tests remain **223/223** from the unchanged backend checkpoint.
- **Changed files:** `web/package.json`, `web/pnpm-lock.yaml`, `web/src/ui/syntax-highlighting.tsx`, `web/src/ui/markdown.tsx`, `web/src/App.tsx`, `web/src/ui/task-effects.tsx`, `web/test/markdown.test.ts`, `web/scripts/smoke-cdp.mjs`, and the implementation records.
- **Limits:** Shiki supports the explicit language allowlist; unknown labels and very large blocks intentionally stay plain text. Vite reports one lazy C++ grammar chunk above its 500 KB uncompressed warning threshold (about 55.6 KB gzip). Citation/source opening, KaTeX, richer response types and assistive-technology acceptance remain open. The unrelated live edit/regenerate and OmniRoute inference failures remain unresolved.
- **Verified code checkpoint:** `b3d850e` (`feat: add accessible lazy Shiki highlighting`), based on the previous verified streaming renderer `3290fd8`.
- **Exact next executable action:** implement citation metadata bound to indexed project-source IDs and safe, accessible source opening. Reject model-supplied paths or URLs that do not resolve to validated project-scoped source metadata; test deleted sources, foreign projects, invalid locations and keyboard use through production CDP. Requirement 068 and Phase 15 remain partial.

## 2026-12-10 hash-bound project source preview (verified; next citation slice queued)

- **Requirement 068:** Project knowledge search results now carry a stable project-scoped database source ID, indexed SHA-256 and bounded contextual line window. FTS5 highlight markers calculate the window using SQLite's actual token boundaries and diacritic folding, so the opened preview includes the matching term rather than an earlier substring decoy. The authenticated open-source route requires the expected version, re-resolves the configured workspace boundary, rejects traversal and hard links, opens only a contained file, checks file identity/hash before returning content, and rechecks project index/source state after the asynchronous read. Responses expose relative paths and bounded line content, never absolute filesystem paths.
- **UI:** Search results provide keyboard-accessible Open source controls. The source panel has bounded scrollable line-numbered context, a short status announcement, cancellable request handling, stale/deleted source feedback, and focus restoration to the originating control. Context labels explicitly describe approximate source context rather than claiming exact quote spans.
- **Verification:** Root tests **225/225**, web tests **41/41**, root/web typechecks, root build, web production build, root/web production dependency audits, script syntax and `git diff --check` passed. Source-location tests cover exact-token vs substring decoys and `cafe` matching `café`. A first full CDP rerun hit focus checks before the source preview animation frame and older-history control render; the smoke now waits for visible/enabled controls and actual focus restoration. The final production direct-CDP pass verified keyboard knowledge indexing/search, hash-bound source preview open/close, focus restoration, stale/deleted source withholding, history pagination and desktop/mobile layouts. The CDP run used no live inference; it does not verify assistant citations or resolve the separate live edit/regenerate issue.
- **Verified code checkpoint:** `81c5a0f` (`feat: add verified project knowledge source preview`), based on `6bcb3c4`.
- **Limits:** This slice opens a verified project source from a search result, but assistant messages still carry no citation metadata. Requirement 068 and Phase 15 remain partial.
- **Backup:** Created and validated `C:\Users\ExampleUser\Desktop\AI\ECHA-backup-20261210.zip` from the clean committed repository; all 145 tracked files match the committed tree. Automatic review rejected removal of the older archive and the stale partial `.git` recovery directory with “blocked by policy.” Three ECHA backup artifacts therefore remain, so the user's one-backup requirement is not yet satisfied. The archive contains the repository; the master specifications remain in the parent folder.
- **Exact next executable action:** implement server-owned project retrieval and per-turn citation-label allowlisting; normalize citations across streaming/nonstreaming chat; persist accepted `{sourceId, sha256, startLine, endLine}` metadata with assistant messages and branch copies; render accessible citation buttons using the existing verified source preview; test forged/unlisted labels, URLs, foreign/stale/deleted sources, reload/branch persistence and direct-CDP keyboard behavior.

## 2026-12-10 assistant-message citations (verified vertical slice)

- **Requirements 067/068 (035/037 integration):** Eligible non-temporary persistent project conversations retrieve at most four bounded FTS5 matches. Each source is revalidated against its indexed path/hash and workspace boundary before use. Context is explicitly marked as untrusted data; only exact request-local `S1`… labels resolve, and provider markers are removed from rendered text. Streaming and non-streaming chat return minimal `{sourceId, sha256, startLine, endLine}` references. SQLite schema 23 stores citations with assistant messages, preserves them on history reload and independent branch copies, and only a server-issued short-lived receipt bound to exact content/project/conversation can attach them. Receipt-bound message saves require an idempotency key for safe lost-response retry. The accessible UI opens the existing hash-bound source preview; changed/deleted sources remain withheld.
- **Verification:** root suite **234/234**, web suite **44/44**, both typechecks, root/web production builds, root/web production audits, `git diff --check`, focused citation tests **5/5**, conversation/knowledge contract tests **3/3**, and `node --check web/scripts/smoke-cdp.mjs` passed. `node web/scripts/smoke-cdp.mjs --production --citation-only` passed in Chrome CDP against the rebuilt production app. That end-to-end flow uses a deterministic test provider, so it verifies API/storage/UI behavior and not production model inference.
- **Independent review:** Receipt scope, hash binding, client citation rejection and source revalidation were reviewed. The keyless retry edge case was corrected by requiring `Idempotency-Key` when a citation receipt is present, with an OpenAPI description and regression coverage.
- **Current limitations:** Requirements 067/068 remain partial. Durable conversation attachments, model/reasoning controls, feedback, KaTeX, charts/Mermaid, multimodal output, generative UI, virtualization and broad assistive-technology acceptance remain open. The last combined `--production` smoke run before this change stalled during an unrelated Trash restore fixture; citation-only CDP isolates the new vertical slice. Do not count a full post-change smoke as passed.
- **Working tree/checkpoint:** Source and verification changes are not yet committed. Seven modified `web/evidence/production-*-cdp.png` files are from the interrupted general smoke run and are not citation acceptance evidence. Preserve them pending review. Backup refresh and cleanup remain a separate blocker; the current archive did not preserve the in-progress changes.
- **Exact next executable action:** commit the verified citations source/tests/docs as a coherent checkpoint, update/validate the single intended recovery archive if safe, then start the Phase 15 requirement 067 durable conversation-attachment slice across storage, authenticated API, server-side context, UI and lifecycle tests. Keep every requirement and phase partial until its full acceptance gate passes.

## 2026-12-10 public technology alignment and re-verification

- **Technology direction:** Added `TECHNOLOGY_ALIGNMENT.md` and decision D018. ECHA keeps its existing TypeScript/Hono/Elysia/TypeBox/React/TanStack/SQLite foundation and provider-neutral security boundary. OpenAI Responses/Agents SDKs remain optional, cloud-assisted integrations; the public Codex App Server is the preferred future interactive engineering adapter; Dot-like persistence is mapped to ECHA-owned task, memory, schedule, connector, event and UI systems. No private ChatGPT or Dot implementation stack is claimed. None of these future adapters is marked implemented.
- **Verification rerun:** `pnpm test` passed 235/235; `pnpm --dir web test` passed 44/44; root and web typechecks and builds passed; root and web production audits reported no known vulnerabilities. The web build still reports one lazy C++ grammar chunk at 796.96 KB uncompressed (55.59 KB gzip). `node web/scripts/smoke-cdp.mjs --production --citation-only` passed the citation UI/API/storage flow with a deterministic test provider, not live model inference. CDP smoke syntax and whitespace checks passed. Independent review caught and fixed a stream bug that fabricated completion on provider EOF; a regression now proves an incomplete response cannot issue a receipt or `[DONE]`.
- **Provider evidence:** The credential-safe provider recheck recorded in `INFRASTRUCTURE.md` and `TEST_RESULTS.md` confirms individual ECHA adapter inference against Ollama, FreeLLMAPI and OmniRoute; Ollama SSE/strict JSON Schema and targeted tool-call generation also passed. One concurrent OmniRoute discovery missed before an authenticated retry passed. This is not a model-quality, reliability, quota or benchmark result.
- **Checkpoint:** Verified citation code, tests and technology records are committed as `8542706` (`feat: persist verified assistant citations`), based on `81c5a0f`. Seven screenshots from an interrupted general smoke remain modified and are not accepted as evidence; they were excluded from the commit. The single-backup cleanup remains unresolved because automatic review previously rejected archive refresh/removal; do not use an alternate path to bypass that block.
- **Backup review result:** A new archive was content-checked against all 148 tracked paths and stored temporarily under ignored `.data` (SHA-256 `83F14EE4335A018701C5E40F6576F0C599AA5EBAF87F5884E8E96C5C357F61B5`). Automatic review rejected replacing the dated archive and removing the two older artifacts as “blocked by policy”; the command did not run. The three existing parent artifacts remain, and the validated temp archive remains under `.data`; no alternate method was used.
- **Exact next executable action:** implement Phase 15 requirement 067 durable attachments across schema, scoped/idempotent API, server-side context, UI, retention/branch lifecycle and direct-CDP upload/send/reload. Keep release and requirements 067/068 partial.

## 2026-12-10 durable conversation attachments (verified vertical slice)

- **Requirements 036/067:** Schema 24 stores bounded original attachment bytes, parsed chunks and source references. Authenticated conversation-scoped upload/read/delete routes enforce canonical base64, supported parser formats, a 2 MB decoded-file limit and the 2.8 MB request limit. User message saves bind ordered attachment IDs transactionally with idempotency; history returns metadata summaries and branch copies retain file links. Chat receives the saved user message ID, validates its project/conversation/content, loads only stored attachment chunks, and adds source-labelled untrusted context capped at 12,000 characters. The client never sends extracted text as trusted context.
- **UI:** The composer supports file selection, pending/upload/error/retry state, eight staged files per message, attachment-only prompts, saved message chips and bounded source-reference previews. Normal send, retry and edit/regenerate include the persisted user message ID. Conversation/project changes discard staging and attempt to remove unbound uploads; keyboard preview close restores focus.
- **Lifecycle and privacy:** Trash/restore retains attachments. Temporary expiry and permanent purge remove rows/bytes that no remaining branch references; branch links preserve shared files. Unbound uploads expire after one hour, and cleanup checkpoints the WAL after deletion. This is best-effort database cleanup, not a claim of physical media erasure or backup erasure.
- **Verification:** Root suite **244/244**, web suite **48/48**, focused attachment suites **9/9**, root/web typechecks, root/web builds, root/web production audits, `git diff --check` and `node --check web/scripts/smoke-cdp.mjs` passed. `node web/scripts/smoke-cdp.mjs --production --attachment-only` passed upload, saved message binding, server-resolved context, reload, preview and keyboard focus restoration. The deterministic test provider verifies UI/API/storage integration, not production inference.
- **Browser-smoke note:** An exploratory `--help` call is unsupported by the smoke script and fell through to the general full smoke; it failed at the paused-rename fixture. Do not count that run as passing the general full smoke. The focused attachment smoke above passed; the comprehensive general smoke still needs a clean rerun.
- **Checkpoint:** Verified implementation and tests are committed as `0c9ead1` (`feat: persist conversation attachments`), based on `8542706`. Seven evidence screenshots from interrupted smoke runs remain modified and were excluded from the source commit.
- **Remaining scope:** Requirement 067 remains partial for message feedback, drag/drop, conversation modes, provider-backed reasoning controls, broader keyboard/assistive-technology coverage and the full acceptance gate. Requirement 036 remains partial for document libraries, research and artifact workflows. Other phases and the DELIVERABLE acceptance contract remain open.
- **Exact next executable action:** implement persisted assistant-message feedback and complete provider-capability-aware model/reasoning controls for Phase 15 requirement 067; preserve explicit unavailable states, project/conversation/message scoping, idempotency, reload behavior and keyboard accessibility, then verify API and production direct CDP.

## 2026-12-10 OpenAI Responses, feedback and model controls (verified; next drag-and-drop slice queued)

- **ChatGPT/OpenAI integration:** Added the official OpenAI Responses SDK as an optional cloud-assisted provider. It maps text, streaming, strict JSON Schema responses and function tools into ECHA's existing contracts, preserves correlated function-call history, sets `store:false`, disables SDK-hidden retries, charges explicit retries to the task attempt budget, primes streaming before returning and rejects non-completed results. Local-only routing excludes this provider. OpenAI model capabilities require an explicit allowlist because the model catalog does not publish them.
- **Codex/Dot alignment:** The ECHA runtime remains provider-neutral with Hono, ElysiaJS, TypeBox, React/TanStack and the existing durable task, tools and approval services. Public Codex CLI/App Server integration and the Dot-inspired persistent agent daemon remain future work; no private ChatGPT or personal-Dot APIs are claimed. See `TECHNOLOGY_ALIGNMENT.md` and D018/D019.
- **Conversation UI:** Schema 25 now stores assistant feedback and idempotency results by conversation/message. APIs enforce auth, project/conversation/message scope, assistant-only eligibility and retention lifecycle; accessible Helpful/Not helpful controls persist, change, clear and reload feedback. Model and reasoning controls use only advertised capability metadata and become unavailable when none exists.
- **Verification:** Root suite **260/260**, web suite **50/50**, focused Responses suite **13/13**, strict root/web typechecks, root/web production builds, root/web production dependency audits, CDP script syntax and whitespace checks passed. Direct production CDP passed feedback persistence/change/clear/reload/keyboard, capability-gated reasoning controls and empty chat-capability catalog behavior using the deterministic local test adapter. These checks do not verify live OpenAI inference.
- **Provider status:** `ECHA_OPENAI_API_KEY` is not configured in this process, so real OpenAI inference remains unverified. Previous credential-safe live probes for Ollama and both gateways are recorded in `INFRASTRUCTURE.md`; they are single-request capability checks, not reliability or quality benchmarks.
- **Remaining scope:** Requirement 067 remains partial for drag-and-drop, conversation modes, full accessibility acceptance and the broader release gate. Requirements 011/012 and all 19 phases remain partial or unstarted. The full general production CDP smoke and unresolved live edit/regenerate issue remain open. Seven screenshot files modified by interrupted smoke runs stay excluded from source commits.
- **Exact next executable action:** add accessible drag-and-drop file staging to the existing composer, share the same allowlist/count/size/scope behavior as the keyboard picker, and verify valid/invalid/read-only drop behavior through production direct CDP.

## 2026-12-10 accessible attachment drag-and-drop (verified; next conversation modes)

- **UI behavior:** The React composer now accepts file drops and uses the same extension allowlist, decoded byte cap, ten-file limit, staged upload/idempotency behavior and active-conversation scope as its keyboard-accessible file picker. Drag entry shows an accessible live drop target; drop/leave clears it. Unsupported and oversized files are rejected before upload. Archived/read-only conversations prevent drop navigation and do not stage the file.
- **Verification:** `pnpm --dir web test` passed **50/50**, web strict typecheck and production build passed, `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. Production direct CDP verified drop affordance, valid file, unsupported extension, over-2 MB file, ten-file limit, durable upload and server-resolved context, then archive/reload/read-only drop denial. The deterministic local provider verifies application flow only, not live model inference. Vite's existing lazy C++ grammar chunk remains 796.96 KB uncompressed (55.59 KB gzip).
- **Remaining scope:** Requirement 067 remains partial for conversation modes, broader accessibility and the full release gate; all other open phases remain queued. No source/evidence screenshot was staged as part of this feature.
- **Exact next executable action:** inspect the exact Phase 15 mode requirements in ECHA.md/DELIVERABLE.md and implement a persisted, backend-connected conversation mode vertical slice with capability/privacy/approval tests.

## 2026-12-10 conversation modes and reliable task routing (verified)

- **Phase 15, REQ-067:** Added persistent Chat, Research and Engineering modes with schema-26 storage, project-scoped updates and branch inheritance. Research uses only verified indexed project sources, binds source markers in structured output and fails closed before provider inference when no evidence can be verified. Computer and Personal Agent are visibly unavailable and fail before inference.
- **Engineering integration:** Saved user turns link idempotently to durable tasks. Exact task IDs are leased so the UI cannot run an unrelated older task. The composer rejects objectives above 10,000 characters before saving; the API and storage enforce the same boundary. Editing an Engineering turn creates and runs a task in the inherited child branch. Stop propagates through task creation and inference; idempotent reconciliation cancels a queued task if the create request was interrupted.
- **Stack alignment:** ECHA continues using its existing Node/TypeScript, Hono/ElysiaJS/TypeBox, React/Vite/TanStack, Tailwind/Radix and SQLite foundation. `TECHNOLOGY_ALIGNMENT.md` records the public OpenAI Responses adapter, the future Codex App Server stdio adapter boundary and Dot-like ECHA-owned persistent behavior. No private product stack or API is claimed.
- **Verification:** `pnpm test` passed **272/272**; `pnpm --dir web test` passed **51/51**; root/web typechecks and production builds passed. `node web/scripts/smoke-cdp.mjs --production --conversation-modes-only` passed mode selection/persistence, source-backed Research citations, exact Engineering tasks, edited Engineering branches, cancellation during inference and task creation, reload and mobile layout. It used a deterministic local adapter; this is not production inference evidence. The production web build retains the lazy C++ grammar chunk warning (796.96 KB uncompressed, 55.59 KB gzip).
- **Checkpoint:** Source and tests are committed as `2e3f1ec` (`feat: add persistent conversation modes`), based on `c7bb8c4`. Seven interrupted-smoke screenshot modifications remain excluded from source commits.
- **Remaining scope:** REQ-067 and Phase 15 remain partial. Computer/UI Automation, Personal Agent/scheduler, full keyboard and assistive-technology acceptance, general CDP smoke, live-provider quality/reliability and all other release requirements remain open.
- **Exact next executable action:** implement Phase 15 REQ-068 KaTeX math rendering through the existing sanitized Markdown path. Keep progressive stream text safe and plain until saved output; test malformed expressions, XSS, accessibility, saved rendering and production direct CDP.

## 2026-12-10 saved-response math rendering

- **Implemented:** Saved assistant responses now render inline and display LaTeX through `remark-math`, `rehype-katex` and KaTeX 0.19.1. The web workspace overrides the plugin dependency range so every runtime copy uses the patched release. KaTeX has `trust:false`, expansion and size limits, and `throwOnError:false`; raw HTML, image tags and unsafe link schemes remain blocked by the existing Markdown pipeline. Inline/display output contains semantic MathML. Wide display equations are labelled, keyboard focusable groups with horizontal overflow. Active streams disable math parsing and remain literal text until completion.
- **Verification:** web tests **54/54**; web strict typecheck, production build, production dependency audit and `git diff --check` passed. Production direct CDP passed saved inline/display MathML, keyboard focus, scroll overflow, screen-reader MathML visibility and hostile `\href`, `\includegraphics`, `\htmlClass` and raw HTML checks. These tests use saved fixtures and do not exercise model inference. Root tests were not rerun for this web-only slice; the last root-suite result remains **272/272** at checkpoint `2e3f1ec`.
- **Checkpoint:** `df188ad` (`feat: render accessible math in saved replies`), parent `2e3f1ec`. Only verified web source, lockfiles, unit tests and CDP checks were included. The seven modified screenshot files remain untouched and outside commits.
- **Remaining scope:** Requirement 068 and Phase 15 remain partial. Image/audio output, charts/Mermaid, interactive forms/tool results, virtualized history and comprehensive assistive-technology acceptance remain. The Vite build reports the existing lazy C++ grammar chunk warning (796.96 KB uncompressed, 55.59 KB gzip).
- **Stack alignment:** OpenAI Responses is integrated as an opt-in provider but live inference remains unverified without an API key. Codex CLI `0.174.0-alpha.17` and `codex app-server --stdio` are present on the development machine; the ECHA adapter is not implemented. Dot-like behavior remains an ECHA-owned implementation based on public product behavior; private Dot internals are not claimed.
- **Exact next executable action:** inspect the current Codex App Server protocol and ECHA Engineering task lifecycle, then implement the REQ-052 bounded local-stdio adapter. Map threads, turns, progress and approval requests into ECHA task/event/approval records; constrain environment and workspace, preserve ECHA authorization, and verify a real no-side-effect handshake plus timeout/cancellation/provider-failure cases before exposing the adapter to task execution.

## 2026-12-10 Codex App Server initialize-only probe (verified; REQ-052 partial)

- **Implemented:** Added a backend Codex App Server stdio probe, authenticated API endpoint, and Model inspector control. The probe sends initialize/initialized protocol metadata only, uses a bounded timeout and line size, filters the child environment, maps process/protocol failures to fixed safe reasons, and never creates a thread, turn, task, or model inference.
- **Failure handling:** Added explicit tests for missing CLI, malformed protocol, handshake timeout, pre-cancel, in-flight cancellation, and credential filtering. Process termination and stdout errors are contained.
- **Security boundary** ECHA authentication and the existing loopback service boundary remain in force. The child environment omits ECHA/provider API-key variables. The local CLI still runs as the current user and may read its own Codex configuration. This probe sends no task or workspace content.
- **Review:** An independent protocol/security review found no blocker. The review confirmed the installed CLI accepts the real initialize-only handshake; cancellation affordances in the UI and additional malformed/timeout coverage were identified and addressed where applicable.
- **Verification:** Root tests 278/278; web tests 55/55; root and web typechecks, root and web production builds, production web dependency audit, and direct CDP smoke passed. The actual installed Codex CLI returned available=true over stdio with inferenceStarted=false. CDP validated the Model inspector control in the built app and confirmed the conversation did not change. No model inference or Codex task turn was run.
- **Checkpoint:** Source and tests committed as 3414757 (feat: add local Codex App Server probe), based on df188ad. Seven interrupted-smoke screenshot files remain modified but unstaged and uncommitted.
- **Remaining scope:** REQ-052 is partial. Durable Codex thread/turn mapping, streamed event translation, approval requests, project workspace binding, task cancellation/recovery, completion verification, and opt-in data-sharing controls are not implemented. Codex readiness is not evidence of account authorization or model inference. Phase 15 rich output and other requirements remain open.
- **Exact next executable action:** Implement the full opt-in REQ-052 Codex App Server task worker behind the existing Engineering task lifecycle. Persist thread/turn mappings; translate events and approval requests into ECHA task, event, and permission records; enforce project workspace and environment boundaries; propagate cancellation and recovery; and keep local-only mode excluded from Codex/cloud execution. Continue the remaining Phase 15 and other queued requirements immediately afterward.

## 2026-12-10 Codex App Server transport hardening checkpoint

- **Current phase/requirements:** Phase 10, REQ-052 remains partial. The local probe and transport are available, but no Codex task worker or thread/turn inference path has been connected.
- **Implemented:** Bound the client to an explicit `cloud-assisted` privacy selection and stable workspace-directory identity. Added strict allowlisting and validation for the installed CLI's generated v2 command/file approval request shapes, immutable approval evidence, one-shot request correlation, duplicate-ID fail-closed behavior, bounded concurrency and queued protocol bytes, timeout/abort outcome-unknown reporting without retries, listener failure containment, and enforced child shutdown.
- **Verification:** Focused client tests passed **5/5**; full root suite **283/283**; web suite **55/55**; root and web typechecks and production builds passed. The installed `codex app-server --stdio` completed the actual client initialize/initialized handshake using the project workspace identity. The run sent no task prompt and started no thread, turn, account request, or inference. The web build retains the known lazy C++ grammar warning (796.96 KB uncompressed, 55.59 KB gzip).
- **Checkpoint:** Verified source commit `874fb00` (`fix: harden Codex App Server transport`) contains only the client and focused test. Seven prior production-smoke screenshots remain uncommitted and excluded.
- **Remaining scope:** No durable `codex_runs` mapping, task worker, progress/event persistence, dedicated Codex approval records/UI, ECHA task cancellation to exact turn, restart recovery, or ECHA verification handoff exists. No live Codex account access or inference was tested.
- **Exact next executable action:** Add the opt-in Codex worker inside `Harness.runNext()` after exact task claim and authorized-workspace validation. Persist task/attempt/thread/turn state before `turn/start`; initially decline command/file-change approvals; bound/redact lifecycle events; interrupt the exact turn on cancellation without retrying uncertain starts; and leave task completion in `verifying` for `Harness.verify()`. Keep the native local-only path as the default, then continue the persistent-agent and remaining specification queue.

## 2026-12-10 Codex task integration and workspace data boundary (verification in progress)

- **Current phase/requirements:** Phase 10, REQ-052 partial. The full Codex App Server task slice is now present in the working tree; production task execution remains disabled pending account and sandbox gates.
- **Implemented:** schema-27 durable Codex run records; worker lifecycle with bounded progress and exact-turn cancellation; authenticated API/Harness task-engine selection; explicit decline of Codex command/file-write approvals; proposal review, explicit apply and independent ECHA verification. The worker requests `readOnly` with a restricted readable root and network disabled.
- **Privacy boundary:** ECHA creates a disposable snapshot from allowlisted safe text/source files (200 files, 64 KiB/file, 4 MiB total). It excludes ignored/private paths, recognized likely-secret content, hidden directories, links/reparse points, hardlinks, binaries/invalid UTF-8, NUL and oversized files. Every observed/proposed path must be in the manifest and the original file hash must still match before proposal acceptance. Stale ECHA snapshots are eligible for startup cleanup after one hour when the owning process is no longer alive.
- **Focused verification:** root typecheck passed; snapshot and integration tests passed **6/6**; Codex worker and integration tests passed **11/11** earlier in this turn. A fake Codex transport verified explicit proposal/apply/verify flow and rejection of excluded or changed source files.
- **Limitations:** No live Codex account check or model turn was run. Default Codex read-only sandbox may grant broad host reads; the isolated-profile helper must prove the actual Windows read boundary with harmless local commands before the UI can enable the production engine. Focused tests do not satisfy live inference acceptance.
- **Latest verified Git checkpoint:** `1bbc34d`; current source and documentation changes are uncommitted. The seven modified production-smoke screenshots are preserved and excluded.
- **Exact next executable action:** complete review of the profile probe; fix false-positive denial detection, test a sibling under `%TEMP%` and a user-profile sibling, and align snapshot-root detection. If actual sandbox enforcement is unavailable, keep the factory disabled. Then run full root/web tests, typechecks, builds and direct-CDP smoke, update state/traceability, inspect staging and commit only verified files. Immediately continue with Phase 9 REQ-043–047 Windows UIA work or the next independent queued requirement.

## 2026-12-10 Codex production security gate and verification checkpoint (verified partial)

- **Current phase/requirements:** Phase 10, REQ-052 remains partial. The task path, isolated profile gate and startup wiring are implemented; production Codex is unavailable on this host.
- **Security gate:** Factory creation now requires a successfully verified stale-snapshot cleanup, an ECHA-managed isolated profile, usable App Server account metadata, Windows sandbox readiness and exact synthetic read-denials outside the approved root. The actual factory repeats readiness, account metadata and allowed/denied probes on each task client. Startup logs only fixed safe reason codes.
- **Actual local probe:** The installed Windows App Server returned `windowsSandbox/readiness.status = notConfigured`. The probe failed closed before `command/exec`; it did not inspect account metadata or credential contents and did not start a thread, turn or inference. Codex remains unavailable in the UI.
- **Verified implementation:** A 200-file / 4 MiB bounded text-only snapshot with SHA-256 manifest, hash-bound full-file proposals, explicit user apply and ECHA verification. A fake transport validates the lifecycle only; it is not production inference evidence.
- **Verification:** Focused Codex/profile/snapshot suites **38/38**; full root suite **321/321**; full web suite **60/60**. Root/web typechecks, root/web production builds, focused Codex disabled-state direct-CDP, and complete production direct-CDP smoke passed. An initial web suite failure was a stale copy assertion; the test now checks the displayed bounded-snapshot disclosure and passes.
- **Technology alignment:** The current code uses Node 24/TypeScript, Hono with ElysiaJS document routes, TypeBox schemas, React/TanStack Query/Tailwind/Radix and local shadcn-style primitives, SQLite/FTS5, direct CDP, and a Rust N-API workspace filesystem capability. OpenAI Responses is an optional provider adapter; Codex App Server is the guarded engineering adapter. Tauri/UIA, TanStack Router/Virtual, Zustand, OpenAI Agents SDK workflow integration, and Dot-like scheduler/daemon remain unimplemented. Public Dot behavior is used as a product reference; no private Dot stack/API is claimed.
- **Checkpoint:** Current verified base before committing is `1bbc34d`; all implementation changes and seven earlier production-smoke screenshots remain in the working tree. The screenshots are preserved and will not be staged.
- **Remaining scope:** No Codex account authentication or live inference, effective sandbox boundary, active-turn restart recovery, complete REQ-052 acceptance, Windows UIA, Dot daemon, voice, Tauri shell or release gate has been proven. All 104 requirements and 19 phases remain open unless their traceability gates say otherwise.
- **Exact next executable action:** Stage named source, test and implementation-record paths only, excluding all screenshot artifacts, inspect staged content and secrets, and commit this verified REQ-052 partial checkpoint. Then start Phase 9 REQ-043 with a read-only Windows UIA vertical slice (visible-window enumeration plus bounded UIA tree) behind a dedicated native service and authenticated route; test on Windows against Notepad and denial/cancellation/identity cases before adding mutating actions.

## 2026-12-10 Codex event guard checkpoint and next Phase 9 slice

- **Current phase/requirements:** Phase 10 REQ-052 remains partial; Phase 9 REQ-043–047 is next and has not started.
- **Verified security correction:** the App Server worker rejects documented or unknown tool-action items, action output deltas and non-empty diffs; it checks the completed turn's item list too. The Harness does not treat Codex output as test evidence. Production Codex remains unavailable until the existing Windows sandbox and profile gates pass.
- **Verification:** Codex worker/integration tests **15/15**; full root suite **323/323**; root typecheck/build passed; targeted production direct-CDP Codex engine smoke passed and confirmed unavailable status with no task or inference request. Web suite **60/60**, web typecheck/build and broad production CDP passed earlier in this work unit before the root-only security correction.
- **Checkpoint:** `5d6f00f` (`fix: reject Codex tool activity as evidence`) includes only the verified worker, Harness and regression tests. The prior guarded Codex integration is committed at `61ef30f`. Seven previously modified browser-smoke screenshots remain unstaged and outside these commits.
- **External status:** the installed Windows App Server still reports `windowsSandbox/readiness.status = notConfigured`; no command, account metadata, credential, thread, turn or inference was accessed. OpenAI inference and production Codex inference remain unverified. Use official public SDK/protocol capabilities where available; Dot-like persistent behavior must remain ECHA-owned because private Dot internals are not public.
- **Exact next executable action:** begin REQ-043 with a separate Rust `windows-rs` UI Automation service and a bounded, user-triggered read-only inspection API. Bind opaque target selections to HWND, PID, process creation time and interactive session; use private inherited IPC, a one-use capability, cancellation, password/value suppression, node/depth/byte/deadline caps and identity rechecks. Then run deterministic boundary tests and real Windows Notepad/Explorer/native-dialog checks, recording live Windows results separately from mocks.

## 2026-12-10 Windows UI Automation live vertical slice

- **Current phase/requirements:** Phase 9, REQ-043–045 and REQ-047 are partial. REQ-046 is not started. The 104-section/19-phase release remains incomplete.
- **Implementation:** added a separate Rust `windows-rs` executable, bounded capability IPC, a 128 MiB process-memory ceiling, project-scoped authenticated Hono routes, TypeBox validation, ephemeral target grants, cancellation, window/process/session identity checks, sensitive/elevated/protected target rejection, bounded UIA control-view traversal, and a project inspector UI. The panel explicitly describes what local window metadata and UIA fields are read and what is not captured or sent to a model. The tree-walker now reports depth/node truncation and fails closed on its internal deadline.
- **Live evidence:** the built Rust worker enumerated 19 visible Windows windows and inspected a test Notepad window with 52 controls. The built production app then completed authenticated enumeration and rendered a real native accessibility tree via direct CDP. These checks verify read-only inspection only; no text entry or file-save workflow ran.
- **Verification:** Cargo format/test/release build passed; Windows UIA service tests 4/4; root tests 327/327; web tests 60/60; both typechecks/builds passed; production UIA direct-CDP flow passed with one rendered control and no model request. Existing seven CDP screenshots remain untouched and unstaged.
- **Checkpoint:** latest committed commit is `5d6f00f`; UIA code and this status update are still uncommitted. The existing recovery backup remains present; no backup or user data was removed.
- **External limitations:** Codex task execution remains disabled because the host sandbox is `notConfigured`; live OpenAI inference remains unavailable because no API key is configured. Dot’s private stack or personal-Dot API is not public; ECHA-owned persistence, scheduling and connected-app controls remain unfinished.
- **Exact next executable action:** review the staged source and documentation changes, commit this verified read-only UIA slice without screenshots, then add a typed UIA action registry with per-action user approval and stale-window/foreground revalidation. Exercise the Deliverable Notepad workflow on an authorized temporary file and independently verify read-back before expanding to Explorer/dialogs and the broader Phase 9 boundaries.

## 2026-12-10 read-only Windows UIA checkpoint committed

- **Current phase/requirements:** Phase 9 REQ-043–045 and REQ-047 remain partial; REQ-046 is not started. The 104 requirements and 19 phases are not complete.
- **Verified code checkpoint:** `c68cd55` (`Add read-only Windows UI Automation slice`) commits the Rust `windows-rs` worker, bounded IPC and 128 MiB process cap, authenticated project API, TypeBox validation, UI panel, focused tests, live CDP smoke path, build integration, and implementation records. The stack-alignment record also distinguishes public APIs and observable ChatGPT/Dot behaviors from private internals.
- **Actual verification:** Rust formatting, Windows unit test (1/1), release build, UIA service tests (4/4), root tests (327/327), web tests (60/60), root/web typechecks and builds, live Windows enumeration (19 windows), Notepad UIA inspection (52 controls), and integrated production UI/API/CDP inspection (one rendered real control) passed. This proves read-only UIA inspection only. No UIA action or file save was run.
- **Working tree:** seven prior CDP screenshot changes remain intentionally unstaged; all UIA source and records are committed. The validated ignored backup remains present.
- **Exact next executable action:** implement one-use, short-lived UIA action approvals bound to project, target identity, unique current element and typed action/argument digest. Revalidate foreground, process creation time/session/user/integrity, window and element immediately before/after execution. Add only narrow Notepad `Edit.SetValue` and `Button.Invoke` actions; constrain the accepted save path to a new file under an authorized ECHA fixture directory, then read back bytes independently. Test approval replay/expiry/project mismatch, focus change, window reuse, ambiguous/stale element, privilege denial and cancellation races before broader Explorer/dialog support.
- **Unresolved external limits:** live OpenAI inference has no configured key; production Codex task execution is disabled because Windows sandbox readiness is `notConfigured`; no authorized cloud worker host is configured. Dot is treated as a behavior reference only; its private runtime/API is not public.

## 2026-12-10 UIA action and public technology alignment

- **Current phase and requirements:** Phase 9; REQ-043–045 and REQ-047 remain partial, while REQ-046 is not started. The full 104-section/19-phase acceptance contract remains incomplete.
- **Implemented:** the working tree adds exact UIA action review, short-lived single-use approvals bound to project/target/type/accessibility identity/bounds/value, authenticated server revocation, cancellation/uncertain-outcome audit, and a per-request secret channel between Node and the Rust worker. The web panel supports bounded `Document.SetValue` and labelled Button/MenuItem invocation. Two live Notepad runs separately approved text entry, File/Save menu invocation, and independent exact-byte readback.
- **Public technology alignment:** ECHA uses OpenAI's official Node SDK/Responses API for text, streaming, structured output and function calls; a direct public Codex App Server stdio client for the guarded engineering lane; and ECHA-owned components for Dot-like persistent agents. The Agents SDK, OpenAI computer-use tool, Realtime voice and personal-Dot API are not integrated. Private product internals are not inferred. See `TECHNOLOGY_ALIGNMENT.md`.
- **Verification:** UIA service tests 7/7; Rust format/tests/release build passed (2 native tests); root suite 330/330; web suite 60/60; root/web typechecks passed; root/web production dependency audits reported no known vulnerabilities. Production UIA CDP smoke verified authenticated inspection, real control discovery, exact action review and server-side revoke without invoking an action or model. Root/web builds passed for this source state; the web build retains its existing large lazy C++ grammar warning.
- **Checkpoint status:** code and implementation records are committed as partial Phase 9 checkpoint `25c6a2c`. Seven modified production screenshots remain excluded; the validated in-repository recovery backup and ignored UIA test fixture remain intact.
- **External blockers:** no OpenAI API key is configured; the installed Codex App Server reports `windowsSandbox/readiness.status = notConfigured`; no authorized cloud worker host is configured. No private Dot SDK/API is available to integrate.
- **Exact next executable action:** live-check Explorer and a representative native file dialog, then test protected/elevated target denial, stale target reuse, and active cancellation. Continue with REQ-046 authorized screenshot and DPI/focus-aware visual actions, confidence checks, recapture, and emergency stop.

## 2026-12-11 scoped specialist roles vertical slice

- **Current phase and requirements:** Phase 11, REQ-023 partial. REQ-022 supervisor/parallel delegation and REQ-024 durable typed handoffs remain open; ECHA's 104 requirements and 19 phases remain incomplete.
- **Implemented:** Added typed specialist roles to durable task-plan steps and the accessible plan editor. The harness applies role-specific guidance, filters advertised tools, enforces the same restriction on returned model calls, and only reuses completed plan steps when the specialist remains unchanged. General/coding can propose reviewable patches; read-only roles cannot, and role selection does not grant permissions or skip independent verification.
- **Technology alignment:** ECHA continues to use the public OpenAI Node SDK/Responses API for optional cloud inference and the public Codex App Server stdio protocol for the guarded engineering adapter. The public Agents SDK provides handoffs and specialist workflows, but ECHA's existing harness remains authoritative for provider routing, durable task state, scopes and approvals. Dot has no public private-runtime SDK; its persistent/proactive behaviors remain ECHA-owned. Updated official references are in `TECHNOLOGY_ALIGNMENT.md`.
- **Verification:** Focused specialist/harness/plan suite **40/40**; full root suite **337/337**; full web suite **60/60**; root/web typechecks and builds passed; root/web production dependency audits found no known vulnerabilities. Production direct-CDP smoke passed keyboard role selection and authenticated API persistence. Seven screenshots from the run were saved in ignored `.data/specialist-cdp-evidence`; the seven pre-existing modified `web/evidence/production-*.png` files remain excluded from staging. No live model inference occurred.
- **Known build note:** Vite retains the existing lazy C++ grammar chunk warning (796.96 KB uncompressed, 55.59 KB gzip).
- **Verified code checkpoint:** `52d362c` (`feat: add scoped task specialist roles`) contains the specialist implementation and tests. The records are being checkpointed separately; seven user-modified screenshots remain unstaged.
- **External blockers:** OpenAI live inference remains unavailable without `ECHA_OPENAI_API_KEY`; the guarded Codex task engine remains unavailable because Windows sandbox readiness is `notConfigured`; no authorized cloud worker host exists. These did not block the local specialist slice.
- **Exact next executable action:** implement a bounded Phase 11 supervisor handoff over durable child-task records: create project-scoped assignments with parent/child IDs, separate scoped contexts and budgets, parent cancellation propagation, conflict/evidence collection, and recovery behavior; add tests that prove isolation and no duplicate side effects before enabling parallel execution.

## 2026-12-11 Phase 11 bounded specialist assignments

- **Current phase:** Phase 11; REQ-024 partial. ECHA's 104 requirements and 19 phases remain incomplete.
- **Implementation:** Added durable, idempotent parent/child specialist assignments with a strict depth-one limit, eight-child cap, effective bounded model/tool/time budgets, one-step child plans, authenticated project-scoped API and accessible task-card UI. The user explicitly starts the exact child task. Parent cancellation cancels queued children and signals active ones without falsely marking them stopped.
- **Technology use:** The assignment execution stays on ECHA's shared TypeScript harness and policy broker. The OpenAI Node SDK/Responses API remains the optional cloud provider; Codex App Server remains a separate guarded engineering lane; Dot-like persistence is implemented in ECHA-owned SQLite and UI. No OpenAI Agents SDK, private Dot runtime or unverified production provider was introduced.
- **Verification:** `pnpm test` passed **341/341**; `pnpm --dir web test` passed **61/61**; root/web typechecks and builds passed. `node web/scripts/smoke-cdp.mjs --production` passed the integrated local application flow, including the new specialist assignment UI and persisted child plan budget. The smoke did not call a model. The assignment help text measured **5.53:1** contrast. `git diff --check` passed and `.data` backup/provider credentials are ignored.
- **Checkpoint:** code is committed as `83eebed` (`feat: add bounded specialist task assignments`). Seven pre-existing modified production screenshot files remain untouched and unstaged. The in-repository ignored recovery backup remains present.
- **Still open:** supervisor-driven planning/fan-out, parallel scheduling, isolated context/grant transfer, result/evidence envelopes, conflict detection/review, failure recovery and role-specific evaluations. This slice is not full multi-agent acceptance.
- **Exact next action:** inspect the task evidence and event model, then add a durable typed child-result/evidence record and a deterministic same-key disagreement detector. Keep synthesis reviewable and evidence-bound; do not treat model text or an unsupported claim as verified truth. Add parent refresh/recovery behavior and tests before enabling parallel child execution.

## 2026-12-11 Phase 11 REQ-024 recovery and retry checkpoint

- **Current phase:** Phase 11. REQ-024 is partial; the 104 requirements and 19 phases remain incomplete.
- **Recovered work:** checkpoint `7f6324c` adds durable bounded assignment reports, claim-state integrity, exact-key conflict detection, structured workspace claims, verifier separation, retry state transitions, API conflict mapping and accessible result/conflict/review UI. Checkpoint `f3dc29f` adds the retry operation to OpenAPI, server-reported attempts remaining, retry-limit UI, failure guidance and explicit unbound accept/reject coverage.
- **Technology alignment:** OpenAI's public Responses Node SDK remains the optional cloud provider for implemented text, stream, structured output and function-call surfaces; unsupported vision/audio/embedding flags are filtered. The public Codex App Server stays a guarded local stdio lane and remains unavailable for task execution on this host. Dot-like persistence stays ECHA-owned because there is no public personal-Dot runtime API. Public Agents SDK is not integrated because ECHA's existing provider router, task store, grants and approval broker remain authoritative. No private product internals are assumed.
- **Verification:** root suite **348/348**, web suite **61/61**, root/web typechecks and builds passed. The retry/OpenAPI/harness focused suite passed **37/37**. Production direct-CDP passed the assignment flow and wider desktop/mobile smoke; no inference ran. Production audits in this work unit found no known vulnerabilities; the follow-up changed no dependencies. Vite retains its lazy C++ grammar size warning.
- **Checkpoint state:** verified code checkpoints `7f6324c` and `f3dc29f`; implementation records are being updated. The seven pre-existing modified `web/evidence/production-*.png` files remain unstaged. The ignored `.data/echa-backup-195e987.zip` exists and was left unchanged.
- **Remaining REQ-024/023 work:** supervisor claim disposition/synthesis, parallel scheduling, per-child isolation transfer, parent recovery after specialist failure and role-specific evaluations. Structured claims remain specialist-reported, not verified facts.
- **Exact next action:** start REQ-022 with a durable supervisor execution record and bounded worker claims. Design project/parent isolation, separate per-child context and effective budgets, deadlines/cancellation, no duplicate side effects after restart, and observable API/UI state before enabling parallel dispatch. First implement the smallest durable worker-lease slice and test fail/restart recovery with deterministic adapters; keep mocked inference distinct from provider evidence.

## 2026-12-11 Phase 11 supervisor checkpoint

- **Current phase and requirements:** Phase 11; REQ-022 partial, REQ-023 partial, REQ-024 partial. The 104-section/19-phase product remains incomplete.
- **Committed implementation:** `eb02468` (`feat: add bounded local supervisor runs`) contains durable local supervisor runs, exact-child dispatch, two-worker concurrency, idempotency, cancellation, restart recovery without replay, a database-enforced deadline, local model tool-capability gating, authenticated API/OpenAPI and accessible TanStack status/review UI.
- **Verified acceptance:** only assigned child IDs are dispatched. Child runs use the native ECHA harness with completion-only tools and do not inherit parent transcript, workspace, plugin, MCP or approval context. Human verification remains required. The code checkpoint excludes the seven pre-existing modified production screenshots and ignored `.data` artifacts.
- **Verification:** focused supervisor/model tests 26/26; `pnpm test` 357/357; `pnpm --dir web test` 62/62; root/web typechecks and builds passed; direct-CDP `--production --supervisor-only` passed the integrated UI/API/review path. The browser flow uses a deterministic local test adapter and is not production inference evidence. Vite retains the lazy C++ grammar warning (796.96 KB uncompressed / 55.59 KB gzip). `git diff --cached --check` passed before the source commit.
- **External blockers:** live OpenAI inference has no configured API key; Codex production task execution remains fail-closed because Windows sandbox readiness is `notConfigured`; no authorized cloud worker host or public personal-Dot runtime/API is available. This work did not repeat live Ollama, FreeLLMAPI or OmniRoute inference.
- **Unfinished Phase 11 work:** supervisor conflict disposition/synthesis, parent recovery after child failure, role evaluation, broader grant/context transfer, and complete multi-agent acceptance. ECHA's 104 requirements and 19 phases remain in progress.
- **Exact next executable action:** implement evidence-bound supervisor conflict disposition and parent recovery for typed child reports; add authenticated API/UI review state, tests for contradictory claims/failed children/cancellation/restart, and independently verified acceptance before enabling automatic synthesis.

## 2026-12-11 Phase 11 REQ-024 conflict disposition slice

- **Current phase and requirements:** Phase 11; REQ-022, REQ-023 and REQ-024 remain partial. ECHA's 104 requirements and 19 phases remain in progress.
- **Implemented:** schema 34 adds an append-only `agent_assignment_conflict_reviews` journal. Conflicts have deterministic SHA-256 fingerprints over the ordered current observations. An authenticated project/parent-scoped API records a human selection or keep-unresolved decision with an idempotency key; a changed report fingerprint invalidates the old review. OpenAPI and the TanStack UI expose the review, with explicit text that a selected value remains unverified. Conflict observation rows use stable result IDs.
- **Verification:** root 360/360; web 63/63; both typechecks and builds passed. Production direct-CDP covered two conflicting children, review persistence, independent child task review, safe claim labeling, and parent remaining queued. The deterministic local provider was a test adapter, not production inference. The review note's rendered contrast was 5.69:1.
- **Recovery:** fixed the stale foundation test expectation from schema 33 to schema 34 and two CDP assertion/selector defects. A read-only implementation review found no high-severity issue; it identified and the implementation fixed duplicate React keys for repeated child-result values.
- **Checkpoint:** verified source commit `8c66829` (`feat: add human conflict disposition for specialist reports`); explicit staging excluded the seven modified production screenshots, ignored backups, provider credentials, databases and other generated data. The documentation checkpoint will record this commit after review.
- **Exact next executable action:** implement explicit retry for one settled failed supervisor child by creating a fresh run for only that safe queued child. Require a nonterminal parent, a settled prior run, no active lease or pending/uncertain effects, remaining attempt budget and a fresh plan revision; retain the earlier run and reports and never replay uncertain work after restart. Add authenticated API/UI, sibling non-replay, attempt-cap, uncertainty, cancellation and recovery tests. Keep parent completion and report verification separate.

## 2026-12-11 Phase 11 safe failed-child retry

- **Current phase and requirements:** Phase 11; REQ-022, REQ-023 and REQ-024 remain partial. The full 104-section, 19-phase product remains incomplete.
- **Implemented:** schema 35 adds durable monotonic assignment attempt counters, plan-revision binding for supervisor children, prior-run child-state snapshots and an idempotent retry journal. An authenticated retry route creates a fresh supervisor run with only the selected settled failed/blocked child after checking the parent is nonterminal, the prior run is settled, the plan is current, no active lease/pending/uncertain effect/workspace binding exists, and the attempt budget remains. Previous reports and run history are retained; parent and sibling state do not change. The TanStack UI exposes accessible in-progress, success and error feedback.
- **Review:** security review found no actionable correctness or security defect. UI review corrected the CDP log to distinguish sequential replay from backend concurrency coverage and added a screen-reader pending announcement.
- **Verification:** focused assignments/supervisor/contracts 25/25; root `pnpm test` 365/365; web `pnpm test` 63/63; root/web typechecks and production builds passed; `pnpm audit --prod` and `pnpm --dir web audit --prod` report no known vulnerabilities; `node --check web/scripts/smoke-cdp.mjs`, `git diff --cached --check`, and staged credential-pattern scan passed. Direct-CDP production app flow verified first-attempt failure, accessible retry progress, fresh one-child run, prior snapshot preservation, idempotency replay, sibling non-replay and unchanged parent. The provider was a deterministic local test adapter; this is not production inference. Vite retains its existing 796.96 KB uncompressed C++ grammar chunk warning.
- **Checkpoint:** source commit `11b17da` (`feat: retry failed supervisor child safely`). The seven user-modified screenshots and generated evidence image were excluded from the commit. Existing ignored recovery archive remains intact.
- **External blockers:** no new blockers. The December 10 protected probe verified single actual inference checks for Ollama, FreeLLMAPI and OmniRoute, but availability is time-sensitive and was not rechecked here. OpenAI live inference still lacks configured credentials; Codex production task execution remains fail-closed because Windows sandbox readiness was `notConfigured`; no authorized cloud worker or public personal-Dot runtime/API is available.
- **Exact next action:** inspect supervisor finalization, child result/conflict review storage and task-plan revisions. Implement a durable fingerprint-bound parent-recovery packet and an authenticated human review/resume flow after failed child execution. Keep parent status queued/non-completed and structured child claims explicitly unverified; add stale-packet, restart, cancellation, API, UI and direct-CDP verification before proceeding to synthesis and the next queue item.

## 2026-12-11 Phase 11 durable parent recovery

- **Current phase and requirements:** Phase 11; REQ-022/023/024 remain partial. The full 104-section, 19-phase product remains incomplete.
- **Implemented:** schema 36 persists fingerprint-bound parent recovery packets with current settled child states, latest reports and current conflict dispositions. Preparation is authenticated, parent/run scoped and idempotent; preview returns no report text; consumption is one-use and bound to the live exact-parent task lease. A later child report is usable only when an authorized retry journal and current plan revision match. The harness sends the packet only to the exact local native parent, labels every specialist claim untrusted and reported, and still requires independent parent verification. The UI places recovery after child reports/conflicts, identifies the source run, requires explicit review and local-only execution, and keeps the action disabled until a fingerprint-bound checkbox is selected.
- **Review and recovery cases:** settled failure, stale preview, changed parent plan after packet approval, file-backed restart, replay rejection, cross-parent packet rejection, cloud/Codex/plugin/approval scope rejection, safe child retry followed by successful review, and delivery of that later retry's latest report were exercised. A security review found no actionable privacy or replay issue. The UI review found and fixed a historical-source-run visibility regression and low-contrast checkbox focus ring.
- **Verification:** focused supervisor tests 14/14; root `pnpm test` 366/366; web `pnpm test` 63/63; root/web typechecks and production builds passed. Production direct-CDP verified failed attempt, isolated child retry, independent review, older failed source run recovery, exact-parent local-only handoff, latest retry report, keyboard focus, and parent remaining in `verifying`. The provider was a deterministic local test adapter, not production inference. Staged credential-pattern scan found 0 matches; `git diff --check` and `node --check web/scripts/smoke-cdp.mjs` passed.
- **Checkpoint:** source commit `0cb2135` (`feat: recover parent from supervisor failures`). The seven pre-existing modified production screenshots and the generated retry screenshot were excluded. The retained ignored recovery archive remains unchanged.
- **External blockers:** no new blockers. Live OpenAI inference still lacks configured credentials; Codex production task execution remains fail-closed because Windows sandbox readiness is `notConfigured`; no authorized cloud worker or public personal-Dot runtime/API is available. The prior backup-cleanup automatic-review rejection remains in force.
- **Exact next action:** implement durable specialist synthesis for settled supervisor runs. Start with a typed synthesis packet that merges the latest reports and conflict dispositions across the selected child runs, retains reported/unverified claim labels, and can only inform the queued parent through an explicitly local reviewable handoff. Add API/UI, stale-fingerprint, retry-history and independent-parent-verification tests before continuing Phase 11.

## 2026-12-11 Phase 11 REQ-022/024 local synthesis verification

- **Current phase and requirements:** Phase 11; REQ-022/024 remain partial, REQ-023 role-specific evaluation remains open. ECHA's 104 requirements and 19 phases are not complete.
- **Implemented:** schema 37 adds durable synthesis records and generation states. The authenticated API builds a typed, fingerprint-bound packet only from the selected run's current settled child reports, then makes one local-only structured-output request without tools. The server validates every finding's report IDs and restores unresolved conflict keys from source data. Storage recomputes conflicts over assignments in the selected run only; this prevents a synthesis or recovery packet from exposing observations from another run on the same parent. The TanStack UI exposes a reviewable draft, conflict/missing-evidence labels, keyboard focus, and explicit one-use local handoff to the exact parent. The parent remains in `verifying` pending independent review.
- **Review findings and fixes:** security review identified the cross-run conflict-observation leak and it was fixed with a regression test covering a later run's conflicting claim. UI review found no blocking accessibility or integration defects; a missing client contract test was added. Direct-CDP initially exposed two smoke-test defects: the provider's current tool list overwrote evidence of earlier specialist calls, and the handoff button was focused while disabled. Both checks now verify cumulative tool use and a real enabled keyboard handoff path.
- **Verification:** focused root supervisor/assignment/contract tests 29/29; web API client tests 35/35; full root `pnpm test` 369/369; full web `pnpm --dir web test` 64/64; root/web typechecks and production builds passed; `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. Production direct-CDP `--production --supervisor-synthesis-only` passed parallel child completion, independent reviews, structured local no-tools synthesis, source report IDs, conflict preservation, keyboard focus and exact-parent local handoff. The local adapter was deterministic; this is not production inference.
- **Technology boundary:** this follows ECHA's Node/TypeScript, Hono, ElysiaJS, TypeBox, React/TanStack, SQLite, Rust/Tauri and direct-CDP stack. OpenAI Responses remains an optional public provider adapter; Codex App Server is a separate guarded engineering integration. Dot-like persistence remains ECHA-owned because no public personal-Dot runtime/API is documented. Live OpenAI/Codex/provider inference was not rerun in this work unit.
- **Preserved working-tree items:** seven user-modified production screenshots and the untracked retry evidence image remain unstaged. The ignored recovery backup `.data/echa-backup-195e987.zip` exists and was not modified. New CDP evidence stays under ignored `.data/echa-supervisor-synthesis-20261211`.
- **Latest verified source checkpoint:** `62a4879` (`feat: synthesize supervisor reports locally`). It contains the implementation and this milestone's traceability, progress, blocker, queue, test and public technology-alignment records; pre-existing screenshot changes were excluded.
- **External blockers:** unchanged and not freshly re-probed. Live OpenAI inference still lacks configured credentials; Codex task execution remains fail-closed because Windows sandbox readiness was `notConfigured`; no authorized cloud worker host or public personal-Dot runtime/API is available. The local CDP/test adapter must not be represented as production inference.
- **Exact next action:** add and run role-specific specialist evaluation fixtures for research, coding, document, security, automation, testing and review. Inspect current plan-role schemas and tool filters, then add role-by-role allowed-tool and typed-output acceptance tests in `test/harness.test.ts`, `test/task-plan.test.ts` and `test/agent-assignments.test.ts`; expose only verified role behavior in the UI and keep unverified routing claims explicit.

## 2026-12-11 Phase 11 REQ-023 specialist role evaluations

- **Current phase and requirements:** Phase 11; REQ-023 partial; REQ-022/024 remain partial. Full ECHA acceptance remains outstanding.
- **Implemented and verified:** table-driven evaluation fixtures now cover every supported role (`general`, `supervisor`, `research`, `coding`, `document`, `security`, `automation`, `testing`, `review`). They assert the role's distinguishing instruction, exact workspace/patch/skill/MCP/completion tool policy, and rejection of browser, Windows, terminal and nested-agent capabilities. An integration fixture runs all nine roles through one shared `ModelRegistry` and the real Harness with a bounded local workspace; each receives its own guidance and expected local tool surface, and completion only advances the step/task to independent `verifying` review.
- **Verification:** specialist/harness/plan tests 44/44; root full suite 370/370; root typecheck and native+TypeScript build passed. The shared registry used a deterministic local test adapter; this is not production inference. Latest full web suite remains 64/64 from the preceding verified checkpoint; no web files changed in this role-evaluation unit.
- **Verified source checkpoint:** `87398ae` (`test: evaluate specialist role boundaries`); it follows the synthesis implementation checkpoint `62a4879` and preserves the screenshot changes.
- **Remaining:** the master role list includes personas not yet represented in the nine-role taxonomy, and no role has separate model routing. Browser/Windows, memory, voice, scheduling and other capabilities must not be granted by labels alone.
- **Exact next action:** extend the role taxonomy through the existing TypeBox schemas, persistence constraints, API client and accessible UI selector. First inspect the assignment table constraint and migration path, then add the missing architect/engineering/debug/QA/DevOps/UI-UX/data/personal/conversation/browser/Windows/memory/voice/verification profiles with explicit non-inheriting policies. Do not advertise an unavailable browser, native UI, audio, memory or background tool; add migration and role-matrix tests before exposing each role.

## 2026-12-11 Phase 11 specialist catalog expansion and UI steering

- **Current phase:** Phase 11 REQ-023 partial. The user has steered the immediate next work unit to the attached “Complete technical breakdown: ChatGPT, Codex, and Dots” plus the pasted activity-centered UI blueprint.
- **Implemented:** 23 task-plan personas and 21 assignment personas, including the §23 role catalog; version 37→38 assignment-table migration preserves reports and foreign keys. Every role has an explicit prompt/tool matrix, and tests check schema/catalog parity, per-role Harness tool exposure, review gating and every role's persisted assignment. The React plan/assignment controls expose role choices and warn that unavailable capabilities remain unavailable.
- **Verification:** root 372/372; web 64/64; root/web typecheck/build passed. Production direct-CDP `--production --supervisor-only` passed, including accessible role-selector contents and capability notice. The local provider was a deterministic test adapter; this is not production inference.
- **Verified source checkpoint:** `9870966` (`feat: expand scoped specialist role catalog`).
- **Unrelated user changes:** seven modified production screenshots and the untracked supervisor-retry screenshot are preserved and unstaged. The ignored `.data/echa-backup-195e987.zip` remains untouched.
- **Remaining Phase 11 gaps:** role-specific model/capability routing and integrations for browser, Windows, voice, memory and background work remain open; multi-agent production inference and complete acceptance remain unverified.
- **Exact next executable action:** inspect current route/UI/event APIs, then implement the pasted Dots-inspired home and seven connected sections as a real data-backed vertical slice using the existing ECHA stack. Activity states, pending approvals and task progress must come from persisted backend records/events, not demonstration data.

## 2026-12-11 Dots-inspired personal workspace

- **Current requirements:** Phase 15 REQ-066/072/074/075 are partial. The 104 requirements and 19 phases remain incomplete.
- **Implemented:** Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox are integrated into the existing React/TanStack application. New project-scoped recent-event and unresolved-inbox routes use SQLite journals; the UI consumes those APIs and the existing SSE stream. Home task creation, project selection, memory CRUD/settings, plugin lifecycle, task review and Inbox navigation use actual backend handlers. Chat and Developer remain available as dedicated views. Activity summaries never render event payloads, and the Inbox only presents unresolved server-returned items.
- **Verification:** full root suite **379/379**; web suite **64/64**; root/web typechecks and production builds passed; both production dependency audits found no known vulnerabilities. Direct-CDP `--production --personal-workspace-only` passed task persistence, live event visibility, task/project views, memory save/read, catalog and Inbox API checks, responsive mobile navigation, `aria-current` and horizontal-overflow checks. The existing `--supervisor-only` UI/API regression also passed with a deterministic local test adapter; this is not production inference. Desktop and mobile screenshots were visually reviewed under ignored `.data/echa-dots-ui-cdp-20261211`.
- **Preservation:** changed production screenshots and the untracked supervisor-retry screenshot remain untouched and outside the checkpoint. The ignored `.data/echa-backup-195e987.zip` still exists and was not modified.
- **Acceptance boundary:** no Dots runtime is claimed. Standalone personal-agent profiles, background daemon, scheduling, notifications, full connected-account OAuth, screen-reader acceptance and complete Phase 15/DELIVERABLE acceptance remain open.
- **Next executable action:** continue the persistent queue at Phase 12 REQ-054. Inspect current task/assignment and memory tables, then implement project-isolated persistent personal-agent identities and goals with a minimal accessible management flow; verify that two agents retain separate goals and can resume distinct durable tasks.

## 2026-12-11 Phase 11 role-aware model routing

- **Current requirements:** Phase 11 REQ-022/023 are partial; REQ-024 remains partial. Full ECHA acceptance remains open.
- **Implemented:** the shared Harness passes the selected plan specialist role into ModelRegistry routing. Optional `ECHA_SPECIALIST_MODEL_ROUTES` configuration accepts bounded exact provider/model preferences for supported roles, rejects malformed entries with a static error, honors tool-capability metadata and explicit user model/provider choices, and falls back to eligible routes when a preference is unavailable or incapable. Local-only discovery probes local providers only.
- **Privacy review fix:** `/v1/models` now defaults to local-only provider discovery. The web client passes its selected privacy mode, so gateway catalogs are probed only after Cloud assisted is selected. Invalid privacy values are rejected. Model-selection and preference fallback paths retain the local-only boundary.
- **Verification:** focused model/role routing tests **23/23**; focused web API tests **35/35**; full root suite **380/380**; web suite **64/64**; root/web typechecks and production builds passed; both production dependency audits found no known vulnerabilities. Direct-CDP personal workspace and supervisor flows passed. All inference test paths used deterministic adapters; no live provider inference was performed.
- **Acceptance boundary:** routing preferences do not activate unavailable tools or integrations. Broader model quality/failover evaluations, live provider behavior, context/grant transfer, parallel multi-agent acceptance and REQ-022/023/024 full acceptance remain open.
- **Verified source checkpoint:** `249caa5` (`feat: add activity workspace and role-aware routing`). The checkpoint excludes all modified screenshot evidence and ignored runtime data.
- **Next executable action:** continue to Phase 12 REQ-054 and build durable ECHA-owned persistent agent profiles with separate goals, project scope, memory policy and task continuation evidence.
## 2026-12-11 Phase 12 REQ-054 persistent personal-agent checkpoint

- **Status:** REQ-054 remains partial; the separate-agent task-continuation acceptance gate now has real local-provider evidence. The full 104 requirements and 19 phases remain in progress.
- **Implementation:** source checkpoint eaed57f adds project-scoped agent IDs, goals, personality, instructions, privacy and lifecycle state; immutable task-time profile snapshots; authenticated API/OpenAPI routes; durable per-agent task histories; accessible React/TanStack profile management; and the personal-agent workspace smoke. Schema 40 migrates schema 38 to agent tables and schema 39 to immutable profile snapshots.
- **Privacy and revocation:** local-only execution is enforced when either the saved task snapshot or the current profile is local-only. Workers check policy before inference/tool dispatch and poll the shared SQLite policy once per second. Pause/archive and cloud-to-local-only changes stop linked tasks across Harness processes, fail closed if policy cannot be read, and keep the saved task snapshot unchanged.
- **Verification:** full root suite 388/388; full web suite 66/66; root/web typechecks passed; root and web production builds passed; the REQ-054 focused suite passed 8/8; prior production CDP personal-agent UI smoke passed without inference. The Vite build retains its existing 796.96 KB C++ grammar chunk warning (55.59 KB gzip).
- **Actual inference after restart:** with the built ECHA API and one temporary SQLite database, two agents with distinct goals and queued tasks were created, the API was stopped and restarted on the same database, and both profiles/task histories returned with their original snapshots. A real local qwen2.5:1.5b request through ollama-custom resumed one exact task and moved it to verifying; its sibling stayed queued. The initial broader prompt produced prose with invented file evidence, so ECHA correctly blocked it; a narrower tool-focused retry then returned completion evidence. The verifying state still requires independent review and is not a completed task.
- **Infrastructure:** Ollama 0.40.21 was reachable on 127.0.0.1:11411. The ECHA run used local-only privacy and no gateway credentials. The temporary database and scripts were removed after graceful shutdown.
- **Checkpoint hygiene:** commit eaed57f contains source, tests, UI and direct-CDP smoke changes. User-modified screenshots remain unstaged. The ignored recovery archive remains present and unchanged; its parent-folder cleanup decision is still blocked by the earlier automatic review and was not bypassed.
- **Remaining REQ-054 scope:** persistent personal-agent memory, per-agent connected-app/tool grants, schedules, notifications, background execution, subagents, and independently verified task completion remain outstanding.
- **Exact next action:** begin REQ-055 with a durable opt-in background daemon and a separate per-task continue-in-background authorization. Use the shared Store, Harness, task leases and project event journal; stay local-only and completion-review-gated; expose daemon health and task controls in the authenticated UI; test restart and no-replay behavior.

## 2026-12-11 Dots activity live-event checkpoint

- **Current phase:** Phase 15 REQ-066/074/075 partial; the overall product and all 104 requirements remain in progress. The active queue remains Phase 12 REQ-055.
- **Implemented:** the SSE client reports connection establishment and resumes from a cursor bootstrapped from persisted project events. The app exposes connecting/connected/reconnecting/offline states, retries transient failures with bounded backoff, and stops retrying on authorization/scope errors. Home and Activity show accessible live-state labels. Event summaries use only allow-listed fields, safely resolve task titles from current project tasks, and link to the exact task. The Dots CDP smoke creates a separate task through the authenticated API while Activity is open and follows its event link to that exact task.
- **Verification:** `pnpm test` **388/388**; `pnpm --dir web test` **69/69**; root and web typechecks passed; `pnpm build` and `pnpm --dir web run build` passed; production direct-CDP `--production --personal-workspace-only` passed against the production UI/API. `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. The Vite build still reports the existing 796.96 KB C++ grammar chunk warning (55.59 KB gzip).
- **Acceptance boundary:** the smoke verified initial live connection and event delivery, not a dropped-network reconnect. No inference was started. Full activity telemetry, schedules, notifications, complete assistive-technology coverage and product acceptance remain open.
- **Verified source checkpoint:** `3fdf0fe` (`feat(ui): stream actionable Dots activity`). Source and tests were committed; all eight modified or untracked `web/evidence/production-*.png` files remain unstaged and untouched.
- **Recovery archive:** ignored `.data/echa-backup-195e987.zip` was confirmed present with SHA256 `83F14EE4335A018701C5E40F6576F0C599AA5EBAF87F5884E8E96C5C357F61B5`; no backup artifact was changed. Earlier parent-folder cleanup was blocked by automatic review and remains unresolved.
- **Exact next executable action:** implement Phase 12 REQ-055: inspect `claimQueuedTaskLeaseInTransaction`, add a default-off daemon setting and default-off per-personal-agent-task background grant in a schema migration, enforce both atomically at lease claim, then add a process-owned local-only daemon that starts after interrupted-work reconciliation and shuts down before Store closure. Expose authenticated health/enable/revoke controls, integrate them into the personal-agent workspace, and test closed-UI execution, restart, lease fencing, revocation/pause and no uncertain-effect replay.

## 2026-12-11 REQ-055 detached local inference verification

- **Implementation:** recovered the interrupted schema-42 background-daemon work and completed its browser acceptance path. The worker is a separate process with an environment allowlist, loopback-only Ollama routing, local-provider filtering, SQLite daemon/task leases, a default-off global setting and a separate task grant. The personal-agent workspace exposes both controls. Dots-inspired Home now reads real project-scoped active personal-agent task summaries, labels work by immutable task-time agent identity and links pending review to the exact task.
- **Live integration:** production direct CDP created and authorized a local-only personal-agent task, enabled the daemon, closed the UI and API, restarted the API against the same temporary database, then observed actual Ollama `qwen2.5:3b` call and successfully complete ECHA's `task.recordCompletion` tool. The task moved to `verifying`; durable events record start, successful tool effect, verification transition and daemon stop. The smoke revoked the task grant, disabled the daemon, and confirmed the task remains pending independent human verification.
- **Verification:** root tests 398/398; web tests 74/74; root/web typechecks and root/web production builds passed. `node --check web/scripts/smoke-cdp.mjs`, `git diff --check`, and production direct-CDP `--production --personal-agent-daemon-inference-only` passed. Vite retains the existing lazy C++ grammar warning (796.96 KB uncompressed / 55.59 KB gzip).
- **Recovery/failure evidence:** the first broad objective was safely rejected for invalid tool input. Replacing it with a precise schema-shaped objective produced a successful real tool call. The smoke now returns terminal task failures immediately and emits only bounded task/daemon/event diagnostics without credentials. A single successful local call is not a quality, latency or reliability benchmark.
- **Checkpoint scope:** source implementation and records remain uncommitted pending final staged-diff/security review. Seven modified production screenshots and the existing ignored recovery archive are preserved and excluded from staging. The archive SHA256 remains `83F14EE4335A018701C5E40F6576F0C599AA5EBAF87F5884E8E96C5C357F61B5`.
- **Current phase:** Phase 12 remains partial. REQ-055 is now partial with a narrow real-inference/restart acceptance gate; crash recovery and the broader authorization/failure matrix remain. The Dots-inspired UI slice remains partial REQ-066/072/074/075.
- **Exact next action:** implement the first REQ-056 slice as one-time scheduled personal-agent tasks. Persist the IANA timezone and resolved UTC instant, explicit DST disambiguation and misfire policy, stable idempotency, authenticated create/list/disable controls and atomic promotion to one explicitly authorized task. Test DST gaps/overlaps, duplicate requests and daemon polls, offline recovery, disable/revocation races and restart before continuing to recurring/conditional automation.

## 2026-12-11 REQ-055 review-fix checkpoint preparation

- **Current phase:** Phase 12; REQ-055 remains partial. The next queue item is REQ-056 one-time scheduled local personal-agent tasks. The Dots-inspired seven-screen workspace remains a partial REQ-066/072/074/075 slice; all ECHA phases and requirements remain incomplete.
- **Review fixes:** daemon status, opt-in and exact-task grant operations are now described in OpenAPI; runtime stop/failure/startup-error clears stale task identity. Added regression coverage for the API contract and all cleanup paths.
- **Verification:** focused daemon/profile tests 19/19; root 399/399; web 74/74; root/web typechecks and builds; production audits clean; repeated production direct-CDP actual Ollama daemon inference passed. The task waits in `verifying` for independent human review.
- **Verified source checkpoint:** `c4c8d61` (`feat: add authorized local personal-agent daemon`). Staging excluded generated screenshots and ignored `.data`; the staged-addition credential-pattern scan found zero matches. The ignored recovery archive hash remains unchanged.
- **Exact next executable action:** read ECHA.md §56 and DELIVERABLE.md §116 in full, then implement REQ-056 schedule persistence, IANA timezone/DST resolution, idempotent due promotion, authenticated API/UI, and offline/disable/revocation acceptance.

## 2026-12-11 REQ-056 timezone foundation

- **Implemented:** REQ-056 now has schema-43 one-time schedules, authenticated create/list/disable routes, request-hash idempotency, lease-checked atomic promotion to one linked task, explicit local-only background permission, DST overlap/gap handling and offline/misfire behavior. The Personal Agents workspace exposes schedule controls and actual schedule activity summaries.
- **Verification:** root 411/411 and web 77/77 tests; root/web typechecks and production builds passed. Production direct-CDP `--personal-workspace-only` verified schedule creation, explicit permission default-off, disable, real activity summaries and the seven Dots-inspired workspaces. No model inference was started in this UI flow. Vite retains its existing large lazy C++ grammar chunk warning (796.96 KB uncompressed / 55.59 KB gzip).
- **Status:** REQ-056 is partial: recurring schedules, event triggers, proactive notifications and broader crash/revocation acceptance remain.
- **Exact next executable action:** implement a REQ-057 acceptance test that claims a real durable task lease, performs a side effect, simulates process loss before `finishToolEffect`, expires the lease, reopens the database, and verifies effect quarantine, blocked task, exact Inbox review and no automatic or same-key replay. Fix any acceptance failures before advancing.

## 2026-12-11 REQ-057 uncertain-side-effect recovery

- **Implemented:** an acceptance fixture uses a real SQLite task lease and writes an external file, then injects interruption before the tool result can be committed. Recovery after lease expiry marks the effect uncertain and the task blocked. Queue lease claims reject unresolved effects; the Inbox exposes the exact project/task/tool/effect for review; ToolRegistry refuses the same idempotency key.
- **Failure found and fixed:** the task lease query bound its daemon lease timestamp to the wrong positional parameter. The query now binds the timestamp in the daemon lease predicate and explicitly rejects pending or uncertain effects for every task claim.
- **Verification:** focused recovery/tool/Inbox/task tests 20/20; full root 412/412; web 77/77; root/web typechecks and builds passed. This is fault-injected local filesystem evidence, not a live external service test.
- **Status:** REQ-057 remains partial for transactional outbox design, broader network side-effect semantics and representative third-party integrations.
- **Exact next executable action:** inspect REQ-058 and personal-agent permission/event/notification contracts; implement a local event-triggered task with persisted narrow permission and revocation; dedupe events, prevent queued/in-flight work after revoke, connect Home/Activity and verify UI/API behavior.


## 2026-12-11 REQ-058 project event triggers

- **Current phase:** Phase 12. REQ-058 is partial; Phase 12 and the 104 requirement / 19 phase release remain incomplete.
- **Implemented:** schema 44 adds project-scoped, future-only task-failed/task-blocked triggers, stable request idempotency, one linked follow-up per source event, notification state and quiet-hour scheduling. Schema 45 adds a persistent round-robin poll cursor after review found that a fixed first-page query could starve triggers beyond the daemon batch. The authenticated TypeBox routes run through an Elysia Web handler mounted behind the Hono gateway. TanStack Query and the accessible Personal Agents UI create, list and revoke triggers; Activity renders actual persisted trigger and notification events. Unattended work is separately granted and remains local-only.
- **Revocation:** queued trigger tasks are cancelled, pending notices suppressed, and background authorization removed transactionally. A separate-store API test revoked an active detached local task; the test adapter observed the in-flight request abort and the task settle as cancelled without replay.
- **Failure found and fixed:** a fixed trigger order with a bounded limit would repeatedly select the same first page. The schema-45 cursor now rotates fairly across enabled triggers and a 25-project test proves later pages fire.
- **Verification:** focused trigger/quiet-hours suite 11/11; full root suite 423/423; web suite 79/79; root/web typechecks and production builds passed; root and web production dependency audits reported no known vulnerabilities; script syntax and git diff checks passed. Production direct-CDP personal-agent flow passed against the built UI/API, creating a real blocked task event, checking the persisted linked follow-up and Activity notification, revoking the UI trigger, and checking mobile layout. The CDP run intentionally did not start model inference.
- **Evidence boundary:** active cancellation tests used a deterministic local test provider to exercise abort/revocation, not production inference. No Ollama, FreeLLMAPI, OmniRoute or OpenAI inference probe was part of this work unit.
- **Remaining REQ-058 scope:** only project task failure/block events are monitored. Recurring schedules, additional authorized event sources, operating-system/external notifications and the broad proactive acceptance gate remain open. Phase 12 daemon recovery and the full failure/revocation matrix also remain.
- **Changed implementation:** personal-agent-event-trigger-api, api, storage, schema-version, task-contracts, quiet-hours, personal-agent-background-daemon, trigger and migration tests, web API/query/UI/activity tests, and the direct-CDP smoke flow.
- **Exact next executable action:** after recording the code checkpoint, inspect voice/audio/speech files under src, native and web, then inspect ECHA.md §§59–62 and DELIVERABLE.md §§119–122 against existing audio/provider capabilities. Implement the first real microphone-state/push-to-talk voice slice with explicit permission, cancellation/device-denial behavior, local-only routing and no silent recording; keep actual transcription/speech claims blocked until a live supported engine is verified.

## 2026-12-11 recovery verification and voice continuation

- **User UI direction:** rechecked the supplied Dots-inspired design against the application source and existing desktop/mobile browser evidence. Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox are real navigation views backed by project APIs and persisted activity; Home creates tasks and displays live task/review/event counts. This remains a partial REQ-066/072/074/075 slice, not the complete application contract.
- **REQ-058 verification repeated:** root 423/423 and web 79/79 passed; both typechecks and production builds passed; production dependency audits reported no known vulnerabilities; direct-CDP personal-agent flow passed against built assets. CDP used persisted task events and intentionally ran no model inference. Vite continues to report the 796.96 KB uncompressed C++ grammar chunk (55.59 KB gzip).
- **Backup checkpoint:** `.data/echa-backup-195e987.zip` is a validated 233-entry snapshot with the current REQ-058 implementation, all four master specifications and the supplied ChatGPT/Codex/Dots technical breakdown. It excludes `.data`, environment files, databases, keys and generated builds; seven unique Phase 11 screenshots are preserved inside the archive. SHA256: `400AC2203344403091AAEBFE2053C298584D2F29CAB4ABD2CFF499B326115739`.
- **Backup cleanup correction:** two dated parent ZIPs, malformed/temporary ZIPs and the duplicate Phase 11 screenshot directory were removed after installing the validated snapshot. The old `ECHA-recovery-backup-20261203` directory remains because it contains only an incomplete `.git/objects` tree and automatic safety review rejected its recursive removal. Do not report cleanup as complete; one valid ZIP archive is retained, with that obsolete directory as a remaining cleanup limitation.
- **Next work:** Phase 13, REQ-059–062. The local Ollama endpoint was unavailable at `127.0.0.1:11434` during this check; the CLI lists text and embedding models, and no native speech runtime was present. A permission-gated browser-local Whisper path is being implemented; no live microphone or speech acceptance is claimed yet.
- **Exact next executable action:** integrate the local Whisper worker and bounded microphone capture into the chat composer; prove sample audio transcribes through local inference; verify no audio reaches the ECHA API; and test permission denial, stop/cancel, navigation and device disconnect before updating REQ-059–062 statuses.

- **Verified Git checkpoint:** `975b347` (`feat: add project event triggers for personal agents`). Current unfinished work is isolated to the Dots-style CDP evidence images and the REQ-059–062 local voice worker/microphone implementation; none of those files were included in that checkpoint.

## 2026-12-11 Phase 13 local voice transcription slice

- **Requirements:** REQ-059, REQ-060, REQ-061 and REQ-062 advanced to partial. A browser dedicated worker runs pinned q8 `onnx-community/whisper-tiny.en` through WASM. Push-to-talk requests explicit mic permission, limits capture to 30 seconds/15 MB, decodes and resamples audio locally, and inserts the transcript into the unsent draft for review. Stop, cancel, route changes, permission denial, oversized recordings, device-ended events and buffer zeroing are covered by deterministic tests.
- **Local-only model delivery:** Chrome could not fetch the model from Hugging Face in this environment. ECHA now serves a strict allow-list of the pinned public model files from the authenticated loopback API. The worker attaches the ECHA bearer token only to same-origin model paths and sets remote model loading off. Build copies the matching ONNX WASM binary into the worker asset graph; the static server returns the correct `application/wasm` type and CSP permits WASM compilation without general `unsafe-eval`.
- **Real behavior evidence:** Production direct-CDP `--local-voice-only` used Chrome's fake microphone with the public JFK fixture. The actual browser worker recognized the phrase and placed it in the unsent draft; the test confirmed no ECHA write/audio mutation, no external browser request, explicit privacy notice, and cancellation/discard of a second capture. This is fake-device browser evidence, not physical microphone hardware acceptance.
- **Verification:** root `pnpm test` 425/425; web typecheck and tests 94/94; root typecheck/build and web production build passed; both production dependency audits reported no known vulnerabilities; offline cached CPU Whisper inference recognized the expected phrase (1.4 s model load, 3.8 s inference on this machine); final built-app voice direct-CDP passed. Existing C++ grammar chunk warning remains (796.96 KB uncompressed / 55.59 KB gzip).
- **Limitations:** no TTS/speech-to-speech, streaming/partial STT, VAD, wake word, noise/echo cancellation, measured first-audio latency, barge-in, engineering-task concurrency or physical mic/device disconnect acceptance. REQ-059–062 and Phase 13 remain partial; no complete voice claim is made.
- **Next executable action:** add an opt-in, cancellable local speech-output slice for completed assistant responses, keep autoplay off, expose accessible playback/stop state, and verify how the target browser's available local voices behave before accepting any real speech output.

## 2026-12-11 verified local speech-recognition checkpoint

- **Current phase:** Phase 13. REQ-059–062 are partial; the 104-requirement and 19-phase product remains incomplete.
- **Source checkpoint:** `0c3e7fb` (`feat: add local browser speech recognition`). The implementation is committed; user-modified and new `web/evidence/*.png` files remain unstaged and untouched.
- **Verification repeated on this checkpoint:** root `pnpm test` passed 425/425, including the authenticated model route. Web `pnpm --dir web test` passed 94/94. Root/web typechecks, root/web production builds and both production dependency audits passed. The production web build prepares its matching ONNX WASM module and retains the existing 796.96 KB uncompressed C++ grammar chunk warning.
- **Actual local inference:** `node web/scripts/verify-local-stt.mjs` passed offline from cache with remote model loading disabled; expected JFK phrase matched, model load 2,221 ms and inference 1,206 ms on this machine.
- **Actual browser behavior:** production direct-CDP `--local-voice-only` passed against ECHA's real API. Chrome used a fake microphone backed by the public fixture; the local browser worker transcribed it into the unsent draft. Network inspection found no external browser request and no ECHA audio mutation/upload. An explicit cancellation discarded the second recording. This is not physical microphone or hardware-disconnect evidence.
- **Limitations:** local TTS, speech-to-speech, wake/VAD, noise/echo cancellation, partial/streaming STT, measured first-audio latency, hardware disconnect/barge-in and voice delegation concurrent with an engineering task remain open.
- **Exact next executable action:** add a pinned Apache-2.0 Kokoro TTS model with on-demand installation, a strict authenticated same-origin asset route, worker-based local synthesis and explicit user-controlled playback with autoplay off and cancellation. Verify offline inference and the built UI/API with direct CDP; update only the acceptance gates supported by evidence.
- **Recovery archive refreshed:** the single valid in-repository ZIP now contains the current source/docs and evidence screenshots plus all four master specifications and both supplied technical-goal texts. It excludes `.data`, DPAPI credential files, databases, environment files, dependencies and generated builds. Archive: `.data/echa-backup-195e987.zip`, 241 entries, SHA256 `2A65DDD71BF07FC8FC7A2067A4297DC7D3D069E861A1D3B05CF03841FC691251`. The incomplete parent `ECHA-recovery-backup-20261203` directory remains because automatic review rejected recursive removal; no alternate deletion path is being used.

## 2026-12-12 Dots-inspired UI polish and local TTS

- **User-steered UI reference:** read the full supplied ChatGPT/Codex/Dots technical breakdown and the Dots-inspired seven-screen design. The existing React/Vite application already has distinct Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox views, with persisted project APIs and an authenticated live SSE stream. OpenAI's private ChatGPT and Dots stacks remain unknown; the supplied Next.js assumption does not describe this repository, so the existing Vite runtime is retained.
- **UI implementation:** fixed mobile quick navigation from an implicit second row to five intentional columns. Buttons now have explicit button type, 48 px minimum height, narrow-width label sizing and safe-area padding. Connected Apps remains a project-scoped plugin catalog; external OAuth connections are not implemented and are still partial scope.
- **UI acceptance:** production direct-CDP `--personal-workspace-only` passed against the built UI and real API. It verified the seven screens, persisted event/task/review data, and mobile navigation names, one-row placement, no overlap and >=48 px target height at both 390 px and 320 px. A local UI fixture created the state; no model inference occurred in that flow.
- **TTS acceptance:** the pinned Kokoro q8 model files (92,361,116 bytes) passed the integrity check. Production direct-CDP `--local-tts-only` produced a real local browser-worker waveform from seeded assistant text, served from authenticated same-origin revisioned assets. Chrome decoded a valid 24 kHz mono WAV Blob. Playback was paused with autoplay disabled; Stop cancelled after synthesis began, explicit discard worked, and network observation found no external request, ECHA mutation/upload, or assistant text in a request URL/body. This did not use LLM inference or verify audible speaker playback.
- **Verification:** root `pnpm test` 427/427; web `pnpm --dir web test` 100/100; root/web typechecks and production builds passed; `pnpm audit --prod` and `pnpm --dir web audit --prod` found no known vulnerabilities. The root test script now caps concurrency at four after the previous unbounded invocation stalled; the package command with that limit passed. The web build still warns about its 796.96 KB uncompressed C++ grammar chunk (55.59 KB gzip).
- **Current phase/queue:** continue Phase 12 REQ-055 daemon child-crash recovery. A focused lifecycle test simulates child exit after task claim, verifies pending-effect quarantine and no replay, checks the monitor does not restart after a persisted error, and permits only explicit retry. The test is passing focused coverage; rerun the full suite before checkpointing.
- **Current limitations:** full ECHA remains incomplete. Voice is still partial (no wake/VAD, streaming, duplex, task delegation, barge-in, physical mic/speaker acceptance); connected apps lack real external OAuth connectors; complete screen-reader/performance acceptance remains open. OpenAI inference has no configured key, the Codex production sandbox gate reports `notConfigured`, no remote worker host is authorized, and the old parent `.git/objects` backup folder remains blocked from removal.

## 2026-12-12 verified daemon crash recovery

- **Phase:** Phase 12, REQ-055. Status remains partial; this does not complete Phase 12 or ECHA's 104 sections / 19 phases.
- **Implemented:** an actual detached Node child acquires the daemon lease, claims an explicitly allowed background task and journals an unresolved external effect. Abrupt process termination causes the API manager to block that exact task, quarantine the effect as uncertain and reject both automatic task replay and same-key effect replay. Expired daemon lease recovery, restart suppression after persisted failure, explicit retry, missing task lease recovery, and transient SQLite failure containment in process/monitor callbacks are covered.
- **Verification:** root tests **433/433 passed**; web tests **100/100 passed**; root and web typechecks and production builds passed; focused manager tests **6/6 passed**. The Vite build retains a large C++ grammar chunk warning (796.96 KB uncompressed, 55.59 KB gzip). No provider was probed for this work unit.
- **Verified Git checkpoint:** `080fa5a` (`feat: add local speech output and daemon crash recovery`). Source, focused tests and implementation records are committed. Modified and untracked browser evidence PNGs remain outside the commit.
- **Next requirement:** REQ-056 recurring local-time schedules is the next unblocked slice. Implement bounded daily/weekly rules and unique occurrences with lease-guarded atomic task promotion and schedule advancement; test restart, duplicate polling, DST, misfire, disable/revocation and UI behavior.
- **Execution state:** user paused the development goal. Preserve this verified checkpoint and wait to resume before starting REQ-056.
- **Recovery archive:** refreshed the sole `.data/echa-backup-195e987.zip` after checkpoint 080fa5a; it contains 255 entries, including all master specifications and both pasted source texts, and has SHA256 `F8CAE5E7BA7122F807B3EEFEBF475AC9C7EF492E9A559A6087DDFED2AACC3709`. Runtime secrets, `.data`, databases, dependencies and generated builds are excluded. The incomplete parent `.git/objects` directory remains blocked from removal.

## 2026-12-12 Phase 12 recurring schedule implementation

- **Current work unit:** Phase 12, REQ-056. Continued from the verified daemon-recovery checkpoint and preserved all existing working-tree and evidence files.
- **Implemented:** bounded daily and weekly local-time recurrence across schedule storage, authenticated API contracts, daemon promotion, Activity events and Personal Agents UI. Each occurrence has a unique local key; task creation, occurrence history, events and next-date advancement share a lease-owned transaction. Missed dates coalesce to at most one task. DST gaps are explicit skipped occurrences, including a gap on the initial matching date; overlap selection is required. The UI exposes frequency, weekdays, local timezone, recovery policy and occurrence history.
- **Review correction:** an independent storage review found that the initial selected recurrence date could be a spring-forward gap. Creation now records that date as skipped and advances to the next valid date; a regression test covers the API/database state and event. Review found no remaining blocker in occurrence indexes, SQL bindings, transactionality or idempotent retry. A concurrent Store startup migration race is a residual unverified risk.
- **Verification:** focused recurrence tests 30/30; root suite `pnpm test` 451/451; web suite 102/102; root/web typechecks and production builds passed; production direct-CDP `--personal-workspace-only` passed against the built UI/API; `git diff --check` passed. Browser smoke used a local UI fixture and made no provider inference. Existing C++ grammar bundle-size warning remains.
- **Pasted UI reference:** retained the existing React/Vite architecture and applied the supplied quiet, activity-centered Dots-inspired layout to real ECHA APIs/events. The current stack already uses TanStack Query, Tailwind, Radix/CVA shadcn-style primitives, Hono, ElysiaJS and TypeBox. Private ChatGPT/Codex/Dot implementation claims are not made.
- **Next executable action:** implement the next actionable slice in Phase 12 REQ-057: inspect the durable side-effect journal and add a transactional outbox with bounded idempotent dispatch and crash/uncertain-delivery recovery; test atomic enqueue, duplicate, cancellation, restart and crash after dispatch before acknowledgement. Keep the release and REQ-057 partial until all acceptance gates pass.
- **Verified source checkpoint:** `30a23ea` (`feat: add recurring personal-agent schedules`). Production and generated evidence PNGs remain unstaged and preserved.

## 2026-12-12 REQ-057 transactional outbox and recovery checkpoint

- **Current phase:** Phase 12. REQ-057 advanced with a schema-48 transactional outbox; REQ-057 and Phase 12 remain partial and the product remains short of all 104 gates.
- **Implemented:** side-effect intent and effect journal commit atomically; dispatch is claimed once with durable attempt count; successful same-key results are reused even if another process commits between precheck and claim; failed/uncertain work is never replayed automatically. Task/Inbox API and Activity UI show sanitized delivery status. Legacy effects are retained without synthetic outbox entries.
- **Verification:** root `pnpm test` 455/455; web `pnpm --dir web test` 102/102; root/web typechecks and production builds passed; production dependency audits passed; focused tool/recovery tests 13/13; production CDP personal workspace smoke passed with screenshots isolated outside the repository. The actual detached-child crash test writes one local file before termination and proves quarantine/no replay. Provider probes were refreshed; details are in `INFRASTRUCTURE.md` and `TEST_RESULTS.md`.
- **Review and evidence limits:** independent read-only review found no remaining outbox correctness or privacy issue. The interleaving race regression simulates a competing Store claim, not a second ToolRegistry process. No live third-party tool-side effect was dispatched. The CDP smoke used a local UI fixture and no model inference.
- **Git checkpoint:** `97d724e` (`feat: add transactional tool effect outbox`). Only source and tests were committed; all 14 modified/untracked PNG evidence files remain unstaged.
- **Exact next executable action:** continue Phase 13 REQ-059–062 by inspecting local voice capture/composer integration and validating that real local Whisper inference remains responsive while an actual local engineering task runs. Cover permission denial, stop/navigation/disconnect cleanup and zero audio transfer, keeping fake-microphone limits explicit. Then address VAD, partial streaming, interruption/barge-in and device acceptance. Do not mark voice gates complete on fixture-only evidence.

## 2026-12-12 Phase 13 voice during active Engineering task

- **Current phase:** Phase 13, requirements 059–062 remain partial; the overall release is not complete.
- **Changed files:** `web/src/App.tsx` keeps push-to-talk enabled while an Engineering request is busy; `web/scripts/smoke-cdp.mjs` adds `--voice-during-task-only`, which routes through the actual local Ollama service and holds its real response during local Whisper capture/transcription; traceability, blocker, queue, state and test records updated.
- **Verified behavior:** the production UI/API CDP run completed actual ECHA-routed Ollama `qwen2.5:1.5b` inference (HTTP 200, 672 ms) and actual pinned browser Whisper transcription from a fake-microphone fixture. The task remained running and cancellable; the transcript appeared in the unsent draft; text sending stayed disabled; no browser external request or audio mutation/upload occurred. The test cancelled the task and released the response gate.
- **Verification:** web typecheck passed; web tests 102/102; web production build passed; `node --check web/scripts/smoke-cdp.mjs`; `git diff --check`; production direct-CDP `--production --voice-during-task-only` passed. Build warning remains for large lazy code/speech assets. Root tests were not rerun because no root source changed; latest root suite remains 455/455 from checkpoint 97d724e.
- **Evidence limit:** test microphone input is a public fixture and the harness intentionally holds the actual model response; this proves UI task/voice concurrency and real local inference, not physical device behavior, model quality or representative latency. 672 ms is one warm run, not a benchmark.
- **Exact next executable action:** implement bounded voice-activity detection and partial transcription in the existing browser capture/recognizer pipeline, preserving explicit push-to-talk and the local-only boundary. Add cancellation, permission failure, hardware disconnect and navigation cleanup cases, then verify through the production UI/API. Keep wake word, speaker, barge-in and voice task delegation marked partial until separately tested.
- **Verified Git checkpoint:** `0afd671` (`fix: keep local voice available during engineering`). The 14 existing modified/untracked evidence PNGs remain outside the commit.

## 2026-12-12 Phase 13 REQ-060 bounded local VAD and transcript preview

- **Current phase and requirements:** Phase 13, REQ-059–062 remain partial. This is a verified voice-processing slice, not completion of the phase or ECHA acceptance.
- **Implemented:** `web/src/voice/audio.ts` validates bounded mono PCM and detects local frame-based voice activity using bounded RMS thresholds, minimum speech duration, hangover and padding. It trims leading/trailing silence, keeps a bounded fallback for quiet signals, merges ordinary pauses up to six seconds to preserve Whisper context, and limits recordings to 30 seconds/maximum 32 default segments. `PushToTalk` transcribes segments sequentially in the local worker, shows a segment preview before the final unsent draft update, and zeroes each copied segment buffer. The preview is post-capture; recognition does not stream while the user is speaking.
- **Browser harness correction:** direct-CDP discovers installed Chrome or Edge, uses a persistent local speech cache profile, records visibility/state diagnostics only through the capture interval, and observes status changes across React DOM replacement. It ignores only the optional `/favicon.ico` 404 while still failing on speech resource errors.
- **Verified behavior:** production direct-CDP `--production --voice-during-task-only` passed. It sent an actual ECHA Engineering request to local Ollama `qwen2.5:1.5b` (HTTP 200, 674 ms), held that real response as test instrumentation, captured the public fake-microphone fixture and ran actual pinned Whisper inference in the browser worker. A transcript preview appeared before draft commit while the task remained busy and cancellable. No external browser request/mutation or ECHA audio upload occurred; task cancellation and response release completed.
- **Verification:** focused local speech tests 7/7; web suite 104/104; root suite 455/455 (including native workspace and Windows UIA release builds); root/web typechecks and builds passed; `node --check web/scripts/smoke-cdp.mjs`; `git diff --check`; staged credential and sensitive-filename scans returned zero candidates. Production web build retains the existing >500 KB chunk warning, including the 796.96 KB C++ grammar chunk.
- **Evidence limits:** the microphone is a public fake fixture; no physical microphone, device-disconnect event, speaker audibility or representative model-quality/latency distribution was tested. The 674 ms result is one warm inference. Post-capture segment previews do not satisfy continuous streaming/barge-in. REQ-059–062 remain partial.
- **Verified source checkpoint:** `e52424e` (`feat: add bounded local voice activity previews`). All 14 pre-existing modified/untracked evidence screenshots remain outside the source commit.
- **Exact next executable action:** continue Phase 13 REQ-060 by designing and implementing a bounded same-origin AudioWorklet PCM path that emits local speech segments while capture is still active. Preserve explicit push-to-talk, local-only inference, existing capture limits, cancellation and device/navigation cleanup. Add deterministic worklet/VAD/queue tests, then verify a real browser preview during capture and no audio transfer. Do not mark streaming, wake word, physical-device, duplex or barge-in gates complete on fake-microphone evidence.

- **Recovery archive:** the existing .data/echa-backup-195e987.zip was refreshed in place and reopened successfully; it contains the current master specifications and pasted sources, excludes runtime secrets/builds/databases, and remains the only ZIP in ECHA .data.

## 2026-12-12 Phase 13 REQ-060 live preview during capture

- **Current phase and requirements:** Phase 13 REQ-059–062 remain partial. This work verifies live local speech previews while explicit push-to-talk capture is still active; it does not complete voice behavior or multimodal acceptance.
- **Implemented:** same-origin AudioWorklet capture emits bounded 20 ms RMS VAD segments while capture is active (maximum 30 seconds, 32 segments, 15 MB aggregate). Local Whisper inference is serialized with at most one pending segment; stale and consumed PCM buffers are zeroed. The accessible preview appears while push-to-talk remains active. Stop cancels preview inference, flushes and zeros the worklet, stops tracks, then performs complete local recording transcription before placing a reviewed draft.
- **Changed source at checkpoint:** `web/public/local-speech-vad.worklet.js`, `web/src/ui/local-microphone-capture.ts`, `web/src/ui/push-to-talk.tsx`, `web/scripts/smoke-cdp.mjs` and focused web tests. Verified source checkpoint: `089175a` (`feat: stream local voice previews during capture`). Existing user evidence screenshots remain unstaged.
- **Verification:** root suite 455/455 and web suite 117/117; focused microphone lifecycle 18/18, worklet VM 5/5 and foundation 19/19; root/web typechecks and production builds passed. Production direct-CDP `--local-voice-only` and `--voice-during-task-only` passed. The latter verified an actual ECHA-routed Ollama `qwen2.5:1.5b` response (HTTP 200, 5,632 ms for this one warm run) and actual local browser Whisper live preview from a public fake-microphone fixture while the real Engineering task remained running/cancellable, then final transcript after Stop. No audio upload/mutation or external browser request was observed. The web build retains the existing large grammar/speech asset warning.
- **Limitations:** no physical microphone/speaker, permission denial/disconnect, wake word, full duplex, barge-in or spoken task delegation acceptance. The fake microphone is test evidence only; one inference duration is not a benchmark.
- **Exact next executable action:** continue Phase 13 REQ-063 by making the existing image OCR attachment path honest and verifiable end to end: add an OCR-only disclosure before send and in saved previews, add an actual PNG/Tesseract attachment-to-stored-message-to-provider-context test, and cover unsupported/malformed/OCR-unavailable behavior without sending image pixels to a text-only model.

## 2026-12-12 Phase 13 REQ-063 image OCR attachment boundary

- **Current phase and requirements:** Phase 13 REQ-063 advanced as a limited text-extraction input path; REQ-063 and REQ-065 remain partial. ECHA still has no verified image-understanding route.
- **Implemented:** the authenticated conversation attachment path already accepts bounded PNG/JPEG, validates signatures/dimensions, runs Tesseract locally, stores original bytes and extracted chunks with the conversation, and only resolves server-owned OCR text into the provider context. The app now states before send and in saved attachment previews that images are OCR-only, that only extracted text follows the current privacy mode, and that visual understanding/comparison is unavailable. The model system context separately instructs that pixels were not provided and forbids visual claims.
- **Changed source:** `src/api.ts`, `test/attachments.test.ts`, `web/src/App.tsx`, `web/src/styles.css`, and `web/scripts/smoke-cdp.mjs`. Existing `web/evidence/*` screenshots remain unstaged.
- **Verification:** actual local Tesseract processed a generated PNG through authenticated attachment upload, saved user-message binding and `local-only` provider context. Tests assert extracted text/source reference, untrusted-data boundary, no image bytes in provider payload, malformed image rejection, unsupported SVG rejection, and graceful missing-Tesseract `422` without persisting the attachment. Focused attachment/document suite 14/14; full root suite 457/457; web suite 117/117; root/web typechecks and production builds passed. Production direct-CDP `--image-attachment-only` passed with actual local Tesseract and a deterministic test chat adapter, verifying the pre-send warning, persisted OCR preview and keyboard focus behavior. Provider response evidence is not production model inference.
- **Limitations:** only text recognized by OCR enters chat; visual objects, layout, color, comparison and screenshot reasoning are unsupported. Current Ollama tags inventory has `qwen2.5:1.5b`, `qwen2.5:3b` and `nomic-embed-text:latest`; no vision model is installed. Camera/screen/video/dataset inputs, image generation/editing and broader output modalities remain open.
- **Verified source checkpoint:** `fa0873a` (`feat: disclose image OCR boundaries in chat`).
- **Exact next executable action:** verify configured Ollama compatibility and install/use a supported small vision model if available; implement a bounded, capability-gated image request using an actual local vision adapter under explicit local-only privacy; prove actual image-understanding inference and no-vision fallback; preserve OCR as a separately labeled fallback.

## 2026-12-12 REQ-063 local vision and Dots Activity Center

- **Current phase:** Phase 13. REQ-063/065, REQ-066/074 and all surrounding phases remain partial; this work does not satisfy the 104 requirement gates or DELIVERABLE release contract.
- **Local vision implementation:** installed `qwen3-vl:2b` is offered only after a live loopback Ollama `/api/show` check reports `vision`. Authenticated image inference uses the exact saved latest user message, bounded PNG/JPEG bytes and explicit `local-only` privacy. A vision-model failure stays a visible failure with no cloud/text retry; when vision is unavailable, the UI and system context remain OCR-only and prohibit visual claims. A stream bug discovered in review was fixed so final content in Ollama's `done:true` frame is preserved before ECHA closes SSE, with a regression test.
- **Activity implementation:** project-scoped `GET /v1/projects/:projectId/agent-activity` returns a bounded safe projection of real specialist assignments, child-task state, persisted plan progress/current step and latest allow-listed event. TanStack Query refreshes on project task/agent SSE events; the accessible Activity card links to the exact child task and handles loading, empty and error states.
- **Actual inference/UI evidence:** `qwen3-vl:2b` through the authenticated ECHA streaming API identified a generated image's red circle and blue background (15.5 seconds for this single run). Production direct-CDP `--image-vision-only` also rendered the correct red circle, blue background and yellow triangle, verified live model selection and the pixel-local disclosure, and observed no external browser request. The specialist Activity CDP flow displays a queued API-created specialist task/progress and navigates to its exact child task; it deliberately does not claim worker execution or model inference.
- **Verification:** `pnpm test` **464/464**; web `pnpm --dir web test` **119/119**; root and web typechecks/builds passed; post-fix vision/Activity focused tests **7/7** in aggregate (5 vision API/adapter and 2 Activity API/storage); `node scripts/verify-ollama-vision.mjs`; production direct-CDP `--image-vision-only` and `--personal-workspace-only`; `node --check web/scripts/smoke-cdp.mjs`; `git diff --check`. Native workspace and Windows UIA release workers built with root tests. Existing large web chunk warning remains.
- **Limits:** generated color/shape recognition is not broad image-quality evidence. Image comparison, generation/editing, camera/screen/video/dataset input, metadata/reference controls and image deletion acceptance remain. Activity lacks agent resource telemetry, broad run controls and complete notifications. OpenAI live inference lacks credentials; FreeLLMAPI has no server listener; Codex execution remains fail-closed while Windows sandbox readiness is `notConfigured`; no remote worker host is configured.
- **Exact next executable action:** start Phase 13 REQ-064 with the artifact pipeline: inspect existing attachment/storage/preview APIs, design a persisted project-scoped artifact record and safe downloadable output, then implement one real text/code artifact generation and parser-verified UI preview. Add ownership, size/MIME/path validation, cancellation and delete tests; do not imply document/slide/sheet/PDF or image generation until each generator is implemented and opened by its parser.
- **Verified source checkpoint:** `face528` (`feat: verify local image understanding and activity`). Implementation records are being committed separately; modified and generated evidence screenshots remain unstaged.

## 2026-12-12 Phase 13 REQ-064 project Markdown artifact slice

- **Current phase:** Phase 13. REQ-064 and REQ-070 are partial; all 104 requirement gates and the full DELIVERABLE release contract remain incomplete.
- **Implemented:** schema 49 adds durable project artifacts sourced only from a saved assistant message. The authenticated Hono API supports create/list/read/download/delete with idempotency, project checks, bounded UTF-8 Markdown, SHA-256 integrity and fixed safe filenames. The React conversation UI adds keyboard-accessible save, safe Markdown preview, authenticated download and confirmed scoped removal. Real artifact events appear in Activity without copying answer text. Legacy migration fixtures now correctly drop the new schema-49 table when simulating older versions.
- **Actual UI evidence:** production direct-CDP `--artifact-only` passed with local-only Ollama `qwen2.5:1.5b`: actual ECHA answer persistence, exact source binding, idempotent replay, keyboard save, safe preview, completed Chrome download with exact stored content, reload persistence, project deletion and live Activity event. Screenshot: `web/evidence/production-artifact-preview-cdp.png`.
- **Verification:** root `pnpm test` **467/467**; `pnpm --dir web test` **122/122**; root/web typechecks and production builds passed; `pnpm audit --prod` and `pnpm --dir web audit --prod` reported no known vulnerabilities; `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. Native filesystem and Windows UIA release builds completed. Vite retains the existing >500 KB chunk warning, including the C++ grammar, speech worker and ONNX WASM assets.
- **Model evidence limits:** the local model returned a nonempty answer but did not reliably honor an exact-marker prompt. The browser acceptance now checks the real persisted answer without assuming wording and verifies exact source/preview/download equality. This is one artifact workflow, not a model-quality or latency benchmark.
- **Verified source checkpoint:** `d17deeb` (`feat: save chat answers as project artifacts`). Modified/untracked evidence PNGs from earlier sessions remain unstaged; only the new artifact-preview evidence screenshot is included.
- **Backup:** after source checkpoint `d17deeb` and records checkpoint `de0dd3d`, the one in-repository recovery ZIP was refreshed in place and every entry was read back successfully. It contains 266 entries, including all four master specifications, both user-pasted source texts, current source, traceability and artifact evidence; runtime `.data`, databases, credentials, dependencies, build output and user workspaces are excluded. Exactly one ZIP remains under `.data`.
- **Exact next executable action:** implement the REQ-070 editable Markdown artifact workspace on the existing APIs: project artifact library, revisioned edit/save with stale-write protection, revision history and diff/restore controls, persistent preview and export. Add storage/API/web tests for concurrent edits, restart, cross-project isolation and version integrity; then verify the built UI with direct CDP. Keep other artifact formats partial until real generators and format parsers pass.

## 2026-12-12 Phase 14 REQ-070 editable artifact workspace

- **Status:** REQ-070 partial; Phase 14 and all 104 requirements/19 phases remain incomplete.
- **Implemented:** schema 50 immutable Markdown revisions with transactional migration/backfill, validated byte/hash reads, atomic expected-version/hash updates and stable request idempotency. The standalone React/TanStack project library includes bounded revision history, safe Markdown preview, readable bounded diffs, restore as a new revision, undo/redo, export, explicit update checks, dirty-draft conflict comparison, and accessible confirmed deletion. App project remounts and identity guards prevent old asynchronous actions from updating a different artifact/project.
- **Verified:** root 469/469, web 125/125; root/web typechecks and production builds; direct production CDP with actual local-only Ollama `qwen2.5:1.5b` inference passed save, refresh/conflict, history, restore, export, reload, delete and Activity. See `TEST_RESULTS.md`. Screenshots: `web/evidence/project-artifact-editor-cdp.png`, `web/evidence/project-artifact-preview-cdp.png`.
- **Remaining:** all non-Markdown generators/parsers/renderers and visual-quality checks; complete multimodal output and overall release acceptance.
- **Verified source checkpoint:** `fa0f16e` (`feat: add versioned Markdown artifact workspace`).
- **Exact next executable action:** implement the first Phase 15 REQ-069 generative UI vertical slice: a versioned JSON component schema with allowlisted text/card/table/calculator/form components, strict tree/size/state/action validation and a React renderer integrated into assistant responses. Keep generated HTML/scripts inert; route actions only through named typed handlers. Add malformed/unknown/script-injection and keyboard tests, then verify an interactive calculator and form in the built UI through direct CDP.

## 2026-12-12 Phase 15 / REQ-069 dynamic response UI

- Implemented the strict TypeBox schemaVersion 1 echa-ui+json format and bounded native React renderer, lazy-loaded from saved assistant Markdown. All 12 declared component families render native accessible elements; model-provided HTML/scripts/URLs are not executed, unknown or malformed blocks remain code text, and streaming stays non-interactive. Fixed action IDs are locally handled; forms and buttons place data into the composer for user review and never auto-send. Calculator input rejects blanks, non-finite/out-of-range values and divide-by-zero. Host rejection is surfaced rather than announced as success.
- Files: src/api.ts; web/package.json; web/pnpm-lock.yaml; web/scripts/smoke-cdp.mjs; web/src/App.tsx; web/src/styles.css; web/src/ui/markdown.tsx; web/src/ui/generative-ui.tsx; web/src/ui/generative-ui.css; web/test/generative-ui.test.ts; three new web/evidence/generative-ui-*.png images.
- Verification: pnpm test 469/469; pnpm --dir web test 131/131; root/web typechecks and production builds passed; both production audits; node --check web/scripts/smoke-cdp.mjs; git diff --check; production direct CDP --generative-ui-only (seeded fixtures only) and --generative-ui-live-only (actual local-only Ollama qwen2.5:3b). Root tests also built Windows filesystem and UI Automation release binaries. The web bundle warning remains; generative UI is a lazy 55.95 KB chunk (16.10 KB gzip).
- Browser evidence distinction: fixture CDP covers malicious payloads, fallback, forms, keyboard access and 390 px layout without inference. The separate model-backed run confirmed one actual versioned component response and interactive result 17, with local-only routing. It is not a broad model-quality evaluation.
- Open acceptance: isolated sandboxed generated HTML apps, wider representative model outputs, screen-reader audit and full REQ-069 acceptance. The next requirement work unit is REQ-070 PDF export from an exact immutable Markdown revision.
- Verified source checkpoint: 80fd03f (feat: add safe dynamic response UI). Seven modified production screenshots and seven earlier untracked evidence screenshots remain unstaged.

## 2026-12-12 Phase 15 / REQ-070 immutable-revision PDF export

- Implemented a bounded Markdown-to-PDF renderer using PDFKit and locally embedded Noto Sans Latin, Latin Extended and Devanagari fonts. Markdown is parsed into a strict allowlist of text/structural tokens; raw HTML is omitted, link destinations are discarded, and remote images are never fetched. Source, token/depth, page, output-size and cancellation bounds are enforced. The renderer does not claim PDF/UA tagging.
- Added authenticated project/artifact/version-scoped PDF export from the exact immutable saved revision, bounded output headers, binary OpenAPI response documentation, strict client checks for safe filename/MIME/size/content length/PDF signature, and a revision-aware UI action with cancellation/status/error handling.
- Production direct-CDP exercised actual local-only Ollama `qwen2.5:1.5b` inference, selected historical revision 2 while revision 4 was current, downloaded and parsed the PDF, verified its unique revision text and absence of newer content, and rasterized a nonblank page. Screenshot: `web/evidence/project-artifact-pdf-cdp.png`.
- Verification passed: focused PDF renderer/API tests 7/7; root tests 476/476; web tests 135/135; root and web strict typechecks and production builds; root and web production audits (no known vulnerabilities); `node --check web/scripts/smoke-cdp.mjs`; `git diff --check`. Root tests also rebuilt the native filesystem and Windows UIA release binaries. Vite retains existing large-asset warnings for speech workers, ONNX WASM, main JS and C++ grammar.
- CDP debugging found and corrected harness races: the smoke now waits for stale-draft controls to become enabled, releases PDF.js through its loading task, and waits for a new completion after existing downloads. The final full run passed; earlier attempts are retained here as diagnosed failures, not counted as passes.
- A read-only security review found the renderer's token/depth overflow was not mapped to the safe 413 API response. Added the missing mapping and a byte-bounded over-complex artifact regression; focused test and final root verification pass.
- REQ-070 remains Partial: DOCX/XLSX/PPTX generation, diagrams/charts, complete structure/visual acceptance, tagged-PDF accessibility and the full release gate remain. REQ-069 sandboxed generated HTML apps and broad model/accessibility evaluation remain. External provider and worker blockers are unchanged.
- Verified source checkpoint: `29a54a8` (`feat: export immutable Markdown artifacts as PDF`).
- Exact next executable action: continue Phase 15 / REQ-069 by inspecting the existing `echa-ui+json` renderer and app security policy, then add isolated generated HTML app hosting with no privileged same-origin bridge, bounded messaging, cancellation and malicious-content tests; verify the sandbox through production direct CDP. Keep release readiness false.

## 2026-12-12 Phase 15 / REQ-069 isolated HTML mini-app slice

- **Status:** REQ-069 remains Partial. A standalone HTML mini-app now launches only after an explicit user action. The 104 requirement gates and 19 phases remain incomplete; release readiness remains false.
- **Implemented:** Added a strict `html-app` component with source and frame-size bounds, authenticated creation, a 256-bit one-use URL, two-minute expiry, bounded process-memory storage and startup/close cleanup. The document response uses a restrictive CSP and `sandbox="allow-scripts"`; the React host grants no same-origin, form, popup, download or top-navigation capability and passes no host API, credentials, conversation or project data. Cancel/close paths abort the creation request or remove the iframe. The warning now clearly says the mini-app can navigate away from ECHA and users must not enter secrets or personal data.
- **Verified:** `pnpm test` 478/478 (including native filesystem and Windows UIA release builds); `pnpm --dir web test` 138/138; root/web typechecks and production builds passed; API focused suite 45/45; production direct-CDP `node web/scripts/smoke-cdp.mjs --production --generative-ui-only` passed on the built UI/API; syntax and diff checks passed. Seeded CDP fixtures used no inference. The browser check attaches to Chromium's separate iframe target and verifies script execution, opaque `self.origin`, denied parent DOM/storage, no readable host cookie, CSP-blocked fetch, ignored app `postMessage`, unchanged draft, calculator/form behavior and mobile overflow. This is not full assistive-technology or model-output-quality acceptance.
- **Code review:** An independent read-only security review found no blocking issue. The mini-app may navigate its own frame away from ECHA; the UI disclosure explicitly states this limitation. CSP policy inheritance is documented in [CSP Level 3](https://www.w3.org/TR/CSP/#security-inherit-csp) and [MDN iframe sandbox](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe).
- **Verified source checkpoint:** `6cd6edd` (`feat: launch isolated generated HTML apps`). Older unrelated modified production screenshots and previously untracked screenshots remain unstaged. Current feature evidence is `web/evidence/generative-ui-cdp.png` and `web/evidence/generative-ui-mobile-cdp.png`.
- **Backup:** `.data/echa-backup-195e987.zip` and `.data/echa-backup-195e987.previous` both still exist; automatic approval review previously blocked removal of the rollback copy. Do not bypass the block. The ZIP predates this checkpoint and is not a current backup.
- **Exact next executable action:** continue Phase 15 / REQ-070 by implementing DOCX generation from an explicitly selected immutable project artifact revision. Inspect existing artifact contracts/UI, choose and pin a maintained OOXML generator, render a bounded safe Markdown subset without external fetches, enforce project/artifact/revision scope and cancellation, parse the produced DOCX structure, and verify export/reopen through production direct CDP. Keep REQ-070 Partial until DOCX, XLSX, PPTX, accessibility and visual/structure gates are verified.

## 2026-12-12 Phase 15 / REQ-070 exact-revision DOCX export

- **Status:** REQ-070 remains Partial. This verified unit adds one immutable-revision Word export; XLSX/PPTX, tagged-PDF accessibility, charts/diagrams and full document-quality acceptance remain open. All 104 requirement gates and 19 phases are not complete; release readiness stays false.
- **Implemented:** pinned docx 9.16.2; bounded Markdown token conversion with heading, paragraph, emphasis, code, list, quote and table support; raw HTML omitted; link destinations and image resources never fetched or embedded. The authenticated API reads the exact stored project/artifact/version, propagates cancellation through generation and emits safe DOCX headers. The artifact workspace exports the selected history version, shows progress and supports cancellation. OpenAPI documents the binary endpoint.
- **Verified:** root 482/482 and web 142/142; focused DOCX renderer/API 4/4 and browser-client 4/4; root/web typechecks, production builds, diff check, smoke syntax and root production dependency audit passed. Production direct-CDP with actual local-only loopback Ollama qwen2.5:1.5b selected historical revision 2 while revision 4 was current, downloaded the versioned DOCX, inspected OOXML and confirmed newer revision text was absent. ECHA's existing document parser reopened the DOCX in tests. Microsoft Word rendered a representative one-page document with headings, ordered/unordered lists, quote, table and code; its PDF text was extracted and the rendered page visually checked. Screenshots: web/evidence/project-artifact-docx-cdp.png and web/evidence/project-artifact-docx-word-visual-check.png.
- **Debug record:** the first production browser attempt reached historical PDF export but did not observe the browser download completion; an identical full rerun passed PDF and DOCX export and the remaining workflow. The smoke now captures UI/API diagnostics if the download wait fails. Do not count the first attempt as a pass.
- **Verified source checkpoint:** 6266c19 (feat: export artifact revisions as docx). Older modified/untracked production screenshots remain unstaged and were not included.
- **Backup:** the primary ZIP was refreshed and independently reopened after the code and records checkpoints: 293 entries, SHA-256 d47e76ea5bc25b25949b2e9ca793b496d06608017441cda79024a2deb707832c. Both the primary ZIP and older .previous rollback remain because automatic review blocked removal of the latter. Do not use an alternate deletion path.
- **Exact next executable action:** continue Phase 15 / REQ-070 by adding XLSX generation from an explicitly selected immutable Markdown artifact revision. Inspect existing artifact endpoints and tests, implement bounded table-to-workbook conversion with safe cell typing, exact project/version scope and cancellation, add parser/API/client/UI tests, and verify download/reopen in production direct CDP. Keep REQ-070 Partial and update records after the next verified unit.

## 2026-12-12 Phase 15 / REQ-070 exact-revision XLSX export

- **Status:** REQ-070 remains Partial. PDF, DOCX and XLSX now have exact immutable-revision generation; PPTX, tagged-PDF accessibility, charts/diagrams and broader visual/assistive-technology acceptance remain. The full 104 requirement gates and 19 phases remain open; `releaseReady` stays false.
- **Implementation:** Added a bounded Markdown-to-OOXML workbook renderer using existing `fflate`, with a Summary sheet and separate worksheet per Markdown table. It emits inline string cells only, removes raw HTML and external link/image destinations, and bounds source, token/depth, list/table/cell, output and cancellation work. Worksheets include frozen/filter headers and landscape fit-to-width printing. Authenticated Hono/Elysia routing exports only the requested project/artifact/revision; OpenAPI, streamed client validation and the selected-history UI action support cancellation and safe filenames.
- **Security decision:** ExcelJS 4.4.0 was briefly evaluated, but its production dependency tree produced three audit findings. It was removed; the final manifest/lock contain no ExcelJS reference, and `pnpm audit --prod` passes with the existing dependency set.
- **Verification:** focused root renderer/API tests 5/5; final root suite 487/487 (including native filesystem and Windows UIA release builds); web suite 146/146; root/web typechecks and production builds; production audit; syntax and diff checks. Production direct-CDP `--artifact-only` passed with actual local-only loopback Ollama `qwen2.5:1.5b`; revision 2 was exported while revision 4 was current, then reopened through ECHA's XLSX parser with revision-specific content checks. The final direct-CDP rerun also completed PDF, DOCX, Markdown, reload, scoped removal and Activity checks.
- **Desktop application check:** Microsoft Excel 16 opened a generated workbook read-only, enumerated Summary/Table 1, and confirmed `=SUM(1,2)` stayed a text value with `HasFormula=False`. Excel exported a two-page PDF; ECHA's parser found the expected content and the first page plus table page were visually inspected after adding landscape fit-to-width print settings. Evidence: `web/evidence/project-artifact-xlsx-cdp.png`, `project-artifact-xlsx-excel-summary-check.png`, and `project-artifact-xlsx-excel-table-check.png`.
- **Debug notes:** the first production recheck stopped before XLSX at historical-version selection; the smoke gained UI/API diagnostics, and both later runs passed. A first Excel COM attempt through a PowerShell MTA stalled; a dedicated `cscript` STA check opened and rendered the workbook successfully. These failed attempts are not counted as passes.
- **Remaining gaps:** model, table and print-layout quality across representative documents; long workbook accessibility; PPTX generation; charts/diagrams; broad artifact visual and accessibility gates. Continue with PPTX only after verifying candidate-package advisories, then continue unresolved 104-row/19-phase requirements. Keep the current backup-retention block documented; do not bypass it.
- **Recovery archive:** refreshed and independently reopened `.data/echa-backup-195e987.zip` after the implementation and records checkpoints; 300 entries, SHA-256 `dc3605a42d214e555aeab545dae6c70040b389ce116948323c1a27bc673a5923`. The older `.previous` archive remains because its removal was blocked by automatic review; retain the block and do not claim there is only one archive.
- **Verified source checkpoint:** `3545e3e` (`feat: export immutable artifact revisions as xlsx`). Unrelated modified and untracked evidence screenshots remain excluded from the code checkpoint.
- **Exact next executable action:** Phase 15 / REQ-070 PPTX: inspect `pptxgenjs` and its resolved dependency audit, then implement or choose a safer bounded Markdown-to-slide OOXML path for the exact immutable revision; add parser/API/client/UI/cancellation tests and direct-CDP plus PowerPoint open/render verification. Update the traceability row and checkpoint only after evidence passes.

## 2026-12-13 Phase 15 / REQ-070 PPTX and Dots workspace updates

- **Current phase/status:** Phase 15. REQ-070 remains Partial after immutable-revision PDF, DOCX, XLSX and PPTX exports. REQ-066/072/074/075 remain Partial. All 104 gates and all 19 phases remain incomplete; `releaseReady=false`.
- **Implemented:** project overview now shows selected-project task, conversation, memory, knowledge-file and personal-agent counts and routes to existing data-backed workspaces. Tasks shows real scheduled personal-agent work with schedule owner, due time, recurrence, and background permission. PPTX now exports the exact selected immutable Markdown revision through an authenticated bounded API and client; text-only Markdown structure is rendered with `pptxgenjs`, active HTML/destinations/resources are omitted, and a worker thread makes cancellation terminate generation. Nested-list rendering preserves parent/child order.
- **Verified source checkpoint:** `7806467` (`feat: add project summaries and pptx export`).
- **Verification:** focused PPTX renderer/API tests 6/6; full root suite 493/493; web suite 156/156; root/web typechecks and production builds passed; both production dependency audits reported no known vulnerabilities; `git diff --check` and smoke syntax checks passed. Production direct-CDP personal-workspace and artifact flows passed. The artifact smoke used actual local-only Ollama `qwen2.5:1.5b` inference, selected an older immutable revision, downloaded PDF/DOCX/XLSX/PPTX, and reopened the outputs through ECHA's parser. Representative PowerPoint open/render evidence is available; this is not broad visual or accessibility certification.
- **Remaining gaps:** charts/diagrams, tagged-PDF accessibility, broader Office layout/accessibility checks, unified project instructions/files/conversations/agents, OAuth lifecycle, complete UI accessibility/performance gates and the other outstanding 104 requirements remain open.
- **Exact next executable action:** Phase 15 / REQ-072, implement bounded revisioned project instructions across schema, authenticated API, accessible UI and saved chat/stream context. Enforce project A/B isolation, stale-write conflicts, restart persistence, and an explicit untrusted user-authored guidance boundary. Continue the queue immediately afterward.

## 2026-12-13 queued-task controls and activity-first Home

- **Current phase/status:** Phase 15, REQ-066/072/074/075 partial. The 104 requirement gates and 19 phases remain incomplete; `releaseReady=false`.
- **Verified source checkpoint:** `e2c0842` (`feat: add safe queued task controls and activity-first home`).
- **Implemented:** schema 51 adds durable `paused` task state. Revision-checked queued pause/resume applies only to ordinary tasks; supervisor parents, assignments and reserved children are fenced. Paused tasks cannot be claimed by foreground or background execution, can be cancelled without a configured harness, and cannot start/retry supervisor runs. Activity text includes paused. Home now leads with actual project events, separates active work from pending review, reports all pending items while showing a bounded preview, keeps the quick-task composer compact, and uses >=44 px mobile actions.
- **Verified:** root 499/499 and web 161/161; root/web typechecks and production builds; root/web production audits reported no known vulnerabilities; `git diff --check` and CDP script syntax passed. Production direct-CDP on the rebuilt UI/API verified queued -> paused -> queued persistence, the Paused filter, activity descriptions, Home task creation and review routing, active/review counts, and mobile review target geometry. Test data was a local project fixture; no model inference or specialist execution was started.
- **Evidence:** `web/evidence/dots-task-paused-cdp.png`, `web/evidence/dots-home-activity-first-cdp.png`.
- **Recovery archive:** primary `.data/echa-backup-195e987.zip` refreshed and independently reopened after source `e2c0842` and records `f9e5bce`; 316 entries, SHA-256 `13b0650a432d91a7bdd43bcd87d86305e4077c0014881006cae0407a2e040766`. The older `.previous` remains because automatic review blocked its removal; do not claim there is only one archive.
- **Remaining:** REQ-066/072/074/075 are partial. Project instructions and unified files/conversations/agents, general Inbox questions and completion reports, OAuth, notifications, broad screen-reader/keyboard/performance tests, Shell integration and the wider 104/19 acceptance remain open.
- **Exact next executable action:** implement Phase 15 / REQ-072 revisioned project instructions end to end, then select the next unblocked requirement from `QUEUE.md`.

## 2026-12-13 Phase 15 / REQ-072 project instructions — source checkpoint 1776acd

- **Status:** REQ-072 remains Partial; verified source checkpoint `1776acd` is committed, with the implementation-record commit still pending. The 104 requirement gates and 19 phases remain open; `releaseReady=false`.
- **Implemented in the worktree:** schema 52 revisioned instruction storage with Unicode code-point bounds, authenticated project-scoped read/update and atomic revision comparison; accessible Projects editor and navigation safeguards; persistent chat/stream and native Harness context as JSON-framed, explicitly untrusted user-authored text; plan-step replay; deterministic workspace write approval test. Codex App Server task prompts still omit project instructions and are the next implementation gap after this slice.
- **Verified:** root suite `pnpm test` 511/511; web suite `pnpm --dir web test` 171/171; root/web typechecks and production builds passed. Both production dependency audits reported no known vulnerabilities; the web build retains its existing large-chunk warning. Focused UI tests cover in-flight save/navigation decisions, cache-generation isolation after disconnect, revision exhaustion messaging, and the editor save update race. Full-suite tests do not establish live-model instruction compliance.
- **Production acceptance passed:** after correcting the smoke to wait for the newly selected project ID and matching editor, `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` passed. It verified a browser PUT for the visible draft at revision 0, saved/reloaded instructions, a genuinely held in-flight PUT with navigation/disconnect disabled and beforeunload active, persistence after releasing the request, project A/B isolation, stale-write recovery, dirty-draft navigation confirmations, a single mounted editor, keyboard focus, and 320/390/768/1024/1440 px layouts. The held request did not change storage before release and advanced one revision after release. No model inference was started. The initial timeout was caused by a test selection race, not a demonstrated application renderer defect.
- **Evidence:** `web/evidence/dots-project-instructions-cdp.png` (desktop saved editor) and `web/evidence/dots-project-instructions-mobile-conflict-cdp.png` (mobile conflict state). Both were visually inspected after the smoke waited two animation frames; the DOM check confirms one editor.
- **Verified source checkpoint:** `1776acd` (`feat: add revisioned project instructions`). The staged credential-pattern scan found 0 matches across 37 files; `.data` and `.env` remain ignored. Unrelated smoke-generated evidence screenshots were left unstaged.
- **Preserve:** unrelated existing evidence image changes remain unstaged. `.data` remains excluded from Git. The existing two archive files remain because the previous automatic review blocked removal of the rollback copy; do not use another deletion path.
- **Exact next executable action:** finish the records checkpoint with source hash `1776acd`, verify source and records commits, then immediately implement REQ-072 project instruction context in Codex App Server prompts, separately bounded from the task objective, and add fake-transport A/B isolation and deterministic sandbox-control tests. Keep the cloud privacy boundary explicit.

## 2026-12-13 REQ-072 Codex context and REQ-066/074 report-review checkpoint

- **Current phase/status:** Phase 15 remains Partial. REQ-072 now includes bounded, authenticated project instructions in the Codex App Server task prompt when the exact task explicitly selects cloud-assisted Codex; REQ-066/074/075 include a verified report-review flow. ECHA's 104 gates and 19 phases remain incomplete; `releaseReady=false`.
- **Verified source checkpoint:** `8421516` (`feat: connect activity review and Codex project context`).
- **Codex work:** the worker reads the current task project's persisted instruction text, bounds/validates it, JSON-escapes it separately from the task objective and labels it lower priority and untrusted. Fixed read-only, no-network and approval controls remain deterministic. The UI discloses that project instructions and bounded workspace/personal-agent context may be sent to the configured Codex account. Fake-transport tests cover project A/B isolation, hostile instruction text, forbidden write/tool events, hash-bound proposals and the fixed sandbox contract. No live Codex account, inference, Windows deny-read isolation, or active-turn recovery was verified.
- **Inbox and Activity work:** safe allowlisted details now cover existing terminal, MCP/plugin, desktop UIA, patch and personal-agent review events; the Activity live region announces only newly received updates. Inbox distinguishes task review modes. Only an unbound personal-agent report can use manual review; an empty report cannot be approved; approval/decline retains the original result plus the reviewer note, while the journal records a decision hash and length. The production direct-CDP flow opens the Home review action, displays the report, approves it, confirms the completed report in Inbox, and follows the exact task link back to its saved evidence.
- **Verification:** root suite `pnpm test` **520/520**; web suite `pnpm --dir web test` **176/176**; root/web typechecks and production builds passed. Root and web production dependency audits reported no known vulnerabilities. `git diff --check` and CDP script syntax passed. `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` passed on the rebuilt app, including seven Dots-inspired workspaces, persisted events, accessible review controls and report/Inbox round-trip. The CDP flow used local API fixtures and deterministic review data; no model inference or specialist execution was started. The web build still warns about large speech/ONNX and editor bundles.
- **Preserved:** modified/untracked `web/evidence` screenshots remain unstaged; `.data` and runtime secrets remain untracked. Two archives remain because automatic review blocked deletion of the older `.previous` copy. The primary backup still reflects the older `f9e5bce` snapshot, not `8421516`; do not claim a current backup or single-archive retention.
- **Exact next executable action:** implement the next unblocked Phase 8 / REQ-038–042 vertical slice: wire the isolated direct-CDP helper into one authenticated, project-scoped browser task; navigate/inspect a local fixture; require explicit approval for a form submit; persist only safe task-linked browser events and stream them into Activity. Add project isolation, non-loopback rejection, malicious URL, timeout/cancellation/disconnect and SSE replay tests, then verify through production direct CDP. Keep external-site workflows and all release gates Partial.

## 2026-12-13 Phase 8 / REQ-038–042 local browser read slice

- **Current phase/status:** Phase 8. REQ-038–042 remain Partial; ECHA's 104 requirement gates and 19 phases remain incomplete; `releaseReady=false`.
- **Implemented:** authenticated task-run API accepts a single operator-entered loopback HTTP(S) URL only for a local-only native task. Harness opens an isolated Chrome/Edge profile and registers a single scoped `browser.readPage` tool. CDP Fetch interception blocks different origins and non-GET/HEAD methods. Page text is bounded, passed to the local provider as untrusted tool data, and redacted from persistent tool-effect output. Persisted browser events contain only task ID and allowlisted outcome. The Tasks workspace exposes the action only for the selected queued task and clearly states its limits.
- **Changed source/test files:** `.env.example`; `src/{api,browser-task,cdp,harness,main,specialists,storage,task-contracts,task-plan,tools}.ts`; `test/{browser-task,harness,specialists,task-plan}.test.ts`; `web/src/App.tsx`; `web/src/api.ts`; `web/src/ui/{activity-events.ts,tasks-workspace.tsx,tasks-workspace.css}`; `web/test/{activity-events,api,tasks-browser-access}.test.ts`. Existing `web/evidence/*.png` modifications and new screenshots remain intentionally unstaged.
- **Verification:** root suite `pnpm test` **523/523**; web suite `pnpm --dir web test` **178/178**; focused actual installed-browser API/Harness test `pnpm exec tsx --test test/browser-task.test.ts` **2/2**; root/web typechecks and production builds passed; root/web `pnpm audit --prod` found no known vulnerabilities; `.data` credential/database/backup paths are ignored. The web production build retains large asset advisories (including the C++ grammar, local speech worker and ONNX WASM); performance acceptance remains open.
- **Runtime/evidence limits:** the browser test used the installed browser with loopback fixture servers and a deterministic local model adapter. It is actual CDP and API/Harness behavior, not production model inference or full application UI automation. No external providers, credentials or remote workers were probed. Same-origin GET endpoints can have application-defined effects; per-request interception is not OS-level network isolation.
- **Backup status:** `.data/echa-backup-195e987.zip` was recreated and independently reopened after source `8d1107c` and records `7db6372`: 328 entries, SHA-256 `05de12121b69661403d6ee492ff1c2ee8094f03c242de03eab7b14932ae554fa`. It includes all master specifications and both user-pasted sources and excludes `.data`, credentials, and databases. `.data/echa-backup-195e987.previous` remains because automatic review blocked its removal; retention is still two archives, and no deletion path will be used to bypass the block.
- **Known failures:** none in the final verification commands listed above. Existing live OpenAI/Codex/remote-worker and FreeLLMAPI availability limitations remain as recorded; this work did not recheck them.
- **Exact next executable action:** implement the next Phase 8 browser work unit: add exact, user-reviewed browser actions with durable one-use task/project/target-bound approval, hard origin confinement, idempotent effect journaling, safe Activity summaries and cancellation/uncertain-dispatch behavior. Add real-browser success, reject, replay, timeout and restart tests. Keep REQ-038–042 Partial until broader domains, production UI, network isolation and acceptance coverage pass.

## 2026-12-13 Phase 8 approved local browser form action — source checkpoint 6ec0bba

- **Current phase/status:** Phase 8 / REQ-038–042 remain Partial; all 104 requirement gates and all 19 phases remain incomplete; `releaseReady=false`.
- **Verified source checkpoint:** `6ec0bba` (`feat: add approved local browser form submission`).
- **Implemented:** the Tasks workspace now lets the operator review one exact URL-encoded form action for an already selected loopback page: destination, form ID, one visible field/value and submit control. The authenticated route binds it to the selected queued task/project and runs it before model invocation. A fresh browser profile, typed direct CDP, Harness, ToolRegistry and durable effect outbox are connected. Only the exact same-origin POST with exactly the reviewed successful fields is allowed; page-event requests are fenced while the value is injected; successful result reading starts only after a 2xx response. The model gets no browser side-effect tool. Activity events link to the exact task and do not persist URL or submitted value; effect output is redacted and uncertain dispatch is never replayed.
- **Security correction during this work:** an adversarial page handler exposed a same-origin GET race while input/change events were dispatched. The implementation now closes the request fence before dispatching any event and keeps it closed after rejection or uncertainty until the isolated browser is closed.
- **Verification:** `pnpm test` — 525/525; `pnpm --dir web test` — 178/178; actual installed-browser `pnpm exec tsx --test test/browser-task.test.ts` — 4/4; root/web typechecks, production builds, root/web production dependency audits, `git diff --check`, CDP smoke syntax and production direct-CDP `--browser-form-only` passed. The production browser flow covered Tasks creation, mobile approval sizing, exact one-POST behavior, blocked writes, Activity redaction and Activity-to-task navigation. It used a deterministic local adapter, not production inference. The web build retains existing large editor/C++ grammar/speech/ONNX advisories.
- **Failures resolved:** the first production smoke used a stale build and an assertion that expected redacted task activity to contain the task objective; rebuilt and corrected the assertion. The first adversarial browser test found the event-handler race; fixed it, and the focused browser test and full root suite then passed.
- **Preserved:** unrelated changed and untracked `web/evidence/*.png` files remain unstaged. Source commit excludes screenshots and runtime data. `.data` and credentials remain ignored. Two archives remain; automatic review blocked removal of the older `.previous`, so do not claim single-archive retention or bypass that block. The primary recovery archive was refreshed and independently reopened after source 6ec0bba and records checkpoint dc597d0: 329 entries, SHA-256 11E0E03B57BEFFEDD8B24B432D0DB411B664056CA3D5BA8927077F8D42BB1C35. It contains all four master specs, both user-pasted sources, implementation records and browser source; checks found no disallowed secret/data paths.
- **Infrastructure limits:** this work did not probe Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex accounts or remote workers. Deterministic provider tests do not count as live inference. The CDP per-request fence is not an OS-level network sandbox; same-origin GET endpoints after a successful POST can still have application-defined effects. Redirect, cancellation/timeout, process-disconnect and restart recovery gates remain open.
- **Exact next executable action:** implement actual-browser timeout/abort/disconnect and uncertain-dispatch tests for the one-time form effect. Verify that an uncertain POST is recorded as uncertain and cannot be replayed by task retry or process restart; cover non-2xx and redirect behavior, then rerun focused browser tests and production direct-CDP.

## 2026-12-13 Phase 8 browser uncertain-effect recovery — source checkpoint 3afe928

- **Current phase/status:** Phase 8 / REQ-038–042 remain Partial; all 104 requirement gates and 19 phases remain incomplete; releaseReady=false.
- **Verified source checkpoint:** 3afe928 (fix: make browser form outcomes non-replayable).
- **Implemented:** browser side-effect dispatch is now marked at the exact intercepted reviewed POST. Cancellation/failure before dispatch removes only a safe, unattempted pending effect and records notDispatched; after dispatch the outcome is uncertain and is never inferred as failed or successful. Uncertain form effects atomically update task/event state, quarantine automatic retries, and reconcile to a blocked task after process restart. Activity labels distinguish uncertain from successful submission. The production CDP failure smoke checks task review, redaction and no replay.
- **Verification:** root tests 530/530; web tests 178/178; focused actual installed-browser tests 8/8; root/web typechecks and production builds passed; both production audits reported no known vulnerabilities; production direct-CDP browser-form-only smoke passed. The local deterministic adapter in that UI smoke is not production inference.
- **Changed files:** src/{browser-task,cdp,harness,storage,tools}.ts; test/{browser-task,tools}.test.ts; new test/fixtures/browser-form-crash-worker.ts; web/scripts/smoke-cdp.mjs; Activity/Home/Tasks event rendering and tests. Existing web/evidence/*.png user/workflow changes remain unstaged.
- **Failure handling:** focused actual-browser tests cover before-dispatch cancellation, cancellation after the server receives the approved POST, HTTP 302/500 uncertainty, response timeout, actual Harness process termination after accepted POST, restart reconciliation, blocked retry and no-replay. A successful 2xx action remains separately verified.
- **Limitations:** REQ-041 stale-element observation/recovery is not implemented yet. Broader browsing, frame/shadow/dialog support, OS-level network isolation, external-site action support and release acceptance remain open. No provider or local model availability was re-probed for this work unit.
- **Exact next executable action:** implement a task-scoped browser observation identity for the reviewed form, field and submitter; verify the same DOM objects remain connected and unchanged immediately before dispatch. If the page replaces or detaches them during an input/change handler, reject as stale, create no dispatch attempt, surface a safe “page changed; review again” task event, and require fresh operator review. Add an installed-Chrome fixture for replacement with identical IDs and verify zero POSTs; then verify a separately re-reviewed fresh attempt sends exactly one POST. Integrate direct CDP UI/API evidence and keep REQ-041 Partial until broader acceptance passes.

## 2026-12-13 Phase 8 exact DOM identity and native-request provenance

- **Current phase/status:** Phase 8 / REQ-038–042 remain Partial. All 104 requirements and 19 phases remain incomplete; `releaseReady=false`.
- **Verified source checkpoint:** `8096eaa` (`fix: bind browser approval to observed native request`).
- **Implemented:** isolated-world single-use DOM handles bind the reviewed form, field and submitter object identities. The final atomic CDP call checks that the same nodes remain connected, uniquely bound to the same IDs/form, and unchanged; same-ID replacement or edits stop with a safe fresh-review message, no POST and no retry. The one-use Fetch grant also checks exact URL/body, main-frame ID, `Document` resource type and URL-encoded content type. Service-worker interception is bypassed. A real page `formdata` handler's matching scripted Fetch with a custom header cannot consume approval.
- **Verification:** root 546/546, web 178/178, focused browser/observer/CDP 26/26, root/web typechecks, root/native/web builds, both production dependency audits, smoke syntax, diff check and production direct-CDP browser-form UI smoke passed. See TEST_RESULTS.md for scope and limits.
- **Dots design reconciliation:** the seven requested workspace screens already connect to project-backed data/actions. Connected Apps exposes project plugins and their grants; external OAuth/service connectors are not configured. The selected React/Vite/Tailwind/Radix/shadcn-style/TanStack and Node/Hono/Elysia/TypeBox/SQLite/Rust/CDP stack remains aligned with the uploaded technical breakdown; no claim is made about OpenAI private internals.
- **Preserved:** modified and untracked `web/evidence/*.png` files remain untouched and excluded from the source commit. Only the ten reviewed implementation/test files were committed. `.data` remains outside Git. The primary archive was refreshed and independently reopened after source `8096eaa` and records `311c999` (332 entries, SHA-256 `77c5420c78cdae0b32e1f5b1c62fc5fa13cf792d5af240e44cfc7012618f3225`); all four master specs, both pasted sources and implementation records are present, and secret/database/runtime paths are absent. The `.previous` archive is still present because automatic review blocked the normal exact-file removal attempt; no alternate deletion path was used.
- **Limitations:** browser support is still a loopback-only task path and CDP request fence, not an OS network sandbox. Frames, shadow DOM, dialogs, screenshots/accessibility inspection, generic semantic actions/navigation, upload/download, broad CDP version contracts, external-site support, and release acceptance remain open. No provider inference or infrastructure probe ran in this work unit. Large web assets remain a performance gap.
- **Exact next executable action:** continue Phase 8 / REQ-040–041 with an explicit same-origin main-frame link-navigation action bound to an opaque observed anchor handle. Reject stale/replaced targets without navigation, require a separate user review for the destination, and verify redirects, cancellation, destination/frame identity and post-navigation content in actual Chrome. Integrate the action into Tasks, Activity and the authenticated API, then continue the persistent 104-requirement queue.

## 2026-12-13 Phase 8 reviewed link navigation — source checkpoint a17cfc6

- **Current status:** Phase 8 REQ-038–042 remain Partial. All 104 requirements, 19 phases and DELIVERABLE acceptance gates remain incomplete; releaseReady=false.
- **Implemented:** connected Tasks and Activity to an authenticated, task-scoped, local-only direct-CDP action. The user reviews the exact observed anchor ID and destination URL. A one-use opaque anchor handle rechecks the same connected DOM object, href, target and download attribute in one isolated-world call. CDP permits only the exact same-origin main-frame GET Document request; the completed response, final frame URL, loader and ready state must match before the local model can inspect page text. Redirects, cancellation, non-2xx, attachment downloads and uncertain dispatch are not retried. Browser downloads are denied.
- **Corrected during review:** preserved all safe stale/policy outcomes instead of promoting them to uncertain effects. Cancellation after possible location assignment is consistently journaled as an uncertain side effect, even before the request is confirmed.
- **Verification:** root pnpm test 558/558, web pnpm --dir web test 179/179, focused new regressions 2/2, root/web typechecks and production builds passed. Both production dependency audits found no known vulnerabilities. The rebuilt production --browser-link-only direct-CDP smoke passed through Tasks, authenticated API, Harness, installed Chrome and Activity. Its model adapter is deterministic test infrastructure, not production inference.
- **Preserved:** modified and untracked web/evidence/*.png files remain untouched and excluded from the source commit. Source checkpoint a17cfc6 contains only the 19 explicitly reviewed implementation/test files. The primary ignored archive predates this checkpoint; two archive files remain in .data because the ordinary removal attempt was blocked by automatic review. No alternate archive cleanup was attempted.
- **Limitations:** REQ-038–042 remain Partial. Browser support is still loopback-only with request-level CDP fencing, not OS network isolation. Upload/download success flows, AX/screenshots, frames/shadow/dialogs, general semantic actions, capability/version contracts and broad recovery remain open. Provider services were not probed and the smoke made no production inference. Web build continues to warn about large speech, ONNX, editor and C++ assets.
- **Exact next executable action:** Phase 8 REQ-038/039 — inspect and strengthen direct-CDP protocol/version and capability negotiation. Validate actual installed Chrome/Edge metadata and the required command/event set; make missing or malformed capabilities fail closed with safe diagnostics; add supported/unsupported contract tests and actual installed-browser verification. Then continue the 104-requirement queue.

## 2026-12-13 Dots-inspired Home background status — initial source 6d146f8

- **Current phase/status:** Phase 8 remains active for the next CDP capability gate. This UI work improves REQ-055 and REQ-066 but does not complete either requirement. All 104 requirements and 19 phases remain incomplete; `releaseReady=false`.
- **Initial implementation:** Home reads the persisted background-daemon endpoint, shows the authorized queue count and links to Personal Agents. Review found that this version conflated a live daemon lease with active task execution. Source `938e303` below corrects the state labels; this initial checkpoint is superseded for current behavior.
- **Verified source checkpoint:** `6d146f8` (`feat: surface live background agent status on Home`).
- **Verification:** `pnpm --dir web test` **183/183**; `pnpm --dir web typecheck`; `pnpm --dir web build`; `node --check web/scripts/smoke-cdp.mjs`; `git diff --check`; production direct-CDP `--personal-workspace-only` verified displayed state against the authenticated daemon API, Home-to-controls navigation, existing Activity/tasks/reviews, and the 390 px status action target. The UI smoke used local fixtures and no model inference. The web build completed with existing large asset advisories.
- **Evidence and preservation:** the new CDP screenshot is under ignored `web/.data/echa-cdp-dots-background-status`. Pre-existing modified/untracked `web/evidence/*.png` screenshots remain unstaged and were not overwritten or committed. The two `.data` archives remain; the primary predates this source checkpoint and the blocked older archive removal was not retried.
- **External status:** no Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account or remote-worker probe ran in this UI work unit. Deterministic fixture results are not production inference.
- **Exact next executable action:** continue Phase 8 / REQ-038–039 by implementing strict direct-CDP protocol/version and required command/event capability negotiation; reject malformed or unsupported descriptors before browser actions, add supported/unsupported contract tests, and verify the installed Chrome/Edge handshake. Keep browser requirements Partial.

## 2026-12-13 Home daemon status semantics and contrast — source 938e303

- **Current phase/status:** Phase 8 is active for REQ-038/039. This work improves REQ-055/066 without completing them; all 104 requirements and 19 phases remain incomplete, and `releaseReady=false`.
- **Corrected behavior:** API `running` represents a live daemon lease, while `activeTaskId` represents active task execution. Home now says Off when disabled, Starting when enabled without a live worker, Ready when the worker is live and idle, Working only when a task ID is active, and retains Attention/Unavailable/Checking states. Queue counts remain server-authorized and the retry/control links use existing APIs.
- **Accessibility verification:** darkened the Home eyebrow and daemon description. Production CDP computes rendered text contrast against the opaque card surface and verifies the 4.5:1 threshold. The initial contrast assertion mistakenly compared the description with its own transparent background; the oracle was corrected to use the card surface and the full rerun passed.
- **Verification:** web tests **185/185**; web typecheck passed; production web build passed with existing large-asset warnings (main JS 706.78 KB, C++ grammar 796.96 KB, speech output worker 1.85 MB and ONNX WASM 26.86 MB). `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. Production direct-CDP `--personal-workspace-only` passed on the installed Edge selected by the smoke script against the built UI/API, including Home status/API agreement, control navigation, all seven Dots-inspired screens, 320/390 px mobile navigation and card contrast. It used deterministic local fixtures and did not run inference.
- **Evidence and preservation:** follow-up screenshots were directed to ignored `web/.data/echa-cdp-dots-home-followup`. Existing modified/untracked files in `web/evidence` remain outside the source checkpoint.
- **External status:** no Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account or remote-worker probe ran in this unit. The previously verified root suite remains 558/558 at `a17cfc6`; root sources were not modified or rerun here.
- **Backup status:** two local archives remain. The primary archive at source/records snapshot `311c999` predates `938e303`; a previous ordinary removal attempt for `.previous` was blocked, and no alternate cleanup was attempted.
- **Exact next executable action:** Phase 8 REQ-038/039 — negotiate strict `/json/version` and protocol/domain capabilities before browser actions, fail closed on malformed or unsupported descriptors, add contract tests and verify installed Chrome/Edge metadata. Keep REQ-038–042 Partial and continue the persistent queue.

## 2026-12-13 Direct CDP capability negotiation — source 089106f

- **Current phase/status:** Phase 8 REQ-038/039 remains Partial. This closes protocol discovery for the existing browser workflows only; all 104 requirements and 19 phases remain incomplete, and `releaseReady=false`.
- **Implemented:** launcher now reads bounded loopback `/json/version` and `/json/protocol` responses before creating the WebSocket. It validates Chrome/Edge/Chromium product metadata, protocol version 1.3, descriptor versions, duplicate domains/commands/events, and a fixed required Browser/Fetch/Network/Page/Runtime/Target capability set. It verifies the advertised port and DevToolsActivePort path, canonicalizes the connection to `127.0.0.1`, refuses connection without negotiation, checks every outgoing command, and delivers only advertised events.
- **Verification:** focused direct-CDP tests **6/6**; root suite **562/562** with zero failures/skips; root typecheck and production build passed. The suite exercised the installed Microsoft Edge browser and a real loopback page/form through the negotiated socket. Existing web suite remains **185/185** at source `938e303`; it was not rerun because this change was root-only. No provider inference or external service probe ran.
- **Compatibility limit:** protocol version 1.3 is explicitly supported; a different version or missing required command/event fails closed. Broader per-version compatibility and optional domains are not claimed. The upstream CDP documentation warns that backward compatibility is not guaranteed.
- **Preservation:** source checkpoint `089106f` contains only `src/cdp.ts` and `test/cdp.test.ts`. Modified/untracked `web/evidence/*.png` files remain outside commits. Two archives remain in `.data`; the primary snapshot `311c999` predates this checkpoint and the `.previous` removal remains blocked.
- **Exact next executable action:** continue Phase 8 REQ-039/040 with a bounded CDP Accessibility tree read for the user-approved local page, returning role/name/description summaries without node identifiers or control values. Add a read-only model tool, enforce negotiated `Accessibility.getFullAXTree`, limit depth/node/text bytes, and test sensitive-value omission, cancellation, unsupported-capability refusal, installed Edge, task/API flow and production Activity with no inference. Keep screenshots/uploads/downloads and remaining browser acceptance open.

## 2026-12-13 Phase 8 accessibility read — source checkpoint 3d92f57

- **Current phase/status:** Phase 8 / REQ-038–042 remains Partial; REQ-066 remains Partial. All 104 requirements and 19 phases remain incomplete; `releaseReady=false`.
- **Implemented:** CDP advertises an optional `Accessibility.getFullAXTree` capability. The local-only Harness conditionally registers `browser_readAccessibilityTree` only when the isolated browser advertises it. The read-only task validates the approved origin and document before and after capture, forwards cancellation, returns only bounded depth/role/name/description summaries, excludes AX/DOM IDs, all AX values and descendants of form-value controls, and stores only a redacted effect. The specialist policy, task-plan acceptance type and task-linked Activity labels/details include this capability.
- **Verification:** `pnpm test` **565/565**; `pnpm --dir web test` **185/185**; root/web typechecks and production builds passed. Focused AX/CDP tests **7/7** include installed Edge, exact local Harness/API/model-tool integration with a deterministic provider adapter, ID/value omission, truncation bounds, unavailable-capability refusal and cancellation. Production direct-CDP `--browser-link-only` passed through built Tasks/Activity/API and an installed browser with a deterministic adapter. A separate repeatable `pnpm run probe:browser-accessibility` call used actual ECHA-routed local-only Ollama `qwen2.5:3b`; the model called `browser_readAccessibilityTree`, got the fixture heading with values/IDs omitted, and completed to `verifying` with task-linked Activity. This is one successful tool turn, not a quality or reliability benchmark. The web build still reports large chunks (main app 707.26 KB, C++ grammar 796.96 KB, speech output worker 1.85 MB, ONNX WASM 26.86 MB).
- **Failure found and fixed:** the first installed-browser test showed Chromium repeating a text field's current value as a descendant `StaticText` accessible name. The allowlist now suppresses the full value-control subtree while retaining the control's safe accessible label; the rerun passed.
- **Source checkpoints:** `7e22602` (`feat: add bounded CDP accessibility summaries`), `2a5b509` (`test: add live local browser accessibility probe`), and `3d92f57` (`test: require grounded browser probe evidence`). All exclude modified and untracked `web/evidence/*.png` files.
- **Actual-model correction:** the first real local run performed the AX tool successfully but the model added an invalid `claims` field to completion, so ECHA rejected task completion. The probe now requires an evidence-only completion and asserts the evidence quotes the observed heading; the full real local inference rerun passed. No provider credentials or user data were printed.
- **Preservation:** two archive files exist in `.data`; the `.previous` removal remains blocked by automatic review. Do not retry cleanup through another route. The primary archive predates this source and records checkpoint. Existing evidence PNG changes remain preserved and unstaged.
- **Exact next executable action:** Phase 8 / REQ-040: implement bounded, explicit screenshot capture for the approved local page. Negotiate `Page.captureScreenshot`, bound dimensions/bytes, prevent image data from entering journals, require a deliberate user decision before image retention or vision analysis, and ensure analysis remains local-only. Verify with installed Edge, cancellation, malicious-page and secret-value fixtures plus the built UI/API Activity flow.

## 2026-12-13 Dots Activity accuracy and readability — source ed16a2f

- **Current phase:** Phase 8. Work also advances the partial REQ-066 Activity Center requirement; the 104 release gates remain incomplete.
- **Changed:** the Activity summary and task list now call queued, running, waiting, verifying, recovering, blocked and paused tasks open. Completed, failed and cancelled tasks are excluded. Delegated assignments are counted as open while each row keeps its precise state. Increased contrast of secondary labels and descriptions.
- **Verification:** pnpm --dir web test 186/186; focused Activity component tests 2/2; web typecheck and production build passed. Production direct-CDP --personal-workspace-only passed on the built UI/API and verified the Activity open-work count, Dots workspaces and mobile navigation; 25 rendered Activity text samples passed with a measured minimum contrast of 5.82:1. Local fixtures only; no model inference. The production build continues to report existing large chunks.
- **No regressions claimed:** root tests were not rerun for this web-only slice; latest root result is 565/565 at source 3d92f57. OmniRoute, FreeLLMAPI, Ollama, OpenAI, Codex account/sandbox and cloud workers were not re-probed here.
- **Latest verified source:** ed16a2f (fix(web): clarify activity task states and contrast). Evidence PNG changes are preserved and unstaged.
- **Exact next action:** implement Phase 8 / REQ-040 bounded screenshot capture for the approved loopback page. Enforce negotiated command availability, viewport and byte limits, cancellation and non-persistence of image bytes; require deliberate user approval before retention or local-only vision; verify with installed Edge and secret/cancellation/no-cloud cases.## 2026-12-13 Phase 8 / REQ-040 bounded screenshot analysis — source checkpoint 9db07a2

- **Verified source checkpoint:** 9db07a2 (feat(browser): add consented local screenshot analysis). Implementation records are committed separately.
- **Current status:** Phase 8 and REQ-038–042 remain Partial. The screenshot capability is a verified slice of REQ-040; upload and successful download workflows, wider interaction domains, OS-level network isolation, and release acceptance remain open. Overall releaseReady=false.
- **Implemented:** Tasks now offers default-off, one-run screenshot consent. Consent clears when the task or URL changes and is consumed when the run starts. The UI explains that the visible page image and text go to local Ollama, asks the user to check for passwords, access codes, payment details and other sensitive information, and says the image stays in memory and is not sent to cloud. The authenticated task API passes consent only with an approved loopback browser URL. The Harness exposes one screenshot tool only when the installed browser negotiated both required Page commands and local Ollama advertises a vision model. It captures a bounded PNG viewport, checks origin/document identity, zeros image bytes after inference, redacts durable effect/event data, and does not fall back to cloud. Failed vision continues with available page text/AX data and clearly marks visual evidence unavailable. Activity links these events to the actual task and presents accurate review states.
- **Verification:** pnpm test 577/577 passed; pnpm --dir web test 186/186 passed; focused conversation-mode API 4/4 and Tasks consent UI 1/1 passed. Root/web typechecks and production builds passed. Root and web production audits reported no known vulnerabilities. node --check web/scripts/smoke-cdp.mjs and git diff --check passed. Production direct-CDP --production --browser-screenshot-only passed through the built Tasks UI, authenticated API, Harness, isolated installed browser, actual local Ollama vision inference and Activity. The fixture was a purple rectangle; the bounded model report identified it near the bottom. Its task stayed in human review; image bytes were not saved and records were redacted. This is one actual local inference, not a model-quality benchmark.
- **Failure and repair:** The first full root run had 572/573 tests pass. The failing assertion expected one model call, but the current Harness intentionally issues one bounded completion reminder after prose-only output. The isolated test confirmed the behavior; its expected count now checks the reminder and the full root suite passes. The first production screenshot smoke run found an outdated consent-copy assertion; the smoke now verifies the stronger sensitive-content disclosure and passed on rerun.
- **Current stack:** Existing React/Vite/TypeScript, Tailwind, Radix/CVA shadcn-style UI, TanStack Query, Hono, selected ElysiaJS handlers, TypeBox, SQLite, Rust and direct CDP remain in use. No Next.js/framework migration or dependencies were added. This is an ECHA implementation choice informed by public product behavior; it does not claim private ChatGPT, Codex or Dots implementation details.
- **Preservation:** Existing modified/untracked web/evidence/*.png files remain unchanged and excluded from the source checkpoint. Screenshot evidence is stored only under ignored .data/echa-browser-screenshot-cdp-20261213. Two archive files remain under .data; the normal removal attempt for .previous was blocked by automatic review, so no alternate cleanup path was used. The primary archive predates this source work; backup refresh remains blocked with cleanup.
- **Active unfinished work:** src/browser-upload.ts and test/browser-upload.test.ts now contain an independently tested 512 KiB temporary staging primitive, but it is not yet connected to the API, Harness, CDP, Tasks UI or Activity. It is not counted as browser upload capability. FreeLLMAPI, OmniRoute and Codex account/sandbox services were not re-probed in this work unit; prior provider status remains dated. Cloud deployment has no authorized hosting endpoint.
- **Exact next executable action:** Integrate one user-reviewed upload of one bounded selected .txt, .csv, .json or .pdf file to one observed file input on the approved loopback page. Require an exact same-origin multipart POST, no additional form values, one-use grant, cancellation, no replay after uncertain dispatch, temporary file cleanup, no content/name/path in durable records or model context, and a built Tasks/API/Activity flow. Then implement a separately reviewed bounded browser download into isolated staging.

## 2026-12-14 Phase 8 upload and Connected Apps browser status

- **Implemented:** one explicit, user-reviewed file upload of a bounded selected PDF/CSV/JSON/TXT now runs through Tasks, authenticated API, Harness, isolated direct CDP, one exact same-origin multipart request and safe Activity events. The upload page is hidden from model tools after submission; file bytes, name and path stay out of model context and durable records. Installed Edge confirms exact file bytes arrive once; a hostile page replacement is refused before POST.
- **Dots-inspired UI:** Connected Apps now calls an authenticated runtime-status endpoint and shows actual Chrome/Edge availability, one-task permission scope, loopback-only website boundary, session lifetime and a direct Tasks route. On a 320px viewport, the accessible Open Tasks action works. Cancellation remains in Tasks and ends the active task-scoped session.
- **Verification:** root tests 591/591; web tests 192/192; root build/typecheck and web build/typecheck passed. Production direct-CDP Personal Workspace flow passed with the new Connected Apps assertions against the built UI/API and installed Edge. That flow used local fixtures and no model inference. git diff check passed.
- **Privacy boundary:** the separate upload browser tests use a deterministic model adapter to assert file content is omitted; they verify browser transport/security, not production model inference. Production providers were not probed during this UI work.
- **Preserved:** all modified and untracked web/evidence PNG files remain excluded from Git. The .data recovery archives were not altered; two files remain because a prior ordinary removal was blocked by automatic review.
- **Status and next action:** REQ-038–042 and REQ-066 remain Partial; all 104 gates/19 phases and releaseReady remain incomplete. Next implement a separately reviewed bounded browser download into isolated staging; then test cancellation, cleanup, uncertain outcomes/no replay, Activity redaction and installed-browser behavior.## 2026-12-14 Phase 8 bounded browser download and Dots Inbox continuation

- **Current phase/status:** Phase 8 / REQ-038–042 remain Partial. The download is one verified browser capability slice. All 104 requirements and 19 phases remain incomplete; releaseReady=false.
- **Verified source checkpoint:** 1b69e42 (feat: add reviewed browser download handoff).
- **Implemented:** user-reviewed exact loopback anchor downloads for TXT, CSV, JSON, and PDF with a 512 KiB cap, response MIME/filename/length/content validation, streamed CDP body reads, isolated temporary staging and cleanup, short-lived project/task-scoped one-use handoff, a real Tasks-to-Activity-to-Save UI, and redacted persisted events. Abort, over-limit, truncated, invalid, lost/uncertain and failed paths close the stream/session, erase transient buffers, revoke undelivered receipts and never replay. The built UI offers an explicit user-click Save action; the exact downloaded bytes are not sent to the model or journal.
- **Verification:** root pnpm test 602/602; web pnpm test 195/195; root and web typechecks/builds passed; production dependency audits found no known vulnerabilities; git diff --check and node --check web/scripts/smoke-cdp.mjs passed. Focused download staging/vault/API tests passed 7/7; installed-browser Edge/Chrome scenarios passed 4/4; browser-observation tests passed 28/28. Production direct-CDP --browser-download-only passed through built Tasks, authenticated Hono API, Harness, isolated Chrome, Activity and byte-identical save. It used a deterministic local test adapter, not production inference.
- **Review repair:** independent review found cancellation buffer erasure gaps and a missing declared-length equality check. The code and tests now cover cancellation after readback, abort around stage/close boundaries, overrun, truncation, and cancellation during live installed-browser streaming.
- **Preservation:** source checkpoint 1b69e42 stages only the reviewed implementation, tests and smoke. Existing modified/untracked web/evidence/*.png screenshots remain untouched and excluded. .env* and .data/ remain ignored. Two backup archives remain because ordinary removal of .previous was blocked by automatic review; no alternate cleanup was attempted.
- **Known performance gap:** production web build still reports oversized chunks: main app about 733.71 KB, C++ grammar 796.96 KB, speech output worker 1.85 MB, and ONNX WASM 26.86 MB. Performance acceptance is open.
- **External services:** no provider or remote-service probe ran during this work unit. The smoke adapter is not provider inference; prior provider status is historical.
- **Exact next executable action:** implement the user-requested Dots Inbox clarification loop as a real project/task-scoped agent question, durable response, and linked continuation path. First inspect Harness completion/claim and waiting transition semantics. Ensure answers enter only the exact task continuation as untrusted user context, add restart/idempotency/project-isolation tests and accessible Inbox controls, then verify the built app through direct CDP. Keep REQ-066/074 Partial until the live agent question and answer flow passes.

## 2026-12-14 Phase 8 Inbox clarification vertical slice — source c612b24

- **Current phase/status:** Phase 8. REQ-066 and REQ-074 advanced with a durable clarification loop; REQ-038–042 remain partial; all 104 requirements and 19 phases remain incomplete; releaseReady=false.
- **Implemented:** schema 53 persists bounded project/task/run-bound agent questions. The native Harness exposes task_askUser only for eligible non-plan/non-supervisor turns and pauses immediately after the question. Authenticated answer/dismiss APIs enforce exact project/task, revision, state, idempotency, and run-lease rules. Answers enter only the subsequent exact-task run as untrusted context. Answering queues the task without auto-running; dismissal blocks it. Inbox shows accessible answer/dismiss controls and a separate resume button only after the API confirms the task is queued. Activity summaries omit question and answer text.
- **Review and hardening:** independent backend/UI and security reviews found no actionable exposure or race. The duplicate-question lookup now includes project_id explicitly. Existing user screenshot evidence was preserved outside Git.
- **Verification:** root suite 605/605 and web suite 197/197 passed. After the final project-scope hardening, focused question/migration tests passed 3/3, root typecheck and native/root build passed. Web typecheck and production build passed; the build still warns about 740.68 KB app and 796.96 KB C++ grammar chunks. Production direct-CDP Inbox flow passed through built UI/API, SQLite, Harness, Activity and exact-task continuation at desktop and 390 px; it used a deterministic local adapter, not production model inference. git diff --check and a source-diff credential-pattern scan passed.
- **Source checkpoint:** c612b24. Modified/untracked web/evidence PNG files are preserved and excluded; .env* and .data remain ignored. Two local backup archives remain because the ordinary removal of .previous was blocked by automatic review; no alternate deletion was used.
- **Provider status:** no Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex App Server, or cloud-worker probe ran for this slice. The older dated provider findings remain the latest evidence.
- **Exact next executable action:** implement REQ-072 project contents browsing: show actual project-scoped conversations and artifact metadata in the selected Project workspace; safely open the selected conversation/artifact in their existing screens; test project switching, cache isolation, loading/empty/error states, keyboard use, and mobile layouts. Keep REQ-072 Partial until source files, privacy, search/export, restart and all other project acceptance gates pass.

## 2026-12-14 Phase 15 / REQ-037 + REQ-072 indexed-source browsing

- **Current status:** Phase 15 remains Partial; REQ-037 and REQ-072 advanced by a selected-project source-list/preview slice. All 104 requirements and 19 phases remain incomplete; `releaseReady=false`.
- **Implemented:** SQLite returns up to 100 metadata-only source rows without selecting document content. The authenticated Hono/OpenAPI route is project scoped and `private, no-store`; storage filters absolute, drive-relative, traversal, backslash and control-character paths. TanStack Query keys the listing by project and forwards cancellation. Projects shows accessible loading/empty/error/retry states, truncation, safe relative metadata, and a stale-index notice. Opening revalidates selected project/source ID/hash, switches to Developer, and uses the existing hash-bound preview; focus moves to the preview or stale-source explanation after navigation.
- **Independent review:** a read-only security reviewer caught the drive-relative/control-character schema mismatch and a cap test that did not reach the sanitizer. Both were fixed; the corrupt rows now fall inside the bounded query window and are verified absent from the response.
- **Verification:** focused knowledge/OpenAPI tests **14/14**; full root `pnpm test` **606/606**; full web `pnpm --dir web test` **204/204**; root/web typechecks and production builds passed; `pnpm audit --prod` in root and web reported no known vulnerabilities; `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. Installed Microsoft Edge production direct-CDP passed A/B source isolation, metadata-only rows, exact-hash preview, stale-source refusal, keyboard focus, exact artifact opening, and 390px stacked layout with no overflow. No model inference or provider probe ran.
- **Current performance note:** web output includes a 750.24 KB app chunk, 796.96 KB C++ grammar, 1.85 MB speech worker and 26.86 MB ONNX WASM; release performance acceptance remains open.
- **Preservation:** modified and untracked `web/evidence/*.png` files remain excluded from source commits. The two `.data` archive files are untouched; removal of `.previous` was previously blocked by automatic review, and no alternate cleanup path is being attempted.
- **Exact next executable action:** commit the verified indexed-source code and records in separate checkpoints while excluding all evidence PNGs, then implement the Phase 8 read-only same-origin child-frame slice with opaque frame/document identity, cross-origin denial and stale-navigation tests. Keep the 104-requirement release gate closed.

## 2026-12-14 Phase 15 / REQ-072 project contents browsing — source e45a659

- **Current phase/status:** Phase 15 / REQ-072 remains Partial. This is an integrated UI slice; all 104 requirements and 19 phases remain open, and `releaseReady=false`.
- **Implemented:** Projects now queries the selected project's non-temporary conversations and artifact metadata with project/view-specific TanStack keys, abort-signal forwarding and response scope validation. Rows are metadata only and open an exact conversation in Chat or exact artifact in Artifacts after active-project revalidation. Query and UI states cover loading, empty, retryable error, project switching, keyboard access and narrow-screen stacking. ArtifactsWorkspace preserves the requested artifact on initial mount while still clearing it if the project changes; opening conversation history resets the view to active.
- **Review finding repaired:** the first production browser check exposed a mount effect that cleared the requested artifact selection and could open the first document instead. A project-change guard preserves initial deep links; the CDP regression now creates two documents, proves the older selected document is not first in the API order, and verifies its exact heading after navigation.
- **Verification:** `pnpm --dir web exec tsx --test test/projects-workspace.test.ts test/query.test.ts` **27/27**; `pnpm --dir web test` **200/200**; `pnpm --dir web run typecheck` passed; `pnpm --dir web run build` passed with oversized app/grammar chunk warnings; `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. Production `node web/scripts/smoke-cdp.mjs --production --project-contents-only` passed using installed Microsoft Edge, isolated temporary project data, authenticated APIs and no model inference.
- **Source checkpoint:** `e45a659` (`feat(web): browse project conversations and artifacts`). The commit contains eight explicitly staged source/test files. Existing modified/untracked `web/evidence/*.png` files remain unstaged and preserved; credential-pattern scan of the staged diff found zero matches.
- **External and archive status:** no model provider, gateway, remote worker or cloud endpoint was probed. Two archive files remain in `.data`; the primary ZIP has 332 entries and retains the recorded SHA-256, while the `.previous` removal remains blocked by automatic review. No deletion or alternate cleanup was attempted.
- **Exact next executable action:** implement REQ-072 / REQ-037 metadata-only indexed-source browsing in the selected project. Reuse the existing authenticated hash-bound preview boundary; keep source text and absolute workspace paths out of listing responses and UI rows. Add project A/B isolation, stale hash/file, route authorization, cache cancellation, accessible list/empty/error behavior and production direct-CDP coverage before marking this slice verified.


## 2026-12-14 checkpoint — REQ-037 / REQ-072 indexed sources (3a02c2d)

- **Checkpoint:** source commit 3a02c2d contains the authenticated metadata-only source listing, selected-project UI, query isolation, stale-source verification, and production direct-CDP coverage. Existing screenshot evidence remains outside this commit.
- **Focus repair:** the first installed-Edge run exposed a real race: focus was attempted before React committed the preview or stale-source message. Focus now follows the committed state; navigation from Projects explicitly targets the preview, stale notice, then a visible Developer search control on close. The final production Edge run passed the full source/project switching flow.
- **Verification:** root 606/606, web 204/204, root/web typecheck and production builds, root/web production dependency audits, source syntax/diff checks, and installed Microsoft Edge production direct-CDP all passed. No model inference/provider probe ran. Build warnings remain for the 750.71 KB app, 796.96 KB C++ grammar, 1.85 MB speech worker and 26.86 MB ONNX WASM assets.
- **Next executable action:** Phase 8 / REQ-038–042. Inspect src/cdp.ts, src/browser-task.ts and src/browser-observation.ts; implement read-only same-origin child-frame observation using bounded recursive frame discovery, opaque frame/document identities, cross-origin refusal, and before/after navigation identity checks. Never pass child-frame identities to side-effect actions. Add protocol-fake tests and installed Edge same/cross-origin/stale-navigation coverage.
- **Queue after that:** complete a real Dots-inspired browser journey from Home quick task creation through persisted Activity/Tasks updates and an actionable Inbox item. Keep fixture-adapter evidence distinct from actual local-model inference.

## 2026-12-14 Phase 8 / REQ-066, REQ-074 — integrated Dots UI journey

- **Implemented:** Added `--dots-agent-journey-only` to the production direct-CDP smoke. It selects the deterministic local model in Chat, creates one task with the Home composer, follows its persisted event into Activity, opens that exact task in Tasks, runs it from the Tasks control, answers its saved clarification in Inbox, and requires a separate Continue action before the same task resumes. The adapter asserts the selected model and bounded non-streaming tool-call shape; it confirms answer context appears only on the resumed turn.
- **Design reconciliation:** The supplied Dots concept calls for Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox as distinct workspaces, with visible real activity and decisions. Existing product work already implements those separate UI surfaces. This work adds cross-screen persistence proof for Home/Activity/Tasks/Inbox; it does not claim full Dots parity or complete acceptance for Projects, Memory, connectors or background work.
- **Verification:** `pnpm test` **612/612** passed (zero failures, cancellations, skips or todos; 277.6 seconds). `pnpm --dir web test` **205/205** passed. Web typecheck and production build passed; Vite still warns about the 751.50 KB app chunk, 796.96 KB C++ grammar chunk, 1.85 MB speech worker and 26.86 MB ONNX WASM. `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. `node web/scripts/smoke-cdp.mjs --production --dots-agent-journey-only` passed on an installed Chromium browser against built UI/API and isolated SQLite, with no runtime errors and no horizontal overflow at 390px. Screenshot: `.data/echa-dots-agent-journey-20261214/dots-agent-journey-mobile-cdp.png`.
- **Evidence boundary:** The task APIs, SQLite records, event stream and production-built UI were real. Only model output came from a deterministic loopback test adapter. No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account, cloud worker or external endpoint was probed in this work unit; production inference is not established by this smoke.
- **Checkpoint:** source commit `030792b` contains only the smoke-script change. Existing modified/untracked `web/evidence/*.png` files were preserved and excluded. The prior child-frame code checkpoint is `2002666`.
- **Backup:** The retained ZIP's SHA-256 was rechecked and matches the recorded value. Two archive files still exist under `.data`; one-backup retention remains unresolved because removal of `.previous` was previously blocked by automatic review. No alternate cleanup path was used.
- **Product status:** all 104 requirements and 19 phases remain incomplete; `releaseReady=false`. REQ-066 and REQ-074 remain Partial.
- **Exact next action:** Phase 8 / REQ-041 — inspect `src/browser-observation.ts` and the isolated CDP DOM path; implement bounded read-only open-shadow-root discovery with opaque fresh identities, closed-root refusal, stale-document checks and cancellation. Keep those identities out of every side-effect method; add fake-CDP and installed-browser tests.

## 2026-12-14 Phase 8 / REQ-041 open-shadow observation — source `ec64775`

- **Current phase/status:** Phase 8; REQ-038–042 remain Partial. All 104 requirements, 19 phases and the DELIVERABLE release contract remain incomplete.
- **Implemented:** bounded read-only observation through up to four unique open shadow-root hosts, using a simple CSS selector subset and no more than 512 visited DOM nodes per root. Summaries include only tag, role, label and visible text; they omit selectors, IDs, markup, URLs and control values. One-use identities retain host/root/target object references in a separate shadow map, expire after 30 seconds and revalidate the exact connected path before returning. Closed roots are refused without CDP piercing. Same-document navigation and host replacement become stale; cancellation and stale-document paths release identities. The local Harness exposes separate observation and read-again tools, with no action capability; Activity stores task/outcome only. Specialist guidance and the browser task UI notice were updated.
- **Independent review repair:** the reviewer found a stale-document pre-check could leave identities allocated until TTL. `LocalBrowserTask` now discards the pending handle before returning that stale failure; installed Edge verifies that the handle is consumed after `history.pushState`.
- **Verification:** full `pnpm test` **617/617** passed before the final cleanup repair; after repair, focused open-shadow tests **4/4** passed, including installed Microsoft Edge and deterministic Harness integration. `pnpm run typecheck` and `pnpm run build` passed after the repair. `pnpm --dir web test` **205/205**, web typecheck and production build passed. `git diff --check` passed. The Harness round trip used a deterministic test adapter, not production inference. No provider/infrastructure probe ran.
- **Checkpoint:** source commit `ec64775` (`feat(browser): inspect bounded open shadow roots`). Existing modified/untracked `web/evidence/*.png` files were preserved and excluded from the source commit. Existing `.data` backup archives were not touched.
- **Remaining browser work:** dialogs, screenshot-driven actions, broader semantic observe-act-verify, browser crash/disconnect recovery, OS-level network isolation and full REQ-038–042 acceptance remain open. Web asset size and full target-device performance acceptance remain open.
- **Exact next executable action:** implement the next unblocked REQ-041 slice for JavaScript dialogs. Surface only allow-listed dialog type/state, never let the model auto-accept a confirmation or prompt, and ensure cancellation or browser closure releases the blocked task. Connect it to the Harness/UI with installed-browser tests, then address browser crash/disconnect and REQ-042 boundaries.

## 2026-12-14 Phase 8 / REQ-041 recovered dialog and frame work

- Recovered the interrupted source diff at HEAD `cb2fc55` against the committed open-shadow source `ec64775`; existing evidence screenshots were preserved and excluded from the source scope.
- Verified safe dialog handling is wired before page navigation, uses only negotiated CDP capabilities, dismisses every type with `accept=false`, maps unknown types to a fixed enum, records redacted Activity, aborts the exact Harness controller, and closes the isolated browser. If dismissal fails, it closes the exact target, escalates to Browser.close, then closes the CDP client.
- Added installed Edge coverage for a real beforeunload dialog and canceled navigation. Independent review found no remaining control-flow flaw. Bounded child-frame snapshot retry is read-only and retries only generation-stale snapshots.
- Verification: root `pnpm test` 622/622; focused installed-browser beforeunload test 1/1; web 205/205; root/web typechecks and production builds passed; both production dependency audits report no known vulnerabilities; `git diff --check` passed. Installed Edge tests cover dialog and frame flows. No provider or remote inference was probed.
- Remaining: Phase 8 crash/disconnect recovery and REQ-042 OS network/profile isolation; screenshot-driven browser actions and broader observe-act-verify remain partial. The Dots Activity interface is already API-backed; older history pagination is the next user-directed UI slice.
- **Next executable action:** commit the verified dialog and frame-retry source with this evidence, staging only explicitly reviewed source/test/record files; then implement bounded cursor-based older Activity history through the Hono API, TanStack Query and accessible Activity Center.

## 2026-12-14 checkpoint `939e4bc` — safe browser dialog recovery

- The recovered Phase 8 dialog and frame-retry slice is committed as `939e4bc` (`fix(browser): dismiss dialogs and stop affected tasks`). Only reviewed source, tests and implementation records were committed. Existing modified and untracked `web/evidence/*.png` files remain preserved and outside Git.
- Verified evidence: root `622/622`, focused installed Edge beforeunload `1/1`, web `205/205`; root/web typechecks and production builds passed; root/web production dependency audits report no known vulnerabilities. No provider inference or infrastructure probe was performed.
- REQ-038–042 and the entire release contract remain Partial/open. The next user-directed work unit is authenticated cursor-based older Activity history through Hono, SQLite, TanStack Query and the existing Dots-inspired Activity Center, with direct-CDP verification.
- Two valid `.data` ZIP archives remain. Their source contents are recoverable and hashes are recorded in `state.json`; removal of the rollback copy remains blocked by the earlier automatic review.

## 2026-12-14 Phase 8 / REQ-066 + REQ-074 Activity history — source `468db50`

- **Implemented:** Added authenticated `GET /v1/projects/:projectId/events/history` over persisted project events. It validates a bounded page size and safe exclusive `beforeSequence` cursor, returns chronological rows with `hasMore` and `nextCursor`, and declares the route in the generated OpenAPI contract. TanStack infinite query uses a project-specific key, cancellation, cursor/order/scope validation and starts only while Activity is open. Activity merges saved pages with the separate recent/SSE feed by sequence, preserves newest-first order, and shows accessible loading, retry, end and older-page controls. Home and the SSE cursor remain independent.
- **Verification:** Root suite `pnpm test` **624/624**; web suite `pnpm --dir web test` **208/208**; root and web typechecks/builds passed; root and web production dependency audits reported no known vulnerabilities; smoke syntax and `git diff --check` passed. Installed Edge production direct-CDP `--production --personal-workspace-only` passed with real persisted events: a marker beyond 100 newer events appeared after two older-page cursor requests, a live SSE task stayed first through an injected 503/retry, merged sequences remained strictly descending and unique, and the 390px control met its 44px target without overflow. No model inference ran; test adapter is not production inference evidence.
- **Build note:** Vite reported current oversized assets: main JS 756.94 KB, C++ grammar 796.96 KB, speech worker 1.85 MB, and ONNX WASM 26.86 MB. Target-device performance acceptance remains open.
- **Checkpoint:** source commit `468db5084667709e2068df74e080c90c9e58120a`. Staged credential and sensitive-filename scans had zero candidates. Existing modified/untracked `web/evidence/*.png` screenshots remain preserved and unstaged. Two archive files under `.data` remain; `.previous` removal is still blocked by the prior automatic review and was not retried.
- **Provider status:** no Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account or cloud worker was probed for this UI work unit. Deterministic adapters are not production inference evidence.
- **Release state:** all 104 requirements and 19 phases remain incomplete; `releaseReady=false`. REQ-066/074 remain Partial.
- **Exact next executable action:** add CDP connection-close notification and exact-target crash/detach handling for REQ-041. Abort only the owning Harness run, wake event-only link/download waits, retain the current dispatch-aware uncertainty fence (no replay after a possible side effect), store only fixed redacted outcomes, and test close/error/crash correlation, before/after-dispatch behavior and an installed-browser termination case.

## 2026-12-14 recovered implementation checkpoint `087889c` — REQ-041 and Dots-inspired Developer

- Recovered uncommitted browser loss work plus the distinct Developer workspace from the working tree at `62684d1`; verified and checkpointed it as `087889c`. Preserved all existing evidence PNGs and ignored runtime data.
- Implemented one-shot CDP close notifications, exact target/session crash and detach correlation, owning-task abort, isolated browser process-tree termination, safe redacted Activity, stale handle invalidation, and no replay for dispatched link/form effects with unknown outcomes.
- Added a distinct project-scoped Developer screen using the existing React/Vite/TypeScript, Tailwind, Radix/shadcn-style components, TanStack Query, Hono/Elysia/TypeBox architecture. It connects task detail, real Activity, verified Codex execution status, a separate no-task connection probe, fixed terminal actions and reviewed patches. A visit-generation guard now hides state immediately and rejects delayed terminal, session, patch and SSE responses from an earlier visit, including after A→B→A.
- **Verification:** sequential root regression `pnpm exec tsx --test --test-concurrency=1 test/*.test.ts` **628/628 passed**; web `pnpm --dir web test` **216/216 passed**; root/web typechecks and builds passed. Vite reports large bundle/WASM assets; performance acceptance remains open. Installed Edge production direct-CDP `--production --personal-workspace-only` passed Home/Activity pagination and the Developer slice, including real Node version output, one-use Git log approval, project isolation, and a delayed real terminal response held across A→B→A that did not repopulate cleared output or approval. Mobile checks passed at 320px/390px. No model inference ran.
- One initial smoke attempt observed the controlled-select value before React rendered the return to project A. The smoke now waits for the visible project heading as well as the selector, and the complete rerun passed. This was a smoke synchronization issue, not a product-code workaround.
- The standard root test run at concurrency 4 previously had two installed-browser timing failures; both failed tests passed standalone, and the complete sequential suite passed. This concurrency sensitivity remains recorded rather than hidden.
- No provider or credential endpoint was re-probed. Ollama/OmniRoute/FreeLLMAPI/OpenAI availability remains as previously dated in INFRASTRUCTURE.md.
- One primary backup ZIP is intended, but both `.data/echa-backup-195e987.zip` and `.data/echa-backup-195e987.previous` remain because earlier automatic review blocked removal of the rollback copy. No alternate deletion path was used. The primary ZIP hash still matches the recorded `77c5420c...f3225` digest.
- All 104 requirements and 19 phases remain open; `releaseReady=false`.
- **Next executable action:** continue Phase 15 / REQ-071 Developer workspace with an integrated IDE slice: inspect existing project-scoped file APIs and task workflow; add a keyboard-accessible project file explorer/search and safe file preview/editor to the existing Developer screen; connect it to actual backend operations and verify one full engineering task against real workspace files/build output. Keep execution status truthful and fail closed when readiness is unavailable.

## 2026-12-14 Phase 8 / REQ-042 strict CDP endpoint boundary — source `79a32fa`

- **Implemented:** exact two-line bounded `DevToolsActivePort` parser with canonical numeric port and browser-only path; same-profile endpoint revalidation in `CdpClient.connect`; strict WebSocket URL validation (loopback only, browser path only, no credentials/query/fragment/noncanonical forms); exact loopback metadata URLs with `redirect: manual`, exact final response URL, HTTP 200 and JSON MIME checks; bounded JSON parsing; unchanged ephemeral-port/127.0.0.1 launch policy.
- **Verification:** full sequential root suite `pnpm exec tsx --test --test-concurrency=1 test/*.test.ts` **632/632 passed** before the final Windows listener assertion was added; focused CDP suite `pnpm exec tsx --test test/cdp.test.ts` **16/16 passed**, including the new installed-Windows Edge `netstat` assertion. Root build and web suite **216/216** passed. Production Edge direct-CDP personal-workspace smoke passed after the root build. No model inference ran.
- **Acceptance boundary:** this verifies the installed debug socket is loopback-only, strict profile-bound endpoint metadata and no-follow redirect behavior. Broader OS-level egress isolation, persistent profile attachment policy and remaining REQ-042 adversarial acceptance remain open; REQ-042 remains Partial.
- **Checkpoint:** source commit `79a32faa06cee1c6b55990f75f86c912c311e1e5` contains the endpoint implementation, focused tests, and updated traceability/continuation records. Existing evidence images remain outside the commit.
- **Next:** implement REQ-071's connected file tree/search/editor and full engineering-task UI workflow.
# 2026-12-15 Phase 15 task files

REQ-071 moved to Partial with a task-bound native file explorer, bounded search, lazy Monaco editor, browser-local drafts and hash-bound patch review and apply. Installed Edge verified the production UI against actual workspace files with a deterministic local adapter. Root 634/634 and web 218/218 passed, with both builds, typechecks and production audits. The full engineering task and build acceptance gate remains open. The next work unit is the Monaco diff view.

## 2026-12-15 REQ-071 — Added read-only Monaco comparison for the original and current draft, accessible mode controls, worker lifetime cleanup and stale-base submission fencing. Production Edge direct CDP passed after a worker lifecycle repair. Full engineering acceptance remains open.

## 2026-12-15 REQ-071 — Added task-bound Git comparison against HEAD for a selected safe file, with bounded Git subprocesses, no external diff driver, private-content filtering and a read-only Monaco view. Production Edge verified the real Git comparison. Full engineering acceptance remains open.

## 2026-12-15 REQ-071 editor diagnostics — Added accessible, bounded source diagnostics with navigation to the reported location. The browser checks the actual TypeScript language worker. Project build validation and full engineering acceptance remain open.

## 2026-12-15 REQ-071 source validation — Added a bounded read-only TypeScript worker, authenticated task API, Developer UI with cancellation and diagnostic navigation, and a scoped native agent tool. Fixed settings, 128 files, 4 MiB, 64 directories, time and concurrency limits apply. Project scripts/configuration are never executed. Full project build and task acceptance remain open.

## 2026-12-15 REQ-071 live inference — Added a repeatable production UI smoke for a real local Ollama task using the scoped source-validation tool. The model read the fixture and invoked validation, which detected the intended error.

## 2026-12-15 REQ-071 in-memory build — Added fixed-setting TypeScript emission with bounded output hashes, authenticated API, Developer controls and a scoped agent tool. Incomplete source coverage prevents a successful build status. Project scripts remain unexecuted.

## 2026-12-15 REQ-071 isolated tests — Added explicit UI and authenticated API for bounded Node test snapshots in an ephemeral, resource-limited, network-disabled container. The pinned local image is used without pulls or host mounts. Cancellation and cleanup use a unique name and ownership label. The test runner covers JavaScript tests without external dependencies.
## 2026-12-15 REQ-071 verification history

Added durable bounded verification metadata, source fingerprints, stale indicators and explicit build/test task completion with independent source rechecks. Actual container and compiler tests, full suites and production Edge UI verification passed. Full engineering acceptance remains partial.
## 2026-12-15 REQ-071 workspace context

Added isolated TypeScript test execution and local repository context with task-scoped branch and commit display. Production browser verification passed after correcting a smoke selector collision. Full engineering acceptance remains partial.
## 2026-12-15 REQ-071 file checkpoints

Developer now lists applied task patches and can create a hash-bound restoration proposal. The existing approval and apply workflow is required for restoration. Conflict handling and production UI were verified.

## 2026-12-15 REQ-071 saved previews and follow-ups

Developer opens a saved, task-scoped HTML file in a one-use opaque-origin sandbox. Follow-up instructions create a separate queued task with a durable link to the exact parent revision and bounded historical context. Existing workspace permissions are not transferred. Full engineering acceptance remains open.
## 2026-12-15 REQ-076 local execution details

The authenticated Developer workspace reports the real local host, OS, architecture, resources, authorized working directory and permission policy. Follow-up history is supplied only to local-only native runs. Cloud-assisted and Codex runs receive the new objective without parent history.
## 2026-12-15 REQ-076 execution timeline

Task workspace binding atomically journals the authorized local engine and privacy policy. The engineering timeline displays the policy without publishing the directory in event payloads.
## 2026-12-15 REQ-078 remote worker text jobs

Schema 54 adds project-scoped worker registration, expiring credentials, exclusive job leases, heartbeat, result submission, revocation, cancellation and explicit review before retry. Developer exposes the workflow. A runnable reference worker performs bounded extractive text summaries over HTTPS or literal loopback HTTP. Deployment and general remote execution remain open.
## 2026-12-15 REQ-078 worker capacity and TLS gateway

Schema 55 records worker input capacity and matches claims to compatible jobs. The opt-in TLS gateway exposes only worker routes; the owner API stays on loopback. The reference worker remains limited to extractive text summaries.

## 2026-12-15 REQ-079 environment capability selection

REQ-079 adds a capability and availability matrix to Developer and requires explicit container selection for isolated tests. Local Docker image availability is checked without pulling. Remote text worker recency is project scoped.


## 2026-12-15 REQ-102 Windows package

Added a Windows x64 release builder with a bundled Node runtime, production dependencies, web assets and native components. The per-user installer verifies a SHA-256 inventory, stages versioned installs, preserves separate data and rejects incompatible database schemas on start, upgrade and rollback.


## 2026-12-15 packaged database recovery

Packaged Backup and Restore actions use the existing validated SQLite snapshot implementation. Destinations must be new and the active database is never overwritten.


## 2026-12-15 release dependency inventories

Release packages now include CycloneDX inventories for server and web production lockfiles, Windows Cargo build graphs, and the bundled Node executable hash.


## 2026-12-15 release acceptance inventory

Added a release inventory verifier that checks every package hash, required file and SBOM, and explicitly reports releaseReady=false while product acceptance remains unverified.


## 2026-12-15 REQ-082 injection boundaries

The harness now rejects any model tool call absent from the current turn’s advertised tools, in addition to specialist, grant and approval checks. Adversarial fixtures cover workspace files, browser pages and MCP metadata/results.


## 2026-12-15 REQ-083 secret handling

Common credential formats and nested sensitive fields are redacted at tool result/failure boundaries. Blocked model text and execution errors are redacted before task evidence or events. The Windows launcher can rotate its DPAPI-protected API token with a data-directory lock.


## 2026-12-15 REQ-084 project privacy

Added persistent, revisioned project privacy controls to Projects. Local-only blocks cloud chat and task dispatch and cancels active cloud chats in the API process. Task execution rechecks policy. Memory deletion and expiry scrub associated event payloads, and knowledge clearing removes the project index and its FTS entries. Purge requests a best-effort WAL checkpoint. Broader export, telemetry and deletion guarantees remain open.


## 2026-12-15 Windows CDP cleanup investigation

The isolated navigation test passed after a Windows process-exit check was added. A broader 16-test CDP run passed 15 and timed out one transport-close test. Locked profile cleanup now retries after matching the exact browser executable and dedicated profile, with a bounded Windows helper. Two installed-browser checks passed in the final focused run. The complete browser and root suites remain unverified under current host load. No user browser sessions were terminated.


## 2026-12-15 REQ-084 cloud disclosure

Session and project cloud enablement show the context disclosure and require explicit confirmation. Web typecheck, disclosure rendering test, production build and Codex availability CDP flow passed. The CDP flow used no model inference. Telemetry opt-in and broader export/deletion acceptance remain open.


## 2026-12-15 privacy, memory and diagnostics checkpoint

Added project-scoped data export, memory correction and opt-in local diagnostics wired to the agent, tool and model paths. Real local Ollama inference produced correlated spans. Production Edge checks exercised export, diagnostics and memory conflict recovery without inference.


## 2026-12-15 Responses usage checkpoint

Preserved validated numeric OpenAI Responses usage in normalized completions and streaming diagnostic spans. Provider payload content stays outside diagnostics.


## 2026-12-15 verification, evaluation and performance checkpoint

REQ-087 now atomically records verification method, task revisions and evidence hash before completion. Generic state transitions cannot complete a task. Added a versioned agent evaluation runner and a synthetic SQLite performance benchmark.


## 2026-12-15 recovery, routing and API contracts

Added provider circuit breakers, explicit CDP termination notification and scoped browser fixture cleanup, optional daemon spans and shared privacy API/OpenAPI contracts. Added a local-only evaluation CLI.


## 2026-12-15 diagnostic statistics and live evaluation

Added retained-buffer per-operation latency and outcome statistics to local diagnostics and the accessible inspector. Added a local-only evaluation CLI with safe failure categories and production-equivalent native workspace loading.
## 2026-12-15 artifact integrity and authorized review

Added saved-artifact revision integrity receipts, scoped API contracts and an independent browser hash check with local receipt export. Added bounded read-only JavaScript/TypeScript security indicators behind explicit local task authorization. Review completion requires a prior tool result. These slices leave REQ-085 and REQ-087 partial.

## 2026-12-15 browser timing and evaluation

The diagnostics inspector now offers an explicit browser timing sample with bounded event percentiles, navigation timing and long-task totals. It retains no event targets or URLs and supports local JSON export. Evaluation dataset 1.1.0 adds strict structured, instruction and read-only permission cases. Live qwen2.5:1.5b scored 1/5. The remaining quality gate stays open.


## 2026-12-15 desktop and workspace checkpoint

Native Windows Tauri shell, managed uninstall, format 2 packaging, browser timing comparison, Activity filters and workspace action search were implemented. Native startup and package inventory passed. Browser interaction verification and full root regression remain pending.

## 2026-12-15 research and workspace interaction

Added project-scoped multi-query research retrieval, timeline filters, workspace action search and a conversation viewport that preserves reading position. Production browser interaction verification remains pending.

## 2026-12-15 workspace verification and engineering

Added keyboard workspace action search, Activity filters, exact-message search navigation, internal conversation scrolling and local browser timing comparison. Production Edge CDP smoke passed timing and 121-message search journeys. Added local microphone selection and playback interruption with controlled tests. Independent bounded source review and the phase test runner are integrated. Git status, preparation and one-use local commit approval are integrated with real Git fixtures. Associated requirements remain partial.

## 2026-12-15 connected apps, evaluation and Windows capture

The plugin directory passed production Edge lifecycle checks. GitHub repository metadata now requires explicit project consent and cloud-assisted privacy. Local-only changes cancel connector requests and revoke remote-worker credentials and leases. GitHub tests use an injected transport and no live account was accessed.

An owned Windows test window produced a validated, nonblank 695 × 449 PNG at 96 DPI through the native capture path. The probe retained no image. Capture denies unknown display affinity and password or incomplete accessibility trees. Many non-layered windows may be denied. Multi-monitor scaling and model-guided closed-loop interaction remain open.

The opt-in local quality runner scored four synthetic cases using actual Ollama qwen2.5:1.5b and two local retrieval fixtures. This small sample leaves broader quality acceptance open. The complete root regression at d791963 reported 743 passed, 4 skipped and 1 failed during Windows browser-profile cleanup. A test fixture correction and focused rerun are in progress. The current combined connector, capture, worker and evaluation suite passed 27/27.

The corrected browser provenance fixture passed its focused installed-browser rerun. Cleanup remains under investigation. Google Calendar now exposes read-only upcoming events through an explicit consent panel, with a short-lived locally provisioned token and project privacy enforcement. The combined focused suite passed 30/30. No live Google account was accessed.

## 2026-12-15 context projection and cleanup

The Harness now bounds provider execution history while preserving mandatory system and user constraints, tool-call boundaries and the full authoritative transcript. The focused context and Harness suite passed 33/33. Windows browser profile cleanup was made bounded and scoped, and the corrected installed-browser test passed. A new full root regression is running.
# 2026-12-15 architecture, scoped skills and inference

Checkpoints `406ed51`, `0423015`, `3f2e62d` and `f73b2e3` add dependency checks and a public stack inventory, scoped skill selection, project-scoped Windows emergency stop, and bounded inference admission with opt-in native Ollama controls. A live local Ollama probe passed chat, stream, structured output and tool calling. The Windows UI smoke used a controlled native transport. The prompt-boundary changes keep retrieved chat material below system policy and have 31 focused passing tests. The root regression exposed two failures which passed focused reruns after repair. A fresh full regression is running. All affected requirement gates remain partial.

## 2026-12-15 coordinated inference and integration evidence

Added native Ollama context budgeting, opt-in structured tool fallback and optional single-host SQLite inference coordination. The registry shares leases across local text, tools and vision, and closes owned resources on API and daemon shutdown. A controlled-provider integration journey connects memory, cited research, artifact saving and engineering verification across a SQLite restart. All related gates remain partial. Skill editing backend and UI are under browser verification.

## 2026-12-15 model catalog, project skills and semantic knowledge

Added persistent model catalog health and provenance, reviewed project skill creation and editing using native no-replace and revision-checked operations, and optional local semantic knowledge retrieval. Semantic vectors bind to the source generation and model digest; chat and research fuse results and revalidate source hashes. Schema 59 adds the bounded vector index. The product gates remain partial.

## 2026-12-15 reviewed workspace and inventory verification

Skill edits and creation now require a reviewed workspace fingerprint. Native Windows creation provisions the fixed skill directories with handle-relative checks and never replaces an existing file. The model catalog UI displays health and provenance and supports explicit privacy-scoped refresh. The 50-row subsystem inventory now has an executable consistency checker. The full root run had one outdated request fixture, subsequently repaired and verified in focused tests.

## 2026-12-18 semantic memory and research sources

Schema 60 adds scoped local semantic memory with revision and privacy invalidation. Schema 61 adds immutable, hash-bound remote research snapshots with explicit consent, project privacy checks and pinned public HTTPS transport. The Projects workspace manages source consent and deletion. Chat and Research use scoped citations; local-only requests exclude remote snapshots. Live Ollama embedding and the production Edge semantic-memory flow passed. External source fetching has only controlled transport tests. The profiler measured four local qwen2.5:1.5b requests and client resources; GPU and thermal measurements remain open.

## 2026-12-18 search provider integration

Optional SearXNG search is exposed through authenticated project routes and explicit consent. Search leads require separate source-fetch consent before they become citation evidence. Local-only policy and revocation block search. A configured live SearXNG instance remains unavailable.

## Research source comparison

The Projects workspace can compare saved snapshots with date provenance, shared origins, potential numeric and passage disagreements, and hash-bound line previews. The comparison is bounded and does not establish source truth. Production Edge verified the flow with isolated seeded snapshots.

## Remote worker lease renewal

The reference worker now renews leases during bounded processing, cancels on lease loss and reports uncertain completion acknowledgements without resubmission. A cooperative processor must honor cancellation. Real SQLite/API tests cover renewal, revocation and lost acknowledgement.

## 2026-12-18 workspace and execution continuation

Schema 62 records owner decisions on uncertain remote jobs. A retry creates a new job identity, preserves the old one and fences its lease. The Developer workspace exposes explicit review and cancellation. Windows now has a bounded Rust ConPTY host with a read-only xterm display for the restricted Git inspection workflow. The API accepts only validated object IDs. The web workspace adds persistent system, light and dark appearance settings, a local-time Home greeting and links to completed work. Saved-source previews restore keyboard focus on close.

These changes follow the supplied ChatGPT, Codex and Dots breakdown as product guidance. The existing React/Vite, Hono, TypeBox, ElysiaJS, TanStack Query, Radix-style and Rust architecture remains in place. The complete product acceptance contract remains open.

## 2026-12-18 research and local worker continuation

Schema 64 records explicit publication declarations and their provenance on immutable source versions. Comparison adds hash-bound repeated-passage cues and warns about syndication. Project semantic index builds warm the configured local model with synthetic text while retaining identity checks. The live small-corpus evaluation passed without timeouts after two degraded runs. An opt-in worker can use a local Ollama completion model for bounded text summaries. The worker requires cloud-disabled status and rechecks model identity before returning a result. Conversation announcements suppress history navigation and distinguish successive saved turns. See TEST_RESULTS.md for verification boundaries.

## 2026-12-18 packaged worker and TLS gateway

The optional extractive worker has a multi-stage container build, locked build dependencies, a non-root read-only runtime, mounted credential handling and bounded resources. The nginx example limits forwarding to worker POST routes and verifies the native upstream TLS certificate. The local Docker image was built and ran a real synthetic job over verified TLS, then exited after credential revocation. The smoke used an in-memory database and an ephemeral gateway and credentials. External hosting, the nginx runtime, network policy and general remote execution remain open.

## 2026-12-18 engineering review, terminal reliability and workspace loading

The Developer workspace supports selected exact Node test paths and records scoped fingerprints. Selected runs cannot satisfy full-suite verification. Independent review now checks bounded captured TypeScript module contracts alongside security indicators. Terminal cancellation and timeout have a bounded termination watchdog, and uncertain outcomes are recorded without persisting command output. The interface reports uncertainty before suggesting a retry.

Secondary workspace views, plugin settings and native Windows settings load on demand. The production entry chunk measured 773.97 kB before gzip and 219.90 kB after gzip. Monaco remains a large separately loaded chunk. Production Edge verified deferred loading, navigation, selected-test validation, actual independent review and project isolation.

## 2026-12-18 voice interruption

Explicit push-to-talk now offers an opt-in interruption setting. When the browser reports suitable echo cancellation and local detection is available, speech can pause current playback. Otherwise capture immediately pauses playback. The setting defaults off and recording remains explicit and bounded. A production Edge smoke passed with a synthetic stream, including cancellation and track release. Physical microphone, echo cancellation and live speech detection remain unverified.

## 2026-12-18 local image conversion and comparison

Artifacts now offers consented local PNG/JPEG conversion, resizing and exact pixel comparison. Disposable workers decode and re-encode bounded images without retaining source metadata or storing uploads. Comparison requires equal dimensions and can return a grayscale difference image. Both production Edge flows passed with synthetic images. Broader image generation, editing and representative visual quality remain open.

## 2026-12-18 optional local image generation

An opt-in loopback AUTOMATIC1111 adapter generates one bounded PNG. The authenticated project API and Artifacts workspace expose configuration status, explicit prompt consent, cancellation, preview, download and discard. Requests and images are not stored by ECHA. A cancelled client request does not guarantee the upstream service stopped processing. The service must be independently installed and configured.

## 2026-12-18 local image editing

The Artifacts workspace supports opt-in local img2img editing with source selection, bounded settings, explicit consent and ephemeral previews. The API verifies project scope and multipart limits. The adapter decodes and re-encodes the source before passing it to the configured loopback service and strips output metadata. Cancellation stops waiting, while upstream processing may continue.

## 2026-12-18 chart and diagram authoring

Artifacts now supports editable bar and line charts and directed diagrams. Bounded authenticated routes render self-contained SVG with escaped labels and accessible descriptions. The browser provides previews, downloads, cancellation and discard. Text fitting and separate paths for reciprocal edges improve dense output. Crossings can remain in dense diagrams.

## 2026-12-18 camera, screen and video frames

The chat composer offers explicit camera and screen preview with video-only permission requests. Capture stages one PNG for user review and stops tracks on cancellation, closure, scope change and late permission results. Optional FFmpeg extraction accepts bounded MP4 bytes and a timestamp through an authenticated project route. The user previews the extracted frame before adding it to the draft. No source video is persisted by the route.

## 2026-12-18 local dataset profiling

Artifacts profiles consented CSV/TSV files through a project-scoped local API. The bounded parser handles quoted fields, infers types, counts missing and formula-like values, and computes numeric summaries. It never executes formulas or returns cell values. Results clear on project switching.

## 2026-12-18 paused voice and audio work

Uncommitted work adds reviewed voice task creation, separately authorized local-only execution and cancellation, browser-local WAV transcription, and loopback-only provider filtering. Production Edge smokes passed with synthetic audio, transcription and provider fixtures. Live Ollama qwen2.5:1.5b reached verifying with a successful completion tool call. qwen2.5:3b blocked without a tool call. No physical microphone or real speech recognition was verified.

## 2026-12-18 voice, artifact and security recovery

Reviewed spoken tasks can be queued, started with a restricted local model, cancelled and independently verified while chat remains available. Browser-local WAV import and opt-in, 25-second wake-phrase listening are integrated. Wake detection stops capture and prompts the user to start a message. It does not execute commands or rearm automatically.

Chart and diagram PNG downloads use bounded, cancellable worker rendering. Saved artifact revisions can be scanned for recognized credential patterns. New durable activity payloads are redacted and checked before insertion. Existing event history and operational records remain unchanged.

Production Edge smokes passed for voice review, WAV import, wake listening, PNG downloads and saved-revision scanning. Voice and wake smokes used synthetic audio and deterministic transcription. The restricted voice task separately reached verification with live Ollama. Physical microphone and natural duplex acceptance remain open. The full root run had one Windows browser crash-fixture cleanup failure, under investigation.

## 2026-12-18 accessibility and recovery verification

Root regression now passes after Windows Edge handoff and scoped cleanup fixes. Tagged PDF exports include logical headings, paragraphs, lists, tables and code. Chart and diagram previews provide keyboard-accessible text alternatives. An isolated production API benchmark measures startup and long-session response times. Full accessibility and performance acceptance remain open.

## 2026-12-18 workspace, API and release checks

Projects now offers an explicitly selected metadata-only workspace download. It excludes message bodies, artifact content and agent/instruction text. Names and titles can contain personal information. The authenticated API limits each section to 500 rows and reports truncation.

The OpenAPI document now covers visual artifacts, secret scans, workspace metadata, dataset profiles and local video frames. Remote worker results reject recognized credential patterns before persistence. Windows release validation checks launcher dependencies according to the package format.

The production Edge benchmark exercised a 1,000-message conversation and actual wheel input. Full accessibility, hardware and release acceptance remain open.

## 2026-12-18 project decisions, routing and API contracts

Projects now links to exact personal-agent profiles, recent tasks and pending decisions. The model settings panel stores a revisioned project preference in schema 65. Explicit selections stay pinned, while saved preferences allow capability-aware fallback. Project privacy remains independently enforced.

OpenAPI now includes image, research, workspace inspection and connected-app contracts. Ollama discovery and request dispatch check locality, including cloud aliases and remote metadata. Unknown capabilities permit text chat only. The bounded catalog check examines at most 32 models, prioritizing operator declarations. Locality depends on the server reporting truthful metadata and cannot be atomic with inference.

Production Edge verified project agent/task navigation, model preference persistence and reset, and the pending-decision review journey. Model preference and decision browser tests use deterministic provider fixtures. Actual loopback Ollama chat, streaming, structured output, tool calling and embeddings passed. Full release acceptance remains open.

## 2026-12-19 project controls and research evidence

Implemented revisioned project permissions and execution limits, capability-aware local routing, project navigation, and workspace search for tasks and saved memories. Home can start a local-only task and request cancellation. The research comparison can audit a quoted passage against a project-scoped source version. Added a synthetic, judged memory retrieval evaluation. Zustand holds navigation state and TanStack Query holds server state.

The installed-browser root suite passed 45/45. The remaining root suite passed 1,044/1,050 with six skips. Web tests passed 411/411 before the final command-palette navigation repair, which passed the production Edge search smoke and focused tests. Home, cancellation and project execution budget smokes passed with controlled provider responses. Both production builds and typechecks passed. A new isolated Windows package is being verified.

All affected requirements remain partial. The full DELIVERABLE acceptance gate remains open.


The schema 67 Windows inventory and installed runtime smoke passed. The package predates the final memory collection contract and quote whitespace validation. The isolated install/rollback/uninstall check is recorded separately.


## 2026-12-19 workspace reopening and metadata

Project settings, conversations, artifacts, memories, agents, tasks and indexed sources were verified across a SQLite restart with two isolated projects. The selected workspace metadata export now includes tasks, active memories, indexed source metadata, project settings and activity history. It excludes content bodies and remains bounded and redacted. Production Edge verified the selected download through the authenticated API. REQ-072 remains partial.


## 2026-12-19 project repository binding

Schema 68 adds revisioned, project-scoped Git root bindings. The authenticated API verifies the authorized root and directory identity on each explicit task run. Projects manages the connection and Tasks offers an explicit run action. Metadata export includes the public connection state. REQ-072 remains partial.


## 2026-12-19 project conversation files

Projects now lists saved conversation attachment metadata with bounded pagination, active and archived lifecycle, exact message navigation and a bounded preview for unbound uploads. The authenticated API excludes temporary/deleted conversations and expired unbound uploads. Workspace metadata export includes the selected attachment metadata. REQ-072 remains partial.


## 2026-12-19 archived file navigation

Archived conversation file links now open bounded, lifecycle-scoped message windows and support forward pagination. Project file lists refresh on return to Projects. REQ-072 remains partial.


## 2026-12-19 portable project export

The project JSON export now includes personal agent profiles, task relationships, project settings, attachment metadata, project activity summaries and integrity-checked artifact versions. Projects explains the included data and exclusions. REQ-072 remains partial.


## 2026-12-19 project provenance and automation export

Portable project exports include scoped schedule and trigger configuration, occurrence and trigger-fire summaries, conversation branch links, citation provenance, feedback and ordered attachment links. Background grants and operational request keys remain excluded. REQ-072 remains partial.


## 2026-12-19 voice and personal workspace navigation

The local voice recorder displays an accessible input level meter. Activity searches loaded user-facing summaries and task names. Tasks retains selected details outside filters, supports clearing filters and moves focus to the selected heading. The expanded export disclosure identifies its provenance fields. The installed-runtime smoke now checks SQLite persistence across restart.


## 2026-12-19 skill API contracts

The gateway OpenAPI now publishes the project skill catalog and authoring workspace and source routes. Runtime validation and documentation share request schemas. REQ-092 remains partial.


## 2026-12-19 workspace navigation and provider resilience

Connected Apps now links to labelled sections and filters plugin access status. Memory offers type and retention filters, exact semantic-result navigation and reset. Inbox prioritizes decisions and supports search and status filters. The provider registry respects longer Retry-After hints and permits authorized fallback. REQ-010, REQ-072 and REQ-092 remain partial.


## 2026-12-19 memory contracts and task cancellation

Memory CRUD and retrieval use shared OpenAPI schemas and authenticated scoped validation. Sensitive responses prohibit caching. Task cancellation now requires an inline confirmation with keyboard focus restoration. Projects layout allows nested content to shrink and wrap on narrow screens.


## 2026-12-19 contracts, retrieval and release verification

Plugin lifecycle contracts now describe authenticated project routes. Memory schema dependencies were separated to preserve pure domain boundaries. Research ranks distinct content versions and retains the selected source provenance. The Windows package inventory and isolated runtime restart passed for the package built before the latest changes.


## 2026-12-19 CLI and workspace verification

The CLI supports project and task inspection, guarded task actions, conversation listing, branching, resumption and local-only streaming. The package exposes a CLI command. The Home review action meets the mobile touch target. The production workspace smoke now handles scroll positioning and the terminal outcome label correctly.

## 2026-12-19 release lifecycle, citation evidence and worker recovery

Install and rollback now share the running server's data mutex, with canonical path handling. Windows fixture tests verified locked install, rollback, token rotation and uninstall. Release format 4 requires the CLI entry point and client in both inventory verifiers. A new Windows package passed inventory and isolated runtime, CLI and SQLite restart smoke.

Research audits distinguish complete cited-line correspondence from claims needing review. The interface explains that a literal match cannot establish factual accuracy. Remote workers retry transient claim failures with cancellable backoff while retaining lease fencing and never retrying uncertain completion.

## 2026-12-19 scoped repository guidance

The native workspace tool can discover applicable AGENTS.md files from the root through a target file's directory. The harness exposes it for local-only execution and specialist roles with workspace read access. Discovery is bounded, rejects unsafe paths and likely secrets, and rechecks content hashes. Guidance remains untrusted and is available on demand.

## 2026-12-19 conversation drafts and new chat

The chat header and command palette can open a blank conversation without creating an empty server record. Drafts are scoped to project and conversation in memory, restored on navigation, and cleared on disconnect. Temporary drafts are cleared when leaving the temporary conversation. The citation audit and draft workflows now have focused production CDP coverage.

## 2026-12-19 context performance, Git safety and microphone recovery

Context projection tracks byte deltas and combines adjacent compacted tool exchanges with provenance when needed. Git status retains staged gitlink changes and the locked index check includes submodules. Push-to-talk offers actionable microphone recovery, device refresh and selection fallback.

## 2026-12-19 stable workspace verification

Independent verification now repeats bounded source snapshots, checks shared file agreement and rejects observed concurrent changes. Three focused tests and root typechecking passed. Filesystem traversal is non-atomic and subsequent edits remain possible.

## 2026-12-19 message copy, review and model contracts

Added accessible message copy with a selected manual fallback, bounded TypeScript syntax and local type review findings, and shared authenticated model, vision and Codex status API contracts. The production browser verified copy and microphone recovery. All relevant requirements remain partial.

## 2026-12-19 runtime status and independent review

Browser and Windows UI Automation status responses now share strict runtime and OpenAPI schemas. Independent workspace review checks source fingerprints after analysis and returns a conflict when observed inputs change. The independent review route now publishes and validates its response.

## 2026-12-19 keyboard navigation, research and daemon contracts

Added a keyboard skip link with a focus target for workspace and settings. Research mode now links to the real project source manager and focuses its heading. Voice and media controls load on demand, and closed capture panels unmount their controls. Background daemon status and updates use shared validated contracts. Independent security review recognizes additional bounded TLS, dynamic-code and shell indicators.


## 2026-12-19 workspace contracts and activity focus

Workspace browser, validation, build, isolated test, Git approval and project event APIs now use shared TypeBox contracts and published OpenAPI schemas. Workspace operations validate results before recording evidence. Query and no-body handling reject ambiguous input. Activity and Inbox return keyboard focus to their search fields when filters clear.

Production CDP passed research navigation, skip link, voice recovery, message copy, lazy media controls and filter focus. The Windows package built and passed inventory and installed runtime smoke with 10,421 files and seven SBOMs. It predates the latest contract and focus changes.


## 2026-12-19 API and Activity recovery

Artifact CRUD and patch approval APIs publish shared contracts. Follow-up task creation validates its input and returns the shared task schema. Activity live updates now offer a keyboard-accessible explicit retry after terminal access errors.

## 2026-12-19 recovery, milestones and review

Repaired Windows browser and temporary Git fixture cleanup. Added bounded document and image contracts, complete mounted-route inventory, project SSE replay and deduplication checks, accessible Home question navigation and dismissal confirmation. Implemented revisioned plan milestones with bounded evidence fingerprints and independent TypeScript comparison review. The stable-source full regression is running. See TEST_RESULTS.md and QUEUE.md for verification and continuation.


## 2026-12-19 integrated milestone and workspace verification

The Harness now uses lease-fenced transactional claims for its serial plan steps. Batch selection and rollback are tested, with parallel dispatch still gated on isolated per-step execution. Revisioned milestones, bounded independent TypeScript review and document/image contracts are integrated.

Home and Projects navigate to the exact Inbox question. Home activity uses Motion with reduced-motion preferences. Production Edge CDP checked the milestone, question and reconnect flows using deterministic adapters. TanStack Virtual, Zustand and Motion are installed alongside the existing React, Tailwind, Radix, TanStack Query, Hono, ElysiaJS and TypeBox stack.


The Windows package built and passed inventory and installed-runtime checks. The package predates the final lazy Home animation adjustment. Ollama passed live chat, streaming, structured output and tool calls. FreeLLMAPI completed live inference. OmniRoute authenticated discovery returned HTTP 200 while the registry probe reported unavailable.


## 2026-12-19 step state and activity history

Integrated per-step execution state into the serial Harness and bounded OmniRoute catalog discovery separately. Corrected the activity timeline's cached-event merge so history pagination exposes new rows. Production CDP verified keyboard focus after loading older activity. Project changes remount Activity and Inbox, and retry captures focus.

## 2026-12-19 execution and interaction follow-up

Step deadlines now have independent cancellation and cleanup. Blocked tasks publish matching events. Provider catalog deadlines are configurable, and semantic search retains distinct content before applying the result limit. Activity and task filters restore keyboard focus in the production interface. Windows terminal termination waits for the tree-kill helper within the watchdog. See TEST_RESULTS.md for checks and the Windows cleanup failure found in the earlier full run.

The full regression is running in .data/root-cleanup-retest.log. Continue REQ-018 independent dispatch and the remaining acceptance gates. Keep existing evidence screenshots unstaged.

## 2026-12-19 integrated parallel read-only plans

Explicitly designated local workspace steps can execute concurrently with independent transcripts, budgets, cancellation and lease-fenced batch completion. The plan editor exposes the designation and disables incompatible tool checks. The native executor permits bounded workspace list, search and read tools, rechecks file hashes and rejects forged writes. The default local inference admission remains one request, with an operator-controlled limit of 1–4. Serial and effectful work remains on the existing path.

The full root regression before the final parallel integration passed 45 browser tests and 1,142 other tests with six skipped. Focused integration passed 66/66 before the final follow-up tests. Web passed 468/468, both builds and typechecks passed, and production Edge verified keyboard selection and persistence of the parallel designation. A live local-model plan probe is in progress. Physical microphone behavior remains unverified; platform-fake tests verify immediate Stop and bounded cleanup.

The live local Ollama plan probe passed with both read-only steps complete and the task awaiting independent verification. Scripted integration separately verified concurrent requests and a denied write. The default local inference lane remains serialized.

## 2026-12-19 recovery and interaction checkpoint

Schema 70 records bounded completed-step reports and workspace-bound hashes. Explicit plan reuse preserves them and the Harness rereads files before resuming. Research skips stale top-ranked sources using a bounded reserve. Home announces new safe activity labels and names navigation actions. Capture stops when the page is hidden or exits. CDP smoke now cleans its exact browser profile after launcher exit.

The first full regression failed under resource pressure and exposed migration and context-test issues. Scoped cleanup stopped 63 orphaned ECHA smoke-browser roots. After repairs, the full root run passed 45 browser tests and 1,167 other tests with six skips. The web suite passed 470 tests before the final Home announcement change, followed by focused UI tests and a production Edge personal-workspace journey. Root and web builds and typechecks passed. Physical capture and screen-reader acceptance remain open.

## 2026-12-19 package checkpoint

Source checkpoint 448427c produced the verified Windows package. The source and package evidence are recorded in TEST_RESULTS.md. Continue the queue for workspace verification and remote worker recovery.

## 2026-12-19 recovery, diagnostics and activity checkpoint

Checkpoint e772464 hardens workspace evidence, artifact ancestry, worker lease handling, provider cooldowns, citation normalization and project event replay. Local diagnostics now support authenticated per-trace inspection and export. Inbox navigation reveals a requested question and restores focus after clearing conflicting filters. Secondary diagnostics UI loads on demand.

The root regression passed 45 browser tests and 1,184 other tests with six skips. The web regression passed 478 tests. Production Edge verified diagnostics and Inbox flows with a deterministic local model adapter. Root and web typechecks and builds passed. Full acceptance remains open.

## 2026-12-19 source membership checkpoint

Checkpoint 2f2c373 rejects files added or removed between build and test snapshots. Five focused tests and root typecheck passed. The full root regression predates this small change. The verified Windows package predates this checkpoint.

## 2026-12-19 recovery and interaction checkpoint

Checkpoint eb00213 includes recovery schema validation, artifact text fidelity, research normalization, evaluation comparison validation, lazy workspace panels, repeated Home announcements and project instruction conflict recovery. Root and web regressions, builds, production Edge workspace verification, the synthetic UI performance benchmark and the Windows package smoke passed. Citation quote boundary verification follows in d223459. All phase gates remain partial.

Checkpoint f052ff3 retains task-review drafts across task selection and safely handles late submissions. Root regression, web regression, builds and production Edge workspace verification passed. The release package at eb00213 predates the latest source.

Checkpoint 1b96fd1 fences semantic query vectors against concurrent model-index replacement. The release command now supplies pnpm execution context. A package from the stable source checkpoint is being verified.

Checkpoint 60a59fb handles a skipped local date in notification quiet hours. The focused schedule, event trigger and quiet-hours suite passed 28 tests and root typecheck. Knowledge source relinking and semantic-index concurrency were verified in the preceding checkpoints.

Checkpoint 1e03a04 integrates opt-in encrypted task-review recovery with authentication and explicit clearing. Web 493/493 and production Edge reload and clear checks passed. Full release acceptance remains open.

Checkpoints 847c48e, c47ea3b and 03211a4 address source identity, release evidence validation and workspace recovery. Full root and web regressions passed on the stated source revisions. Browser checks covered citation review and Inbox failure focus.

## 2026-12-19 cited reports, recovery and evaluation

Source checkpoints d90cbd2, 1ecb1fb, b0f67d5, 814b5de, 438beb1, 5806ae3 and 1c5916f add reviewed multi-source Markdown reports, Home and Memory draft recovery, local quality comparison, notification receipt reconciliation and citation keyboard navigation. Production Edge passed the Home, report, Memory and citation-preview flows using controlled source/task fixtures. All requirements remain partial until their full gates pass.

## 2026-12-19 durable research and Git review

Source checkpoint 262f6fd adds project-scoped durable research drafts, idempotent create retries, revision-fenced updates, explicit finalization and hash-bound receipts. The production Edge journey tested a deliberately lost create response, conflict recovery, final download and deletion. Source checkpoint 94a1be9 adds Git review snapshot revalidation against HEAD and file content. Filesystem and Git observations remain non-atomic. All gates remain partial.

## 2026-12-19 worker, voice and installer checkpoint

09f13a2 fixes the production theme script route. 1a3c269 adds authenticated, durable remote completion receipts and exact acknowledgment retry without processing replay. 905f228 adds managed Windows install and reviewed voice-task browser smoke coverage. All requirement gates remain partial.

## 2026-12-19 integrated workspace checkpoint

6e4dd96 integrates opt-in knowledge refresh, independent source review gates and Activity decisions. 9d6da6b adds local spoken-turn capture and accessible research confirmations. Full root and web regressions passed within the scopes recorded in TEST_RESULTS.md. Production browser checks passed for knowledge refresh, Activity decisions, spoken turns and report confirmation recovery. All 104 requirement gates and 19 phase gates remain partial.

## 2026-12-19 research and distributed recovery

3495238 adds the scoped memory holdout and independent review browser smoke. aaa9c45 enforces readable source context for research review. c3e546d adds durable remote cancellation receipts, queue retry-key recovery and ordinary-chat authentication fallback. All requirement and phase gates remain partial.

## 2026-12-19 wake follow-up

bdbd4c2 adds a foreground, explicitly consented one-turn local follow-up. It stops capture and places a transcript in the current draft for review. Physical and live browser wake recognition remain open.

## 2026-12-19 terminal, notification and engineering recovery

8e5790f records terminal shutdown causes and a guarded Windows Notepad probe. fc650db validates remote worker protocol responses and private data boundaries. 0de9909 requires actual executed tests for isolated engineering verification. fe9ce8a adds managed local notification receipt cleanup and idempotent quick-task recovery. Full acceptance remains partial.

## 2026-12-19 latest work

abe44c9 adds live semantic-memory evaluation and cancellable Codex snapshots. The production notification cleanup journey and Windows managed package were verified within the scopes in TEST_RESULTS.md. Full acceptance remains open.

## 2026-12-19 chat, research and voice follow-up

- 4a83017 scopes assistant history to an exact saved conversation suffix and rechecks it after asynchronous retrieval. Both chat routes and focused boundary tests passed. Persistence does not establish model authorship.
- 59efe60 distinguishes restricted research sources from unavailable sources without reading response bodies. Eight source and five web tests passed with controlled transports.
- 8a0dd25 scales the local voice anti-alias filter with device sample rate. Forty-four focused voice tests passed with synthetic signals. Physical audio remains unverified.
- eb3115f retains Home task drafts per project during navigation, guards late responses after disconnect, and shows authenticated gateway connection state. Focused web tests and typecheck passed. Production browser draft verification is in progress.

## 2026-12-19 Activity and engineering follow-up

- 4456364 verifies Home draft lifecycle in production Chrome with real task creation and a held response. The full web suite passed 538/538 before later changes.
- a2e0147 adds read-only Git commit uncertainty inspection. Three real Git tests and three UI helper tests passed. A candidate matching HEAD does not establish that the earlier operation completed.
- ad3d57f, 051d4ef, c0b76c4 and c966d28 add Activity current-work summaries, pending Inbox counts, project-scoped agent presence and explicit loading/error states. Focused tests and typechecks passed.
- 7f5e5bc revalidates nested AGENTS.md presence and ancestor directories during discovery. Five focused tests passed including the native tool integration. Filesystem traversal remains non-atomic.
- 9f4ddea corrects singular accessible Inbox count text. Production browser verification is being repeated for this text.

## 2026-12-19 research, voice and worker follow-up

- 9078a1b prioritizes current Home work and labels stale running states. Seventeen focused Home and Activity tests and web typechecking passed.
- bfbcd3c fixes the console-less Windows PowerShell launcher and adds isolated native WebView2 startup smoke. Release-bfbcd3c passed 10,463-file inventory and seven SBOM checks, with manifest SHA-256 2063f626238d403290070462cb72972990116effc08eca94f360e5fb3d2d040d. The managed smoke passed with the debug shell and installed package on this host. Concurrent source changes during the build prevent exact commit equivalence. Release-shell smoke is being checked separately.
- 661bce2 bounds cancellation of stalled distributed worker transports. Sixteen focused tests and root typechecking passed with non-cooperative transport fixtures. An adapter's underlying computation cannot be forcibly stopped.
- 4de466a clears transferred and resampled voice PCM at the worker boundary. Twelve focused tests and web typechecking passed. Abrupt worker termination relies on browser memory release. Physical audio remains unverified.
- 8df7839 and 6bd1dbd add local research objective planning and editable query suggestions. External search still requires separate consent and cloud-assisted privacy. Three API/planning tests and seven web tests passed, along with both typechecks. Production browser verification is in progress.
- f051066 quarantines unsafe legacy remote-job inputs before claim, redacts listing data, and blocks retry. Eighteen focused worker tests and root typechecking passed. Full regression is running in .data/root-research-followup.log and .data/web-research-followup.log.

## 2026-12-19 incremental knowledge and verified runtime follow-up

- c5636bb reuses valid semantic vectors for unchanged content and exact model identity within a SQLite snapshot. Changed content, model retags and malformed vectors are re-embedded. Thirteen focused semantic tests passed. 606e4c0 verified the incremental build with real local nomic-embed-text:latest inference and search.
- 6284a91 passed production direct-CDP research planning with an isolated search fixture and zero remote search requests. The managed Windows release executable also passed isolated WebView2 startup, DPAPI unlock and Developer navigation.
- a17186d bounds stalled local speech synthesis and clears invalid returned audio. Nine focused voice tests passed. 71b11fe invalidates old search and source previews on actual index mutation events, with focused tests and web typechecking. Browser verification is in progress.
## 2026-12-19 privacy, MCP and memory recovery

- b21ae7a atomically revokes remote credentials and quarantines jobs with project privacy changes. Eleven focused privacy, worker and Git tests passed with root typechecking.
- eee40f4 fences semantic memory operations to saved revisions. Focused memory tests and web typechecking passed.
- b07b085 exposes allowlisted MCP resources and prompts through the authenticated project API and Connected apps. Real subprocess and loopback HTTP tests passed, along with focused UI tests and both typechecks. Text content requires explicit inspection and is never automatically added to a conversation.
- A clean 96f4a11 worktree produced a Windows package with 10,464 files and seven SBOMs. Inventory verification and isolated managed native WebView2 startup, DPAPI unlock and Developer navigation passed. The temporary build worktree was removed after confirming its clean state.

## 2026-12-19 MCP and memory follow-up

- b389e85 fences lexical memory reads across project changes, mutations and events, and reports exact active project totals independently of the 50-row list limit. Six backend and five web focused tests passed with both typechecks.
- 13db8c0 adds bounded MCP tool pagination, published content contracts and privacy cancellation for in-flight remote MCP requests. Twenty-two focused MCP and worker tests passed.
- 2db5fab adds production direct-CDP checks for semantic memory correction/deletion races and MCP content inspection. Both passed with isolated local protocol fixtures. The MCP check uses a real loopback HTTP server and the real ECHA API and browser. The semantic fixture does not measure model quality.

## 2026-12-19 verified research, voice and engineering follow-up

- 42bb97e adds multi-query research with explicit consent, bounded concurrency and source provenance. Focused API and web tests, typechecks and production CDP with a loopback search fixture passed.
- 8a8036a repairs ConPTY shutdown by requesting a protocol exit receipt. The real Windows Git SHA-1/SHA-256 test passed. The remote completion regression now checks permanent credential revocation after privacy restriction.
- 9d6fd57 bounds voice turns and releases speech resources on visibility, navigation and scope changes. Fifteen focused tests and production CDP with a controlled speech worker passed.
- 7da840c adds opt-in, project-scoped MCP resources and prompts. Six real SDK interoperability tests passed over stdio and loopback HTTP.
- 8cc91e0 adds explicit camera/screen capture review. Production Edge smoke used synthetic streams and verified review, discard and cleanup.
- e8413c0 fences knowledge search and engineering verification against changed inputs. Focused tests, typecheck and production Edge knowledge smoke passed. Docker-dependent tests remain skipped.
- 58bfd66 adds transactional SQLite FTS memory retrieval, schema 78 migration, project filtering and bounded ranking. Migration, deletion, isolation and older-memory tests passed.
- 243e0b7 adds local video preview and explicit timestamp-bound consent. Production Edge smoke passed with a generated H.264 file and real FFmpeg extraction.
- ab0722c adds the explicit live provider capability probe. Ollama and FreeLLMAPI passed chat, streaming, structured output and tools. OmniRoute discovery passed, but inference returned HTTP 429 and the circuit opened.

## 2026-12-19 branch, memory and remote activity checkpoints

- 1264c6d binds Git approval to the exact branch and displays it in the Developer workspace. Real Git tests and both typechecks passed.
- 3103c79 verifies older indexed memory recall through production chat using a loopback provider fixture. Foreign and unrelated notes were excluded.
- f40497c and 3802358 expose remote lifecycle metadata in Activity and record review transitions without including job text or credentials. Fifteen focused worker tests passed.
- 18a04ab adds local image comparison review before consent. Two focused tests and web typechecking passed. Browser verification is underway.
- bf8ed4c updates the cross-capability integration test to assert matching retrieval and no unrelated fallback. Six focused tests passed.

## 2026-12-19 engineering, voice, research and distributed checkpoints

- a2331b7 adds consented source rechecks with immutable snapshots. 4 focused tests and production CDP with a local source fixture passed.
- 4d6426b and 518b448 fence asynchronous terminal startup and bind shared TSX content to build/test evidence. Real native capture and terminal tests passed. Five Docker tests were skipped.
- 366aa8c reconciles expired remote leases in the background. ea83cdf bounds gateway admission using transport peer addresses. Real TLS tests passed.
- 6664249 adds local WAV preview, pinned voice request boundaries, terminal admission across projects, and source provenance in research exports and review. Focused tests and production CDP passed. The voice CDP runs used real local Whisper and Kokoro with test audio, without external uploads.
- a49da88 verifies all 12 local speech model assets against pinned SHA-256 digests before serving. Production voice smoke passed after this change. f2cbb39 keeps the smoke page foregrounded.
- 07e363c honors bounded retry hints and jitter in remote worker polling. Fifteen focused worker tests passed.
- The clean 2a4a2a5 Windows package passed inventory and managed install/runtime/CLI/uninstall smoke on this host. Signing and clean-machine acceptance remain open.

## 2026-12-19 recovery and resilience checkpoint

- dd23c50 repairs transient CDP frame snapshots with bounded read-only retries. The installed-browser suite subsequently passed 45/45.
- 9285e6e exposes hash-bound research quotation context in review and export. Focused API and web tests and production CDP passed with controlled source fixtures.
- e86235a adds explicit local speech section selection for long answers. Production CDP verified section navigation, real Kokoro synthesis and discard. Web regression passed 590/590.
- 3e0bba9 defers overdue personal notifications through the current local quiet window after downtime. SQLite tests cover rollback, timezone and idempotency.
- 4690400 keeps remote workers polling after failed or uncertain jobs. Real Hono and SQLite integration tests verify subsequent jobs and no duplicate processing. Root typecheck passed.
- The clean 99678ba Windows release passed inventory verification and managed lifecycle smoke on this host. A clean 4690400 release build is underway.

## 2026-12-19 independent review and recovery follow-up

- 8009cee rejects source membership changes between independent-review snapshots. 447c47c blocks syntax errors from being waived. 807129c adds syntax checking for captured JavaScript. Fifteen focused tests and typechecking passed.
- 5910ca4 bounds cancellation of stalled local Ollama transports and streams in distributed workers. Fourteen focused tests passed.
- 0f91bbf exposes publisher metadata changes on research recheck. Eleven backend tests and both typechecks passed. Production CDP verified consent and the warning with a controlled response.
- 477bbc9 adds ephemeral voice turn latency details. Production CDP passed with real local Whisper and a synthetic microphone. Thirty-six focused tests passed.
- c4c28e8 diversifies research results across query facets. Ten focused tests passed, including real SQLite retrieval.
- 6776499 and 8aad409 replace a timing-sensitive coordination test with an acquisition barrier and drain outstanding requests. Five repeated agent runs passed 60 test executions, followed by six focused tests after separating the test file.

## 2026-12-20 personal workspace and provider declarations

f286d79 adds operator-declared exact-model capabilities for OmniRoute and FreeLLMAPI, with local-only filtering preserved. 93bdee9 adds bounded local CSV/TSV preview before profiling consent. e8f174f organizes the seven requested workspace links, personal-agent presence and tools into separate navigation groups and exposes recorded task updates on Home. Production Edge CDP verified navigation, project isolation, responsive navigation and the scoped Inbox count. Dataset preview CDP verified no upload before consent and one real local profiling request after consent. These are partial slices of REQ-011/012, 036 and 066/072/074. The supplied technical breakdown remains aligned to the existing React/Vite, Hono/Elysia, TypeBox, TanStack, SQLite and Rust architecture.

## 2026-12-20 follow-up

542c1a7 falls back from bounded admission failures for eligible chat, streaming and tool routes, while preserving explicit selections, cancellation and local-only privacy. 9117b26 links Home activity to task context and provides access to the full current-work list. The earlier full root regression passed 45 browser and 1385 other tests with 9 skips. Focused follow-up tests passed. A clean Windows release from 9117b26 is building in an isolated worktree.


## 2026-12-20 provenance and recovery checkpoint

8e16460 records successful model routes with content-bound receipts, safe never-dispatched outbox recovery and bounded MCP progress. b6ef1bd preserves the legacy stream result when provenance is absent. 4a83da1 stops distributed polling if an aborted processor does not settle within 500 ms. 410b051 selects the wake and follow-up microphone with explicit device-removal handling. MCP resource subscriptions are in progress.


## 2026-12-20 worker and voice recovery

bbf48d7 isolates opt-in remote Ollama jobs in disposable worker threads with bounded termination. 5b83298 updates daemon crash fixtures to record dispatch before expecting uncertainty. ea4841a adds explicit local speaker routing and a production wake-device smoke. The smoke uses synthetic devices. MCP resource subscriptions and task diagnostics are in progress.

## 2026-12-20 gateway, privacy, voice and mobile search checkpoint

Source checkpoint 55bf97b includes gateway contract coverage, scoped MCP server requests and cancellation, credential-field redaction, historical knowledge privacy revalidation, coordinated WAV preview and speech timing, and mobile workspace search. All affected requirements remain partial. The complete product and release gates remain open.

Root regression at c7844ba exited 0 with 45 browser and 1,439 other tests passed, nine skipped. The later historical privacy slice passed two focused tests and root typecheck. Web regression passed 619 tests before the mobile search change. Web typecheck and production build passed after that change. Production Edge verified mobile search focus restoration and task navigation, WAV preview interruption on denied microphone capture, and selected speaker removal using controlled devices. Physical audio remains unverified.

The clean 55bf97b Windows release is building in an isolated worktree. The next action is to collect its build, inventory and managed lifecycle results, then continue the outstanding research, engineering, voice, distributed execution and release gates.

## 2026-12-20 research, release and accessibility checkpoint

Source through 5110d05 includes origin-diverse deep search, whole-token saved-source ranking, developer filename privacy, Windows installer manifest identity checks, dark focus contrast, mobile search and exact task focus, and partial search failure status. All affected requirements remain partial.

Production Edge verified mobile workspace navigation, exact task search focus, and dark focus styling. The dark focus smoke forces the focus-visible pseudo-state to inspect rendered styling. Physical assistive technology remains unverified. The 1fc3fde Windows package passed inventory and managed lifecycle on this host. A full root regression at that source is running. The acceptance checker reports 104 partial requirements, 19 unverified phases and releaseReady false.

## 2026-12-20 activity, scheduling, recovery and voice checkpoint

Source checkpoints through 74b6c17 bound project event streams and dispose them on shutdown, honor bounded server retry delays, improve multi-term memory ranking, prevent paused schedules from starving eligible work, flag identical research snapshots, verify packaged database schema identity, configure spoken-turn pauses and release failed remote jobs to human review. All affected gates remain partial.

The isolated 1fc3fde root regression passed 45 browser and 1,444 other tests, with 9 skipped. Production Edge search recovery passed using controlled HTTP failures. The 851d811 web regression passed 627/627. The clean Windows build is running from that source; the root regression at e1e262f is also running. Physical audio, full distributed deployment and publisher-signed clean-machine installation remain unverified.
# 2026-12-20 engineering review and release inventory checkpoint

Checkpoint `7deb5a0` binds engineering approvals to individual proposals, exposes pending and approved decisions after restart, and blocks independent task completion while a proposal is unresolved. The interface permits explicit rejection and shows approval expiry. The scoped native patch tool retains project guidance when opening its workspace capability.

Checkpoint `baf437c` bounds release inventory and installer manifest sizes. The full Windows installer fixture and two focused release tests passed. The engineering review passed 23 focused tests, web typechecking and 631 web tests, a production build, and direct Edge navigation checks. The Markdown browser-only stylesheet wrapper restores Node test compatibility. The full root regression at `269239f` exposed two failures; the subsequent focused run passed after repairs.

The navigation preload experiment was removed after a four-run comparison failed to demonstrate a first-navigation benefit. Benchmark measurements and limitations are in `docs/LAZY_WORKSPACE_BENCHMARK.md`. All affected requirement gates remain partial. In-progress native write recovery and a runtime version release policy are being implemented separately.

## 2026-12-20 task review and research checkpoint

The 7deb5a0 full root regression passed 45 browser and 1471 other tests with 9 skips. Checkpoints 6f26367 and 7c68db6 implement and verify native interrupted-write recovery. 29f38ed adds task-scoped paginated proposal review and 78a313e verifies the flow with 120 native proposals in Edge. 0bb52c8 normalizes conventional research host aliases. The 29f38ed clean Windows build is running. All affected requirements remain partial.

## 2026-12-20 release, follow-up and research selection

The clean 29f38ed Windows package passed inventory and managed lifecycle on this host. dc70cd9 fixes microphone cancellation during decoding. 77306eb enforces AMD64 PE32+ checks in the verifier and installer. 9911180 and e9a81fa add scoped follow-up eligibility and recovery. 9ccfd89 and e124c11 add explicit hash-bound research source selection. Focused tests and typechecks passed. Full web regression passed 642 tests. Full root regression and isolated production browser checks are underway. All affected requirements remain partial.
# 2026-12-20 integrated workspace and Windows controls

Source checkpoint `881b829` connects serial file-hash acceptance, semantic workspace search, Activity artifact navigation, a resizable Developer task rail and reviewed native checkbox/radio actions. The pasted ChatGPT, Codex and Dots blueprint remains aligned with the existing Hono, ElysiaJS, TypeBox, React, TanStack Query, Radix, Tailwind, Zustand, Motion, SQLite and Rust stack. The project owns its execution and approval boundaries.

Production Edge smoke passed for search, file evidence, resizing and artifact navigation. The search smoke used a synthetic local embedding endpoint. Native UIA passed on an owned WinForms window. Web regression passed 653 tests. The installer fixture passed after fixing repeated-install state serialization. Full root regression and a fresh Windows release lifecycle are running. All affected requirement gates remain partial.
