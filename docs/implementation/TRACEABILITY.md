# Requirement traceability

## 2026-12-21 live agent and failure recovery evidence

| Requirement | Evidence | Status |
|---|---|---|
| 048 / 050 / 052 / 053 | `09bc784`, `fb67a77`, `43afb74` provide bounded test failure diagnostics, including assertion values, and recover invalid selections before dispatch. `10f0cfd` adds a live local agent probe; Qwen 2.5 3B reached independent verification with a real full-suite Docker receipt on an authored fixture. | Partial |
| 078 / 079 / 083 / 086 | `9fadc9c` and `b6f8f97` exercise real local TLS worker lost acknowledgments, crash, natural lease expiry, credential revocation and reviewed replacement. | Partial |
| 059 / 060 / 062 | `4481c7f` stops wake capture when device identity changes or cannot be verified. Edge smoke used synthetic devices; physical device verification remains open. | Partial |
| 095 | `53fe4f0` adds a sequenced missing-file recovery evaluation. The live local Qwen 2.5 1.5B case scored 0/1. Controlled scoring tests passed. | Partial |

## 2026-12-21 diagnostics, voice and worker follow-up

| Requirement | Evidence | Status |
|---|---|---|
| 048 / 052 / 053 / 071 | `aa881ac`, `d548e29`, `f08e99d`, `f1d8832` add bounded control-flow and nullability findings to native independent review. `b673fae` supports exact selected diagnostic tests while requiring full-suite evidence for completion. | Partial |
| 020 / 021 / 075 | `291e067` checks task-plan dependency cycles and invalidates stale reuse in the editor. Production Edge verified a saved change against the real API. | Partial |
| 059 / 061 | `0dd1286` resumes prepared local speech without regenerating audio. Edge verified local Kokoro playback state. Physical speaker output remains unverified. | Partial |
| 078 / 079 / 083 / 086 | `3296c51` verifies text-summary and numeric-stats in hardened worker containers over local TLS, including credential revocation. Public deployment remains open. | Partial |
| 095 | `1188d44` flags client CPU and peak RSS regressions exceeding relative and absolute thresholds. Live model quality remains a separate gate. | Partial |

## 2026-12-21 isolated execution and review follow-up

| Requirement | Evidence | Status |
|---|---|---|
| 035 / 037 | `a703547` flags opposing explicit claims and blocks finalization; `14f0052` exposes shared-host and identical-content observations in report UI, API and Markdown. Semantic conflicts and publisher independence require further review. | Partial |
| 048 / 050 / 052 / 053 / 071 / 075 | `435451d` requires a current complete isolated test result and respects project execution permissions. `2c6cd92` verifies the consent UI with real Docker and a deterministic model adapter. `f70bdad` reports unresolved explicit relative source imports through the native review worker. | Partial |
| 078 / 079 / 083 / 086 / 097 | `5e1c356` verifies TLS worker isolation, abandonment and revocation through nginx. `d503514` fixes and tests the fresh image dependency closure and verifies the newly built image against the local TLS gateway. Public deployment remains unverified. | Partial |

## 2026-12-21 isolated engineering and release evidence

| Requirement | Evidence | Status |
|---|---|---|
| 048 / 050 / 051 / 052 / 053 / 071 / 075 | `ec9a036`, `e3b28d3`, `f270a05`, `4879c17` verify current build, lint and actual isolated Node test evidence through production Edge and the authenticated API. `4941a3e` and `bc0ee5d` reject incomplete linked trees and verify uncaptured file claims. Broader engineering workloads remain open. | Partial |
| 075 | `c25b5ca` and `968d6de` protect workspace drafts and recover keyboard focus, verified in production Edge. | Partial |
| 097 / 098 / 102 | `2497939`, `4c347ba`, `38a7bd6` verify real Windows upgrade, rollback, schema compatibility and corrupted inventory rejection. Packages were unsigned and tested on this host. | Partial |

## 2026-12-21 engineering and release evidence

| Requirement | Evidence | Status |
|---|---|---|
| 016 / 021 / 048 / 052 / 053 | `552b534`, `e49c1d9`, `12c8f96`, `b8a3ea3` implement bounded native edit proposals, approval and hash-bound verification. A live local model completed a restricted synthetic fixture with lint, build, host fixture test and independent review. Isolated container tests and broader workloads remain open. | Partial |
| 048 / 050 / 075 / 092 | `321cc36` and `a56a91c` add bounded TypeScript lint, authenticated evidence and accessible UI. Native Edge smoke passed. Rules use a fixed AST policy and do not execute project configuration. | Partial |
| 047 / 080 / 083 | `45f204c` revokes outstanding execution grants and fences concurrent approval issuance across permission changes. 22 focused tests passed. | Partial |
| 079 | `7665179` reports recently online project worker capabilities including numeric-only workers. 14 focused tests passed. | Partial |
| 066 / 073 / 074 / 075 | `4e00d81`, `df90f7a`, `9ea08d2`, `94e94b3` add focused keyboard navigation and focus recovery. Production Edge smokes passed. | Partial |
| 086 / 090 / 097 | `247caec` and `9d7805d` verify installed desktop shutdown and live SQLite backup/restore on an unsigned local Windows candidate. | Partial |

## 2026-12-21 follow-up evidence

| Requirement | Evidence | Status |
|---|---|---|
| 063 / 065 | f8215c7 and 1ceaf0a verify the project image API and streaming against actual local Moondream on a synthetic image, including checksum and isolation. Empty or truncated responses are rejected. General multimodal acceptance remains open. | Partial |
| 063 / 065 / 075 | c5d7327 and cdf205f verify saved-image reference selection, local conversion and explicit PNG persistence in production Edge. Image editing uses a synthetic service. | Partial |
| 033 / 063 / 065 | 063f5fa adds reviewed image observations to project memory with provenance and explicit consent. Production Edge verified project isolation using a synthetic model fixture. | Partial |
| 054 / 055 / 056 | 421a5f5 isolates invalid persisted event triggers and revokes unstarted work. Ten focused tests pass. | Partial |
| 086 / 097 | f1f4aa7 verifies the native desktop retry path in an isolated Windows smoke and Rust tests. Healthy managed startup and full release acceptance remain separate. | Partial |

## 2026-12-21 library and recovery evidence

| Requirement | Evidence | Status |
|---|---|---|
| 063 / 065 | `ea1fe84` stages hash-verified project images in chat; `fb902a6` compares saved images locally; `1d76d9a` adds consented local vision analysis. Edge verified the UI using fixture inference. Live vision inference remains open. | Partial |
| 075 / 091 | `09876cc`, `a9a2b6e` show scoped image lifecycle activity without titles or pixels. `0ebade0` retains lifecycle metadata in portable history. | Partial |
| 090 / 086 | `4fcbb2f` verifies image and chat recovery schema definitions and repairs the runtime regression. Clean focused tests passed. | Partial |
| 069 / 070 / 075 | `e9273f9` adds project-scoped artifact search and cursor pagination with draft-switch protection. Edge opened a document beyond the original library limit. | Partial |

## 2026-12-21 chat recovery, routing and image evidence

| Requirement | Evidence | Status |
|---|---|---|
| 063 / 065 | `67ebdde` stores project-scoped images with metadata stripping, integrity checks, deletion and export. The Edge image workflow used a fixture service. `f3ff76d` verifies migration and portable export. Full multimodal acceptance remains open. | Partial |
| 067 / 068 / 075 / 086 | `67ebdde` reconnects an interrupted chat after reload without repeating inference, and supports explicit cancellation. Production Edge verified the workflow with deterministic inference. | Partial |
| 014 / 015 / 016 | `67ebdde` exposes explicit capability verification and scoped routing evidence. Live local Ollama UI checks passed for chat, streaming, structured output and tools. FreeLLMAPI narrow probes passed; OmniRoute inference returned 429. | Partial |
| 069 / 070 / 092 | `80760a6` documents authored artifact routes; `0b10129` synchronizes generated theme and repairs the web fixture. All 760 web tests passed. | Partial |

## 2026-12-20 transport and rendering evidence

| Requirement | Evidence | Status |
|---|---|---|
| 068 / 069 / 070 | `b6eea4e` supports signed charts and 24 categories. `a5e59a7` renders validated directed diagrams with accessible connections and safe source fallback. Focused rendering tests passed. | Partial |
| 088 / 092 | `ca0a154` exports allowlisted opt-in local spans as OTLP JSON through an authenticated endpoint and browser download. Edge verified two correlated spans and no session token. | Partial |
| 092 | `3a4c757` integrates Elysia Node transport with the existing Hono policy boundary. Three real loopback tests covered auth, static headers, JSON, SSE and cancellation. Full architecture and release gates remain open. | Partial |

## 2026-12-20 recovery and artifact integration

| Requirement | Evidence | Status |
|---|---|---|
| 067 / 068 / 075 / 086 | `d2ac06a`, `4ef1c1a`, `4db4a51` add scoped conversation export and durable chat replay with explicit cancellation, bounded storage and idempotency tombstones. Edge used a deterministic provider. | Partial |
| 070 / 075 | `f7415a0` exports native editable Excel charts, verified with installed Excel. `4db4a51` saves validated chart and diagram sources into versioned project artifacts and renders safe chart fences. Edge verified real API/SQLite persistence. | Partial |

## 2026-12-20 paused checkpoint

| Requirement | Evidence | Status |
|---|---|---|
| 031 / 032 / 083 / 084 | fe85502 excludes recognized credentials from automatic memory capture. Eight focused tests and root typecheck passed. Original conversation storage remains under its existing policy. | Partial |
| 050 / 051 / 071 | 6359396 adds bounded read-only historical Git file diffs, first-parent bound and private content blocked. Five focused tests including existing coverage, both typechecks, production build and Edge history/diff smoke passed. | Partial |
| 067 / 068 | b4fa43b fences chat operations across session and project changes. Production Edge Stop/disconnect smoke passed on final source with a deterministic provider. Conversation export and durable stream journal remain uncommitted work. | Partial |

## 2026-12-20 focused recovery and engineering checkpoint

| Requirement | Evidence | Status |
|---|---|---|
| 035 | 8132719 compares bounded, complete-line passages across full hash-verified saved sources. Six focused backend tests, ten focused web tests, typechecks, production build and real Edge comparison/preview passed. Matching remains heuristic. | Partial |
| 050 / 051 | a9c8bc7 adds read-only first-parent changed-path inspection for commits within the latest 1,000 reachable commits, with HEAD binding and private-path withholding. Real Git tests, typechecks, build and Edge pagination/refresh passed. Historical patch contents remain open. | Partial |
| 080 / 081 / 084 / 086 | d5e782e rejects hard-linked files in secret scans and checks identity and metadata around reads. Four focused filesystem tests passed. Portable path checks retain a concurrent-mutation race limitation. | Partial |
| 038 / 080 | 6810d54 erases expired browser download buffers while idle. Eight focused tests passed, including a retained-buffer erasure check. | Partial |
| 056 / 074 / 086 | 4869c62 isolates corrupt persisted schedules with SQLite savepoints, audits disabled rows and preserves retry on unexpected database failure. Twenty focused tests passed. | Partial |
| 067 / 068 / 075 | afea8b5 and b4fa43b stop pending chat on privacy, session and project changes. The production Edge fixture verifies Stop during save, a normal positive control and disconnect/reconnect without further inference. Provider is deterministic. | Partial |

## 2026-12-20 local speech, conversation recovery and worker capability

| Requirement | Evidence | Status |
|---|---|---|
| 059 / 061 / 064 | 231c0a6 adds explicitly started sequential local Kokoro playback with bounded sections and stop/discard handling. Edge verified real synthesis and a controlled ended event. Physical speaker acceptance remains open. | Partial |
| 067 / 068 / 075 | 5c6ea41 preserves newer conversation drafts after asynchronous creation and save. Five focused tests, web typecheck, production build and Edge draft navigation passed. | Partial |
| 078 / 086 | d6b9c76 adds capability-matched numeric worker jobs, bounded inputs and independently checked results. Schema 86 migration preserves text jobs. Real loopback HTTP worker and 12 focused tests passed. External deployment and general execution remain open. | Partial |

## 2026-12-20 integrated execution and responsiveness

| Requirement | Evidence | Status |
|---|---|---|
| 051 / 071 | `4ed3815` adds host-configured local Git fetch with one-use approval, source/HEAD fencing, permission recheck and CAS. Real Git and Edge verified the operation. Network fetch and push remain open. | Partial |
| 011 / 012 / 013 | `8831735` exposes opt-in authenticated queue counts in diagnostics. Real Edge verified start and stop. | Partial |
| 013 / 075 | `149ed62` measures real local Ollama, browser navigation, TypeScript validation/build and synthetic PCM concurrently. The bounded run passed its configured UI budget. Physical audio, sustained hardware and full acceptance remain open. | Partial |
| 066 / 075 | `2baf949` adds an accessible Ctrl/Command+Enter quick-task action with IME protection. Production Edge verified recovery and isolation. | Partial |


## 2026-12-20 execution containment and GPU observations

| Requirement | Evidence | Status |
|---|---|---|
| 050 / 071 / 086 | `0dc386f` adds Windows kill-on-close job containment to bounded commands when the new helper is available. Real descendant cancellation and exit/output checks passed with a freshly built helper. Legacy helper fallback retains uncertainty. | Partial |
| 010 / 013 / 075 | `f750a6f` samples device-wide NVIDIA utilization, VRAM, temperature and clock-reason masks during opt-in local inference. Live loopback profiling and parser tests passed. Concurrent full application and sustained thermal acceptance remain open. | Partial |


## Research export and repository inspection

| Requirement | Evidence | Status |
|---|---|---|
| 050 / 071 | `7625fab` adds validated bounded Git object batches to the governed terminal. Real Edge and native ConPTY checks passed. Broader engineering acceptance remains. | Partial |
| 051 | `7625fab` compares local HEAD with cached upstream refs and reports ahead/behind without network access. Real Git and Edge verified the preview. Remote synchronization remains open. | Partial |
| 064 / 068 / 070 | `7625fab` exports final receipt-verified research reports to PDF and DOCX with source URLs and receipt digest. API authorization, revision, privacy, parser, client and Edge download checks passed. Broader document and research gates remain partial. | Partial |


## Worktrees and workspace input comparison

| Requirement | Evidence | Status |
|---|---|---|
| 051 | `ad041c0` exposes bounded read-only worktree inventory with paths and reasons withheld. Real Git and Edge verified dirty linked worktrees. Remote synchronization and worktree mutation remain open. | Partial |
| 071 / 080 | `ad041c0` compares bounded current source and test inputs against a historical receipt using a reauthorized retained task workspace. Repeated observations detect instability. Edge verified real native snapshots and changed inputs. The scan is non-atomic and does not run tests. | Partial |
| 097 / 100 / 102 / 104 | Clean `11657fc` Windows package passed inventory, seven SBOM checks and isolated managed lifecycle on this host. Publisher signing and clean-machine acceptance remain open. | Partial |


## Repository history and native probe verification

| Requirement | Evidence | Status |
|---|---|---|
| 051 / 071 | `1878399` exposes read-only, HEAD-bound Git history in the task workspace. Real Git and Edge verified pagination, stale HEAD and refresh. Absolute Git resolution excludes the workspace. Remote synchronization and broader worktree management remain open. | Partial |
| 043 / 044 | `2432889` bounds discovery and rejects pre-existing Notepad processes or windows. Actual edit/save remains unverified due to packaged Notepad process handoff. | Partial |


| 037 | `11657fc` adds hybrid keyword and local semantic search with source verification and shared boundary fencing. Controlled embedding integration and Edge UI checks passed. | Partial |

## 2026-12-20 native, voice and editor evidence

| Requirement | Evidence | Status |
|---|---|---|
| 043 / 044 / 050 / 051 / 102 | Fresh native builds and 25 Rust tests passed with scoped Microsoft tools. Isolated native integration tests passed 31/31, including live UIA window enumeration. Desktop interaction remains open. | Partial |
| 071 | `f306423` retains bounded in-memory drafts per file and preserves original hashes. Edge verified switching and discarding independently. Drafts end with the open workspace. | Partial |
| 059 / 060 / 061 | `d271fa8` configures server VAD and scopes playback and interruption by response ID. Controlled Edge smoke verified timing and acknowledgment. Physical and live cloud voice remain open. | Partial |

## 2026-12-20 distributed recovery and navigation evidence

| Requirement | Evidence | Status |
|---|---|---|
| 071 | `ae25dbd` navigates search results to the exact editor line, including repeated selection. Real Edge and Monaco verified cursor positions. | Partial |
| 074 / 075 | `633a58e` searches and filters loaded specialist assignments and supports keyboard expansion and exact task navigation. | Partial |
| 078 / 086 | `93a2ea7` provides project-scoped, state-bound remote job pagination and accessible recovery controls. Edge and SQLite verified an older review and lost responses. | Partial |
| 097 / 100 / 104 | `930cc1d` rechecks release file and directory observations after auditing. Focused release tests passed. The check is not atomic. | Partial |

## 2026-12-20 native generation and infrastructure evidence

| Requirement | Evidence | Status |
|---|---|---|
| 009 / 011 / 012 | Live Ollama and FreeLLMAPI passed narrow capability probes. OmniRoute discovery passed and inference returned HTTP 429. | Partial |
| 008 / 097 / 102 | `6edf8d6` synchronizes the installed dependency inventory. Production audits and architecture checks passed. Fresh native linking still requires SDK and CRT libraries. | Partial |
| 067 / 075 / 080 | `58aaa17` and `186d67e` reject explicitly truncated provider answers before successful completion. | Partial |

## 2026-12-20 memory, provider and MCP lifecycle evidence

| Requirement | Evidence | Status |
|---|---|---|
| 011 / 012 / 013 | `01b80b2` classifies streamed outcomes on completion. `67bd03c` retains admission through cancellation. | Partial |
| 027 / 028 / 030 / 100 | `123dfcc` awaits shared bounded MCP shutdown before releasing content admission. | Partial |
| 036 / 059 / 060 / 061 | `9a3a9df` retains video extraction resources until bounded worker cleanup. Real FFmpeg and Edge smoke passed. | Partial |
| 067 / 070 / 080 | `c1759cf` rejects malformed or forged provider citation frames. | Partial |
| 066 / 074 / 075 | `7304403` scopes uncertain-effect review feedback to each effect and task. | Partial |
| 033 / 034 / 084 | `274c505` confirms deletion with keyboard focus and verifies project isolation in Edge. | Partial |

## 2026-12-20 selected task and stream recovery evidence

| Requirement | Evidence | Status |
|---|---|---|
| 066 / 067 / 072 / 075 | `4b3c8b2` runs the selected queued task from Tasks. Production Edge used a deterministic provider fixture. | Partial |
| 067 / 086 / 100 | `ec978b7` permits project activity and MCP watches to recover when transport cancellation stalls. | Partial |
| 043 / 044 / 047 / 081 / 100 | `078a9a4` bounds owned UI Automation worker cleanup before releasing admission. Physical UI action acceptance remains open. | Partial |
| 027 / 028 / 030 / 100 | `c3ca4d6` validates MCP watch frames and ordering before resource refresh. | Partial |

## 2026-12-20 automation, release and recovery evidence

| Requirement | Evidence | Status |
|---|---|---|
| 056 / 057 | `4cff274` preserves the selected instant during repeated DST hours and verifies durable, idempotent promotion. | Partial |
| 097 / 098 / 102 | `9a9387b` verifies installer payload hashes through protected Windows handles. Isolated managed lifecycle passed. Signed clean-machine acceptance remains open. | Partial |
| 035 / 070 / 080 | `252a150` prevents directional control characters from misleading research review context and report text. | Partial |
| 067 / 086 / 100 | `12e2371` bounds stream cleanup waits. `64d7eb6` retries uncertain assistant saves with the same key. | Partial |
| 066 / 072 / 074 / 075 | `99a4e1a` adds accessible project decision search and expansion. Edge verified exact review navigation. | Partial |
| 043 / 044 / 047 / 081 / 100 | `b05f217` protects grant revocation and uncertain action outcomes when the UI Automation audit fails. Controlled transport tests passed. | Partial |

## 2026-12-20 chat and local tool evidence

| Requirement | Evidence | Status |
|---|---|---|
| 067 / 068 / 075 | `401045a` and `e5963df` bound chat stream parsing and response length. `83ad3e5` provides accessible code previews verified in Edge. | Partial |
| 016 / 020 / 021 / 095 | `5bfe7bf` pairs Ollama tool messages and prevents completion based on a same-turn workspace observation. Live exact-answer evaluation still fails. | Partial |
| 089 | Production UI benchmark passed seven budgets for a synthetic 1,000-message session on this host. Target hardware, voice and inference measurements remain open. | Partial |

## 2026-12-20 workspace and recovery evidence

| Requirement | Evidence | Status |
|---|---|---|
| 066 / 072 / 075 | `8b16e92` extends sidebar collapse to conversations. Edge verified keyboard use, project switching, persistence and mobile navigation. | Partial |
| 067 / 068 / 089 | `9d52eda` throttles long streamed Markdown updates with final flush and cancellation coverage. | Partial |
| 068 | `ac6ac52` renders bounded Mermaid flowcharts as inert images with safe source fallback. Edge verified rendering and rejected syntax. Other Mermaid types remain unsupported. | Partial |
| 080 / 090 / 100 | `a7dd8d7` rejects unexpected SQLite views and triggers during recovery. Real SQLite injection tests passed. A comprehensive hostile-schema audit remains open. | Partial |

## 2026-12-20 activity and infrastructure evidence

| Requirement | Evidence | Status |
|---|---|---|
| 074 / 076 | `9a74733` exposes the total and keyboard expansion for actual pending decisions, with focus handoff. Edge verified persisted review navigation. | Partial |
| 078 / 086 | `49cae18` allows the bounded authenticated abandonment route through the nginx configuration. Native TLS gateway tests passed. nginx runtime remains unverified. | Partial |
| 089 | `5ef44c0` compares live local inference only with matching Ollama model digests and workloads. Provider hardware use and quality remain unmeasured. | Partial |
| 090 / 100 / 102 | `3dd35e9` streams release inventory hashes and detects observed file and directory identity changes. Focused tests and prior release inventory scan passed. | Partial |

## 2026-12-20 recovery and performance evidence

| Requirement | Evidence | Status |
|---|---|---|
| 060 / 062 / 073 | `49ff610` gives actionable microphone denial and device guidance without exposing exception details. Edge verified denial before credential issuance and consent reset. | Partial |
| 063 / 075 | `723a5b6` adds keyboard focus and explicit clearing to video frame review. Edge and real FFmpeg verified a synthetic MP4, cleanup and same-file reselection without upload. | Partial |
| 090 / 100 / 102 | `a40465a` preflights database compatibility before managed release promotion and verifies both rollback identities. Windows installer fixture lifecycle passed. | Partial |
| 089 | `16e6549` binds SQLite benchmark comparisons to hardware, runtime, workload and sample counts. Two synthetic file-backed runs compared successfully. | Partial |

## 2026-12-20 activity, research and terminal integration

| Requirement | Evidence | Status |
|---|---|---|
| 035 / 037 / 075 | `efe887f` binds freshness results to the saved source and restores keyboard focus through review, cancellation and results. Edge smoke exercised controlled responses with real server/SQLite. | Partial |
| 050 / 051 | `30b6a3e` negotiates fixed Git policy support with the Windows ConPTY helper and falls back to governed pipes for legacy helpers. Windows-target Rust typecheck and formatting passed. New-helper runtime remains unverified. | Partial |
| 059 / 060 / 061 / 073 | `2512e35` displays browser-observed voice timing. `d58581d` verified a local task runs while the controlled voice session continues receiving transcripts. Physical audio remains unverified. | Partial |
| 074 / 075 / 091 | `dd0a85e` pauses and resumes the timeline while the event stream and current work remain live. Production Edge/SQLite/SSE smoke verified keyboard operation and pending event count. | Partial |

## 2026-12-20 voice input and worker recovery

| Requirement | Evidence | Status |
|---|---|---|
| 059 / 060 / 061 / 062 / 073 / 074 | `290fd54` adds explicit cloud microphone selection and stops capture when the selected input disappears. Production Edge with real Hono/SQLite and controlled media verified exact constraints, consent reset, queued task creation while listening, and no automatic message send. Physical audio and live cloud remain unverified. | Partial |
| 078 / 086 | `67bc978` validates claimed jobs before dropping the nonce, recovers malformed completion acknowledgments using the durable receipt, and retries transient heartbeat failures within the last acknowledged deadline. Real SQLite/API fault-injection tests passed. | Partial |

## 2026-12-20 task review, image inspection and distributed recovery

| Requirement | Evidence | Status |
|---|---|---|
| 059 / 061 / 073 | `f0d5647` opens the existing task review with the cloud voice transcript and focuses its objective. Edge smoke verified review, no automatic send, and controlled media cleanup. | Partial |
| 063 / 065 | `cac4ac5` adds keyboard-accessible original/difference inspection and bounded zoom. Real Edge, Hono and SQLite smoke used synthetic images and actual local comparison. | Partial |
| 078 / 086 | `fd26f81` clears expired lease credentials, audits quarantine and records newly revoked workers atomically. SQLite tests cover idempotence, isolation and rollback. | Partial |

## 2026-12-20 transcript, terminal and release hardening

| Requirement | Evidence | Status |
|---|---|---|
| 059 / 060 / 061 / 062 | `9285ca0` bounds credential issuance and rechecks project privacy during voice sessions. `e778843` adds separately consented optional cloud transcription, bounded in-memory transcript display and explicit draft insertion. Edge/Hono/SQLite smoke passed with controlled media and upstream events. Live cloud and physical audio remain unverified. | Partial |
| 050 / 051 / 071 | `381b449` validates interactive Git repository identity/configuration before spawning and supplies a restricted environment. Governed sessions use pipes with current helper support. Focused real Git and terminal tests passed. Full terminal acceptance remains open. | Partial |
| 097 / 102 | `dfe1120` binds bounded SBOM parsing to inventoried file identity and SHA-256. Eight focused release tests passed and the previous real package inventory verified 13,523 files. | Partial |

## 2026-12-20 voice consent, specialist evidence and plugin workflow

| Requirement | Evidence | Status |
|---|---|---|
| 027 / 028 / 030 | `e7ab0c7` and `0dcba6b` implement declarative plugin preview, review, activation and portable export. Real Edge/Hono/SQLite smoke verified the workflow and project isolation. The authoring guide is in `docs/PLUGIN_AUTHORING.md`. | Partial |
| 059 / 060 / 062 | `4e79f3d` adds optional OpenAI Realtime WebRTC voice, explicit user consent and resource cleanup. `afa67ce` enforces a session-consent header at the gateway and tests cloud privacy gating over HTTP. Real Edge/Hono/SQLite smoke used controlled audio, WebRTC and upstream fixtures. Physical audio and live cloud inference remain unverified. | Partial |
| 022 / 024 | `a4bcc72` rejects empty or duplicate specialist synthesis evidence. Invalid historical drafts become stale while original JSON is retained. Restart and consumption rejection tests passed. | Partial |
| 066 / 072 / 075 | `4e79f3d` exposes the exact voice-created task and its returned state. Real Edge smoke exercised navigation and concurrent chat using a deterministic inference adapter. | Partial |
| 011 / 012 / 086 / 097 / 102 | `e8a214f`, `f0638fd`, `2c6ebbf` and `17dde7f` cover bounded local embedding and speech asset work, release identity and cooperative worker shutdown. Clean `4e79f3d` root and web regressions passed with the documented native artifact and skip limitations. | Partial |

## 2026-12-20 project plugin import and workspace navigation

| Requirement | Evidence | Status |
|---|---|---|
| 027 / 028 / 030 | `e7ab0c7` adds authenticated, project-scoped declarative plugin preview and hash-bound install/update. Focused API tests cover validation, grant reset, and isolation. External executable plugins remain outside this slice. | Partial |
| 066 / 072 / 075 | `b63e091` exposes eligible task follow-ups. `8a5ccfe` links published Home activity to the exact project artifact and focuses its heading. Real Edge, Hono and SQLite smokes passed. | Partial |
| 011 / 012 | `b127ebc` excludes duplicate provider catalog IDs from capability and route selection. Twenty-five focused controlled-transport tests passed. | Partial |
| 087 / 097 / 102 | `8ad5ed9` rejects isolated test runs containing skips or todos. `d2fe70e` bounds and identity-checks acceptance receipt reads. Focused tests passed. Full release acceptance remains open. | Partial |

## 2026-12-20 cancellation, review and release checks

| Requirement | Evidence | Status |
|---|---|---|
| 011 / 012 / 086 | `512dd8c` holds streaming admission until provider cancellation settles. Delayed cancellation and real SQLite contention tests passed with controlled transports. | Partial |
| 054 / 074 | `1e74794` links personal-agent task cards to exact task and review controls. Real Edge/API/SQLite verified focus and unchanged decisions. | Partial |
| 057 / 086 | `cc5eb72` cancels daemon startup on disable and suppresses stale intentional-exit errors. Fifteen focused tests passed, including real child recovery. | Partial |
| 095 | `6c076d9` preserves original retrieval ranks when duplicates occur. `560a0d8` rejects inconsistent evaluation reports. `f0d2c5f` adds bounded saved-report comparison CLI. | Partial |
| 097 / 102 | `0c1c594` checks inventoried web entry assets and binds entry bytes to their hash. `e697545` bounds and identity-checks manifest reads. Installer manifest handling and dynamic import graphs remain separate acceptance work. | Partial |

## 2026-12-20 project history and release integrity

| Requirement | Evidence | Status |
|---|---|---|
| 066 / 072 / 075 | `f16afae` adds scoped task search and progressive reveal. `1226107` adds paginated project event history and exact task/artifact navigation. Real Edge, SQLite and API smokes verified search, paging, focus and task navigation. | Partial |
| 011 / 012 | `caa3ae3` retains active local inference slots through shutdown until expiry. Real SQLite contention and expiry tests passed. Provider cancellation remains cooperative. | Partial |
| 095 | `a7d35f4` clarifies exact completion evidence and records whether the expected value occurs without retaining model text. Live `qwen2.5:3b` still failed both exact-answer cases, including a step limit in file selection. | Partial |
| 097 / 098 / 102 | `7e08e42` verifies release file identity before and after bounded hashing. Focused tests and a 13,522-file Windows package inventory passed. Clean `9fca14c` managed lifecycle passed on this host. Independent signing and clean-machine gates remain. | Partial |

## 2026-12-20 evaluation and performance checkpoint

| Requirement | Evidence | Status |
|---|---|---|
| 084 / 086 | `e31d562` purges expired memory during startup and idle maintenance, scrubbing scoped events with bounded batches. SQLite restart and retention tests passed. WAL truncation is best effort. | Partial |
| 066 / 072 / 075 | `86cb0d6` surfaces persisted open agent questions in Activity and navigates to the exact Inbox answer control. Real Edge/SQLite/API smoke verified persistence and task resumption to queued. | Partial |
| 089 | `39e7c94` and `7a4e898` compare UI performance on matching hardware, browser and workload. Two production Edge runs passed configured budgets on this host. Physical-device and broader release baselines remain open. | Partial |
| 095 | `bada95f` adds exact file-selection and untrusted-document cases and checks persisted read claims. Controlled tests passed. Real Ollama reached both cases and scored neither correct in the recorded run. | Partial |

## 2026-12-20 activity and recovery checkpoint

| Requirement | Evidence | Status |
|---|---|---|
| 082 / 083 | `597b857` rejects credential-bearing MCP prompt arguments before HTTP or stdio dispatch and returns a safe API denial. | Partial |
| 037 / 075 / 088 | `da230d7` and `f4408d3` journal bounded local knowledge refresh consent, revocation, retry and recovery events. Activity displays safe descriptions. | Partial |
| 066 / 072 / 075 | `3ef833c` restores focus after research confirmations. `2ee58e3` navigates current work to its exact filtered timeline with heading focus. Real Edge, API and SQLite smokes passed. | Partial |

## 2026-12-20 MCP privacy and knowledge refresh status

| Requirement | Evidence | Status |
|---|---|---|
| 082 / 083 | `fb63f03` rejects recognizable credentials and named credential fields in bounded MCP tool arguments before HTTP or stdio dispatch. The authenticated API returns a safe denial. This cannot detect arbitrary confidential text. | Partial |
| 037 / 075 | `abc9a3d` shows last successful local knowledge scan and next eligible scan in the project controls. Production Edge verified timestamps against the real API and project isolation. Timing is process-local and resets on restart. | Partial |

## 2026-12-20 saved research source search

| Requirement | Evidence | Status |
|---|---|---|
| 035 / 075 | `0fc27c7` adds accessible search of saved source titles, URLs and hashes while retaining comparison selection. Edge verified the real API and SQLite with seeded sources. Browser cleanup reported a retained isolated profile. | Partial |

## 2026-12-20 isolated testing and recovery

| Requirement | Evidence | Status |
|---|---|---|
| 071 / 087 | `0ecc7c5` includes TSX test files in full and selected isolated execution, preserving original paths in evidence. A fixed fixture exercised real Node execution. The pinned Docker test remains unverified on this host. | Partial |
| 066 / 072 / 075 | `03a9f42` adds accessible project name and ID search, live counts, clear focus and preserved current selection. Production Edge verified real API and SQLite behavior. | Partial |
| 086 / 090 / 092 | `f553364` checks historical backup tables and columns from their schema introduction versions. Real SQLite migration and missing-table rejection tests passed. | Partial |

## 2026-12-20 historical workspace receipts

| Requirement | Evidence | Status |
|---|---|---|
| 071 / 087 | `96fed37` exposes historical independent workspace verification receipts in Tasks. Project/task/revision and journal digest bind the receipt. Tampered or legacy unbound rows fail closed. Real native verification and production Edge were exercised. The receipt does not establish current filesystem freshness or protect against a database administrator rewriting both rows. | Partial |
| 009 / 010 / 011 / 012 / 013 / 014 | `862c545` validates live SSE framing with bounded protocol summaries. Ollama and FreeLLMAPI passed narrow live probes. OmniRoute discovery passed and inference returned 429. | Partial |

## 2026-12-20 independent verification and diagnostics

| Requirement | Evidence | Status |
|---|---|---|
| 087 / 071 | `584bdc6` binds completion to a genuine scoped independent review and single-use workspace attestation. Native rereads check claimed files after review. | Partial |
| REQ-088 | `749956d` records bounded span chronology and parentage. `de738ba` provides keyboard navigation among retained spans. | Partial |
| 066 / 072 / 075 | `752f9ec` adds task ID search and accessible sorting while keeping task detail selection stable. Edge smoke passed. | Partial |

## 2026-12-20 native and distributed recovery evidence

| Requirement | Evidence | Status |
|---|---|---|
| 038 / 040 / 043 / 044 / 045 / 046 / 047 / 080 / 081 | `7466488` bounds native UIA operations, fences stale discovery results and rejects capture of incomplete or password-bearing accessibility trees. Owned Windows capture probes passed. | Partial |
| 066 / 072 / 073 / 075 | `b7c0251` focuses the exact task heading from workspace navigation. Production Edge verified Home and Activity task links. | Partial |
| 078 / 086 / 090 / 092 | `163ae51` persists worker-scoped claim receipts for bounded same-lease recovery, validates schema 85 and verifies backup restore. Focused tests cover clock skew, interrupted responses and tampering. | Partial |

## 2026-12-20 composer and artifact navigation evidence

| Requirement | Evidence | Status |
|---|---|---|
| 066 / 070 / 072 | `6267be7` adds project-scoped recent artifact navigation on Home and configurable accessible chat input shortcuts with automatic sizing. Production Edge verified the workflows. The composer test used a deterministic model adapter. | Partial |


Generated from the 104 headings in the normative ECHA.md on 2026-12-05. The primary table has one authoritative row per requirement; dated supplementary evidence tables intentionally repeat requirement IDs to preserve incremental checkpoints. Status is evidence based; a partial row does not satisfy its acceptance gate. The source file is in the parent directory of this repository. DELIVERABLE.md is the release contract for every row.

| ID | Requirement | Source | Current implementation | Evidence | Status |
|---|---|---|---|---|---|
| 001 | Your role | [ECHA.md](../../../ECHA.md#L11) | Persistent requirement matrix, phase queue, implementation records, verification evidence and local Git checkpoints document decisions and changes. Release acceptance remains open for every unverified gate | [Queue](QUEUE.md); [Progress](PROGRESS.md); [Tests](TEST_RESULTS.md); [State](state.json) | Partial — final evidence for all requirements remains |
| 002 | Product objective | [ECHA.md](../../../ECHA.md#L17) | Authenticated integration journey connects project memory, indexed research and citation receipts, artifact saving, engineering task execution and independent file verification across SQLite restart. Uses a controlled model transport | test/cross-capability-integration.test.ts; test/personal-agent-skill-journey.test.ts | Partial — integrated voice, desktop, persistent agents, plugins and collaboration still need combined acceptance |
| 003 | Existing project | [ECHA.md](../../../ECHA.md#L23) | Current specifications and six earlier v3.0 documents reconciled; available Shell inventory recorded | See TEST_RESULTS.md where applicable | Partial |
| 004 | Engineering references | [ECHA.md](../../../ECHA.md#L29) | Public API and compatibility mapping with a generated installed-version and license inventory for direct JavaScript dependencies. Native and transitive license review remains | [Engineering references](ENGINEERING_REFERENCES.md), `pnpm check:technologies` | Partial |
| 005 | Architectural principles | [ECHA.md](../../../ECHA.md#L37) | Enforced dependency and cycle checks for 13 selected pure modules, with interchangeable local provider API contract. Broader module boundary coverage remains | [As-built architecture](AS_BUILT_ARCHITECTURE.md), architecture and provider replacement tests | Partial |
| 006 | Complete architectural layers | [ECHA.md](../../../ECHA.md#L43) | Four as-built architecture diagrams mapped to the current web/runtime paths; remaining product layers pending | [As-built architecture](AS_BUILT_ARCHITECTURE.md) | Partial |
| 007 | Complete subsystem inventory | [ECHA.md](../../../ECHA.md#L49) | All 50 responsibilities mapped to current owners, APIs and evidence; unimplemented responsibilities listed | [Subsystem inventory](SUBSYSTEM_INVENTORY.md); scripts/check-subsystem-inventory.mjs; test/subsystem-inventory.test.ts | Partial |
| 008 | Primary technologies | [ECHA.md](../../../ECHA.md#L57) | Pinned Node dependencies and lockfile; Hono gateway with an ElysiaJS document handler; TypeBox contracts; React, TanStack Query and Radix/shadcn-style UI primitives. Public ChatGPT/Codex/Dot alignment and deferred adapters are recorded with explicit private-stack boundaries | [TECHNOLOGY_ALIGNMENT.md](TECHNOLOGY_ALIGNMENT.md); see TEST_RESULTS.md | Partial |
| 009 | Hybrid model architecture | [ECHA.md](../../../ECHA.md#L65) | Actual ECHA ModelRegistry inference passed on Ollama, FreeLLMAPI and authenticated OmniRoute. Ollama streaming and JSON Schema paths also passed. A concurrent OmniRoute discovery attempt transiently missed before an immediate authenticated retry passed; broad reliability and modality evaluation remain open | [INFRASTRUCTURE.md](INFRASTRUCTURE.md) | Partial |
| 010 | Specialized local models | [ECHA.md](../../../ECHA.md#L71) | Local model evaluation and opt-in profiling measure actual Ollama request timing and client resources. GPU/VRAM, thermal and representative specialized-model accuracy remain unverified | [Local profiling](../LOCAL_INFERENCE_PROFILING.md); [Model quality evaluation](MODEL_QUALITY_EVALUATION.md) | Partial |
| 011 | Model registry | [ECHA.md](../../../ECHA.md#L79) | Live discovery exposes capability provenance and provider health. Optional bounded SQLite history retains last success and removed-model counts without routing from persisted data. Authenticated explicit refresh respects privacy scope | src/model-catalog-history.ts; test/model-catalog-history.test.ts; test/models.test.ts | Partial — broader provider metadata, quotas and health evaluation remain |
| 012 | Intelligent model routing | [ECHA.md](../../../ECHA.md#L83) | Local-only and capability filters remain enforced for inference, model discovery and role preferences; `/v1/models` defaults to local providers and requires explicit `cloud-assisted` privacy to probe gateways. Chat/tool/SSE paths use bounded deadlines and payloads, retry transient failures within provider-attempt budgets, support cancellation and route fallback. `ECHA_SPECIALIST_MODEL_ROUTES` supplies validated role-specific provider/model preferences with capability filtering and eligible fallback. The Responses adapter tests explicit capability allowlisting, tool history, structured output, pre-token failover and no replay after partial output; non-completed Responses are rejected. Authenticated local Ollama passed strict JSON Schema output; FreeLLMAPI and OmniRoute each passed an actual `auto` inference. Cross-provider outage/quota/fallback evaluations and broad reliability remain incomplete | `test/models.test.ts`, `[INFRASTRUCTURE.md](INFRASTRUCTURE.md)`, [TEST_RESULTS.md](TEST_RESULTS.md) | Partial |
| 013 | Inference optimization | [ECHA.md](../../../ECHA.md#L89) | Bounded admission and opt-in cooperative SQLite coordination prioritize interactive work. A live local mixed-priority profiler records client CPU, RSS, event-loop delay and server timing. GPU/VRAM and thermal behavior under concurrent UI and voice remain unverified | [Local profiling](../LOCAL_INFERENCE_PROFILING.md); [Inference admission](INFERENCE_ADMISSION.md) | Partial |
| 014 | Model development and evaluation | [ECHA.md](../../../ECHA.md#L95) | Versioned synthetic held-out scoring and local inference profiling record reproducible settings and results. Representative datasets, model training and broader quality acceptance remain open | [Model quality evaluation](MODEL_QUALITY_EVALUATION.md); [Local profiling](../LOCAL_INFERENCE_PROFILING.md) | Partial |
| 015 | Core agent runtime | [ECHA.md](../../../ECHA.md#L103) | Bounded harness loop, cancellation and checkpointed state; capability coverage partial | See TEST_RESULTS.md where applicable | Partial |
| 016 | Autonomous execution loop | [ECHA.md](../../../ECHA.md#L109) | Bounded tool loop with workspace read/search, reviewable patch proposal and independently verified task completion | See TEST_RESULTS.md where applicable | Partial |
| 017 | Agent execution states | [ECHA.md](../../../ECHA.md#L115) | Durable task state machine, approval records, interrupted effect reconciliation and schema 20 owner-scoped run leases with 10-second harness renewal. Startup preserves unexpired live leases and quarantines expired work; full distributed worker recovery remains pending. Question creation pauses the exact running task in waiting; a revision-checked answer queues it, dismissal blocks it, and other task transitions close any open question. | See TEST_RESULTS.md where applicable | Partial |
| 018 | Planning engine | [ECHA.md](../../../ECHA.md#L121) | Schema 20 immutable revisions and durable step claims, dependency gating, source-hash rechecks, replan reuse rules and optional current-step MCP/skill invocation checks. Per-step provider-attempt, tool-call and time budgets are enforced and reset per step; completed-step reuse compares budget values independent of key order. Accessible controls persist limits through production CDP. Generic semantic acceptance, parallel scheduling and milestone handling remain | [TEST_RESULTS.md](TEST_RESULTS.md) | Partial |
| 019 | Context engine | [ECHA.md](../../../ECHA.md#L127) | Bounded workspace listing, text search and file reads. Harness projects execution history to a 96,000-byte budget, retaining system and user constraints and whole tool-call/result boundaries. Older blocks become explicitly untrusted excerpts with SHA-256 provenance. Native Ollama also applies a conservative context-window estimate after reserving output, tools and framing. Scope selection excludes other projects, runs and persistent context for temporary runs | src/context-projection.ts; src/ollama-context-budget.ts; associated tests | Partial — tokenizer-specific profiling and broader compaction/retrieval acceptance remain |
| 020 | Prompt composition engine | [ECHA.md](../../../ECHA.md#L133) | Versioned native policy and ordered context composition keep project, skill and tool data below system policy. Chat memories, attachments and indexed source excerpts are lower-priority user messages. Controlled hostile-content tests verify message roles and tool authorization. Broad live-model injection evaluation remains open | src/prompt-composition.ts; test/prompt-composition.test.ts; test/chat-context-boundary.test.ts; [TEST_RESULTS.md](TEST_RESULTS.md) | Partial |
| 021 | Tool-calling orchestration | [ECHA.md](../../../ECHA.md#L139) | Tool-call validation, scoped workspace capabilities, MCP read-tool schema validation and completion gate. Explicitly opted-in structured-output models without native tools can propose one bounded validated call through the same Harness authorization and durable effect path. Native tool routes remain preferred | src/structured-tool-fallback.ts; test/structured-tool-routing.test.ts; [TEST_RESULTS.md](TEST_RESULTS.md) | Partial |
| 022 | Supervisor architecture | [ECHA.md](../../../ECHA.md#L147) | Partial ECHA-owned durable supervisor runs: exact persisted child IDs, idempotent starts, server-enforced two-child concurrency, local-only completion-tool-only child scope, no inherited parent transcript/workspace/plugin/MCP/approval, cancellation, restart quarantine, a 20-minute deadline and fail-closed local capability checks. Authenticated API/OpenAPI and TanStack UI expose runs, child review and fingerprint-bound conflict dispositions. Schema 35 adds plan-bound, attempt-capped one-child retry; schema 36 adds a fingerprint-bound parent recovery packet and exact-parent local handoff. Schema 37 adds durable, idempotent local structured synthesis with no tools, validates known report IDs, recomputes conflicts within the selected run only, preserves unresolved conflict keys, and requires explicit UI review before a one-use exact-parent handoff. The parent remains subject to independent verification. Role evaluation, richer delegation and full parallel acceptance remain open. | Focused supervisor/assignment/contract tests 29/29; root 369/369; web 64/64; root/web typechecks and production builds; production direct-CDP synthesis flow using a deterministic local adapter. No production inference in that browser check | Partial |
| 023 | Specialist agents | [ECHA.md](../../../ECHA.md#L153) | Partial: all 23 plan-step personas and all 21 assignable specialist roles have explicit guidance and scoped workspace/patch/skill/MCP/completion policies. Browser, Windows, voice and memory labels do not activate those unavailable integrations; no role grants terminal, background or nested-agent execution. Schema 38 migrates the assignment constraint without losing reports or related foreign keys. A shared-Harness matrix evaluates all 23 roles using one ModelRegistry and requires independent task review. `ECHA_SPECIALIST_MODEL_ROUTES` now supports validated exact model/provider preferences per role, capability-aware fallback and explicit user choice precedence; local-only discovery remains local. Granted-context transfer and integrated browser/Windows/voice/memory capabilities remain open. | Focused model/role routing tests 23/23; root 380/380; web 64/64; root/web typechecks and builds; production CDP supervisor UI flow. Adapter tests only; no live inference or browser-role execution | Partial |
| 024 | Agent communication | [ECHA.md](../../../ECHA.md#L159) | Partial depth-one handoffs: bounded specialist assignments persist parent/child IDs, idempotency, plans and budgets; typed results remain reported and unverified; exact-key disagreements surface conflicts; workspace reads are reverified; unbound outcomes require explicit human accept/reject; retries clear stale proof while retaining prior reports. Conflict disposition is report-fingerprint-bound; human selections never promote claims to verified. Schema 35 adds bounded attempts, frozen prior-run snapshots and safe one-child retry. Schema 36 adds one-use parent recovery after settled failure and validates later retry lineage. Schema 37 adds a source-run-scoped structured synthesis packet, local no-tools model call, validated report references, server-preserved unresolved conflicts, durable state and explicit one-use local parent handoff. Packet conflicts and source IDs exclude assignments outside the selected run. Nested delegation remains rejected and attempts are capped at eight; role evaluation and full parallel acceptance remain open. | Focused supervisor/assignment/contract tests 29/29; root 369/369; web 64/64; root/web typechecks and production builds; production direct-CDP verified local synthesis and review-gated parent handoff with a deterministic adapter. No production inference | Partial |
| 025 | Unified tool registry | [ECHA.md](../../../ECHA.md#L167) | Typed ToolRegistry mediates workspace and explicitly configured MCP read tools with scoped grants, cancellation, idempotency and audit; full tool catalog pending | See TEST_RESULTS.md where applicable | Partial |
| 026 | MCP infrastructure | [ECHA.md](../../../ECHA.md#L173) | Configured stdio and Streamable HTTP clients use allowlists and bounded schema validation; explicitly designated read tools integrate with autonomous ToolRegistry for cloud-assisted tasks; resources, prompts, subscriptions, modern lifecycle and real-server coverage pending | See TEST_RESULTS.md where applicable | Partial |
| 027 | Plugin architecture | [ECHA.md](../../../ECHA.md#L179) | Bundled declarative plugin catalog, project lifecycle, explicit grants, validated settings and selected skill guidance; executable isolation and external ecosystem pending | [TEST_RESULTS.md](TEST_RESULTS.md) | Partial |
| 028 | Plugin directory | Searchable, filterable project plugin catalog with capability categories, real install/enable/disable/revoke/update/uninstall actions, scoped settings and bounded project audit history. | web/src/ui/plugin-directory*; web/test/plugin-directory.test.ts; existing plugin API and storage | Partial — external accounts, publisher verification and broader catalog lifecycle remain. |
| 029 | Connectors | [ECHA.md](../../../ECHA.md#L191) | Read-only GitHub repository metadata and Google Calendar upcoming events with explicit project consent, cloud-assisted privacy, bounded responses, pagination, expiry or credential invalidation, rate limits, cancellation and disconnect. | src/{github,google-calendar}-connector*; test/*connector.test.ts; web/src/ui/{github,calendar}-connector-panel.tsx; [Calendar setup](GOOGLE_CALENDAR_CONNECTOR.md) | Partial — live accounts, OAuth acquisition/refresh, write scopes and other services remain unverified or unimplemented. |
| 030 | Skills engine | [ECHA.md](../../../ECHA.md#L197) | Native Harness discovers authorized project, local-only user and granted project-plugin skills. Metadata selection uses scope precedence and SemVer. Project skill authoring uses validated content, explicit review, workspace binding fingerprints, native no-replace creation and revision-checked editing | [Scoped skills](SCOPED_SKILLS.md); test/project-skill-create-api.test.ts; test/native-skill-create.test.ts; production Edge editor smoke | Partial — script execution, broader lifecycle and acceptance remain |
| 031 | Persistent memory | [ECHA.md](../../../ECHA.md#L205) | Project-scoped SQLite memory CRUD with source provenance and retrieval into untrusted context. Automatic capture is opt-in; temporary chats cannot retrieve or create saved-memory context. Trash and permanent purge remove source-derived automatic memories and queued jobs; independent manual notes remain | Lifecycle privacy tests; see TEST_RESULTS.md | Partial |
| 032 | Memory processing pipeline | [ECHA.md](../../../ECHA.md#L211) | Deterministic local-only extraction with opt-in capture, sensitive/transient exclusions, bounded retries, restart recovery, deduplication, contradiction supersession and configurable expiry. Capture rechecks conversation lifecycle at enqueue, claim, source read and completion; semantic consolidation pending | Lifecycle privacy tests; see TEST_RESULTS.md | Partial |
| 033 | Memory retrieval | [ECHA.md](../../../ECHA.md#L217) | Project-scoped lexical and optional local Ollama vector retrieval use rank fusion. Indexing binds vectors to memory revisions and model digest, with privacy/deletion invalidation and revalidation before dispatch. Live local embedding and browser flows passed. An 18-query synthetic live evaluation measures recall, reciprocal rank and nDCG. Representative production quality remains open | [Semantic memory](../SEMANTIC_MEMORY.md); [Retrieval evaluation](../MEMORY_RETRIEVAL_EVALUATION.md); test/semantic-memory-api.test.ts | Partial |
| 034 | Memory controls | [ECHA.md](../../../ECHA.md#L223) | Project-scoped deletion, correction with revision conflicts, provenance and retention. Project export includes memory. Historical backups retain earlier data. | test/memory-correction.test.ts, test/privacy-recovery.test.ts, production CDP memory correction | Partial — broader retention and backup policy acceptance remain. |
| 035 | Research engine | [ECHA.md](../../../ECHA.md#L231) | Research combines verified project sources with explicitly consented public HTTPS snapshots when cloud-assisted policy permits. Pinned public IPv4 requests reject redirects and credentials, and stored source hashes bind citation previews. A live public nodejs.org HTTPS source fetch passed. Optional SearXNG search returns bounded, consented source leads with engine/date metadata. Live SearXNG, The comparison view links potential opposing statements to exact hash-bound passages. Independent publisher verification and broad contradiction detection remain open | src/remote-research-source.ts; src/remote-research-store.ts; [SearXNG search](SEARXNG_RESEARCH.md); [Evidence assessment](RESEARCH_EVIDENCE_QUALITY.md); test/remote-research-api.test.ts; test/searxng-research-api.test.ts | Partial |
| 036 | Document intelligence | [ECHA.md](../../../ECHA.md#L237) | Bounded local extraction for text, Markdown, code, HTML, JSON, XML, CSV, TSV, PDF, DOCX, XLSX, PPTX and images with local OCR and source references; authenticated Hono-to-Elysia parser and conversation attachment routes use strict TypeBox/canonical-base64 validation, a 2.8 MB request cap and 2 MB decoded cap. Schema 24 persists original bytes, parsed chunks and provenance; message binding, server-side context, reload/branch access, one-hour unbound expiry and reference-safe lifecycle cleanup are implemented | [TEST_RESULTS.md](TEST_RESULTS.md) | Partial |
| 037 | Knowledge management | [ECHA.md](../../../ECHA.md#L243) | Project-scoped FTS5 indexing, sensitive exclusions, generation-safe sync and live source-hash verification. Explicit local semantic index builds bounded vectors bound to source generation and model digest, with accessible status, cancellation and meaning search | [Semantic knowledge](SEMANTIC_KNOWLEDGE.md); test/knowledge-semantic.test.ts; test/knowledge-semantic-api.test.ts; production Edge CDP | Partial — automatic monitoring, broader retrieval evaluation and large-scale indexing remain |
| 038 | Browser automation architecture | [ECHA.md](../../../ECHA.md#L251) | Partial: authenticated project-scoped tasks use direct typed CDP with a fresh isolated Chrome/Edge profile. The local-only Harness supports bounded visible-text and accessibility-summary reads, exact reviewed URL-encoded form POST, exact user-reviewed same-origin top-frame link navigation, one reviewed bounded upload/download, bounded same-origin child-frame reads, and bounded open-shadow reads, and safe allow-listed JavaScript-dialog handling. AX is capability-gated and drops values/identifiers/control subtrees. Link results are verified against the main-frame Document response, final URL, loader and ready state. Before WebSocket connect, ECHA validates bounded `/json/version` and `/json/protocol` metadata, protocol 1.3, supported browser identity/version, required domains/capabilities and the profile-bound loopback socket; it connects to canonical `127.0.0.1`, and rejects unnegotiated commands. Installed Edge direct-CDP verifies the browser and Harness flows; local-only Ollama `qwen2.5:3b` has separate real AX and vision evidence. The Tasks/Activity UI journey uses a deterministic adapter and is not production inference. No Playwright/Selenium dependency is used. OS-level network isolation and broader browser/release gates remain open | src/{api,browser-observation,browser-task,cdp,harness,task-contracts}.ts; scripts/probe-browser-accessibility.ts; test/{browser-observation,browser-task,cdp}.test.ts; see TEST_RESULTS.md and INFRASTRUCTURE.md | Partial |
| 039 | CDP domains | [ECHA.md](../../../ECHA.md#L257) | Partial: the implementation uses capability-negotiated Browser, Target, Page, Runtime, Fetch and Network commands/events. ECHA parses supported protocol 1.3 descriptors, rejects duplicate domains/commands and missing or malformed required capabilities, filters event delivery to advertised events, and checks every outgoing command against the negotiated set. `Accessibility.getFullAXTree` is optional, exposed only when advertised, and unavailable tools fail before another CDP command; installed Edge returns a real local-page tree. Contract tests cover supported Chrome/Edge metadata, unsupported versions, endpoint mismatch, malformed/duplicate descriptors, missing commands/events and attempts to connect before negotiation. Page.handleJavaScriptDialog and Page.javascriptDialogOpening are mandatory negotiated capabilities; installed Edge verifies beforeunload cancellation and other dialog outcomes. DOMSnapshot, Input, successful download and additional browser acceptance remain open; Fetch request fencing and DOM file selection are verified for one exact reviewed multipart upload; optional Page.getLayoutMetrics and Page.captureScreenshot negotiation is verified for the consented screenshot slice | src/cdp.ts; test/cdp.test.ts; test/browser-task.test.ts; see TEST_RESULTS.md | Partial |
| 040 | Browser capabilities | [ECHA.md](../../../ECHA.md#L263) | Partial: Tasks retains a fresh review for the exact observed local anchor ID and destination. A read-only capability-gated accessibility snapshot is model-facing for an approved local page; it omits form values, AX/DOM IDs and descendants of value-bearing controls, and caps output at depth 4, 120 summaries, 180 code points per field and 12 KB JSON. Actual local-only Ollama `qwen2.5:3b` completed an ECHA browser task through the new tool; the output and Activity were checked for value/ID omission and redaction. The production Tasks/Activity smoke verifies navigation through authenticated API and Harness, same-origin asset loading, blocked follow-on navigation, task-linked redacted Activity and mobile action sizing. Form submission remains separately reviewed. One bounded viewport screenshot is optional, in-memory, explicitly consented and analyzed by local Ollama only; image bytes are excluded from durable events/effects and never sent to cloud. One bounded selected-file upload is available only after explicit one-time review and exact same-origin multipart verification; successful downloads remain unavailable and are denied by policy | src/{api,browser-task,task-contracts}.ts; scripts/probe-browser-accessibility.ts; web/src/ui/tasks-workspace.tsx; web/scripts/smoke-cdp.mjs; test/browser-task.test.ts; see TEST_RESULTS.md | Partial |
| 041 | Browser interaction loop | [ECHA.md](../../../ECHA.md#L269) | Partial: opaque single-use anchor handles recheck the original connected node, ID, href, target and download attribute atomically before navigation; same-ID replacement requires fresh review. Installed-browser tests cover stale nodes, redirects, cancellation, response failure and no replay. Read-only AX summaries, bounded same-origin child-frame reads and bounded open-shadow reads remain observation-only and cannot authorize actions. Shadow paths accept only simple selectors, traverse at most four unique hosts and 512 nodes per root, keep opaque host/root/target IDs in a separate map for at most 30 seconds, and revalidate the exact connected host/root/target chain before returning a fresh bounded tag/role/label/text summary. Closed roots are refused using standard `host.shadowRoot`; no CDP piercing is used. Host replacement, same-document navigation, cancellation, form-value omission, activity redaction and the two Harness read tools are covered with protocol fakes and installed Edge. The Harness journey uses a deterministic adapter, not production inference. Safe JavaScript dialog dismissal uses negotiated required capabilities, persists only an allow-listed type/outcome, aborts the owning Harness task and closes the isolated browser; installed Edge covers alert, confirm, prompt and beforeunload. CDP remote-close notification, exact target/session crash-detach correlation, owning-task interruption, isolated browser process-tree termination, stale handle invalidation and dispatch-aware no-replay uncertainty are now covered by protocol tests, Harness/API tests and installed-browser loss tests. Activity exposes only fixed redacted outcomes. Screenshot-driven actions and the broader dynamic observe-act-verify gate remain open | src/browser-observation.ts; src/browser-task.ts; src/cdp.ts; src/harness.ts; src/specialists.ts; src/storage.ts; test/{browser-observation,browser-task,cdp}.test.ts; web/src/ui/activity-events.ts; see TEST_RESULTS.md | Partial |
| 042 | Browser security | [ECHA.md](../../../ECHA.md#L275) | Partial: authenticated local-only runs reject non-loopback or credential-bearing destinations and use a fresh browser profile. One-use grants bind exact same-origin main-frame reads and reviewed side effects; redirects and uncertain effects cannot replay. Browser downloads are denied by default. One selected-file upload uses an exact one-use request fence and omits file bytes, names and paths from model context and durable records. Screenshot analysis requires one-run consent and local-only Ollama, with pixels held in memory and redacted from durable activity/effects. Activity omits URLs/page content; model-facing tools cannot dispatch browser writes. The CDP launcher now strictly parses exactly one bounded port and one canonical browser path from DevToolsActivePort, fetches only exact loopback JSON metadata with redirects disabled, rejects endpoint changes, and requires a credential/query/fragment-free browser WebSocket URL bound to the same profile. Installed Windows Edge confirms the actual debugging listener is loopback-only. Broad OS-level network egress/profile isolation and remaining adversarial attachment/storage acceptance remain open | src/{api,browser-task,cdp,harness,storage,task-contracts}.ts; test/{browser-task,harness,cdp}.test.ts; production direct-CDP smoke; see TEST_RESULTS.md | Partial |
| 043 | Windows automation architecture | [ECHA.md](../../../ECHA.md#L283) | Separate `windows-rs` UIA sidecar with bounded authenticated named-pipe capability IPC, 128 MiB process memory cap, authenticated project-scoped routes, opaque short-lived targets, identity checks, cancellation, exact action review, one-use grants, server-side revoke and bounded outputs; visual capture and emergency stop remain | `TEST_RESULTS.md` live Windows actions and production CDP checks; Cargo tests/build | Partial |
| 044 | Windows UI Automation | [ECHA.md](../../../ECHA.md#L289) | Visible-window enumeration, bounded control-view trees and approval-gated `Document.SetValue` plus labelled Button/MenuItem invocation; an actual Notepad text-entry/save/readback workflow passed twice. Explorer and representative native-dialog coverage remain | `TEST_RESULTS.md`: live Notepad action/readback and authenticated app/CDP review/revocation; broader application coverage remains | Partial |
| 045 | Native Windows capabilities | [ECHA.md](../../../ECHA.md#L295) | Bounded semantic text entry and labelled native control invocation are implemented with exact target/name/bounds binding and explicit one-use approval. Clipboard, general keyboard/mouse, screenshots and system controls remain | `TEST_RESULTS.md` | Partial |
| 046 | Visual computer interaction | [ECHA.md](../../../ECHA.md#L301) | One-use project-scoped Windows window capture with foreground, identity, session, DPI, protection and password-tree checks. Bounded PNG validation and local preview with explicit approval, cancellation and revocation. | src/windows-uia.ts; native/windows-uia/src/windows_impl/capture.rs; test/windows-uia.test.ts; web/test/windows-uia-capture.test.ts; owned Windows fixture at 96 DPI | Partial — broader application compatibility, multi-monitor scaling, visual model mapping and closed-loop action verification remain. |
| 047 | Windows execution boundaries | [ECHA.md](../../../ECHA.md#L307) | Same-user/session, process identity and foreground checks; protected/elevated target rejection; project-scoped one-use approvals, revocation, cancellation and audited uncertain outcomes. Emergency stop cancels project operations, invalidates targets and revokes grants, with an explicit uncertain-action warning. Full privileged denial matrix and native interruption acceptance remain | [TEST_RESULTS.md](TEST_RESULTS.md), Windows UIA tests and production Edge controlled-transport smoke | Partial |
| 048 | Engineering environment | [ECHA.md](../../../ECHA.md#L315) | Bounded workspace read and explicitly approved atomic file replacement with rollback; process and Git execution pending | See TEST_RESULTS.md where applicable | Partial |
| 049 | Repository intelligence | [ECHA.md](../../../ECHA.md#L321) | Project workspace tools with traversal and symlink defenses plus expected-hash replacement and rollback | See TEST_RESULTS.md where applicable | Partial |
| 050 | Terminal engine | [ECHA.md](../../../ECHA.md#L327) | Bounded direct-process runner and interactive pipe-backed session with persistent output, project-isolated restore, interrupted-process recovery and no command replay; native ConPTY and environment controls pending | See TEST_RESULTS.md where applicable | Partial |
| 051 | Git engine | Bounded Git status, branch and conflict inspection; exact applied-patch commit preparation and explicit expiring one-use approval for local commits. Unrelated dirty work is preserved and uncertain ref/index publication requires inspection. Hash-bound file restoration uses the existing reviewed patch workflow. | src/workspace-git-{status,prepare,commit,api}.ts; test/workspace-git-{status,commit}.test.ts; web/src/ui/workspace-git-panel.tsx | Partial — remote synchronization, broader worktree operations and release-level acceptance remain. |
| 052 | Autonomous development workflow | [ECHA.md](../../../ECHA.md#L339) | Committed at `61ef30f` and hardened at `5d6f00f`: authenticated local stdio transport; schema-27 durable Codex run mappings; bounded task worker and task progress events; cloud-assisted-only API/Harness route; task UI engine selection that stays disabled without a verified profile; full-file review proposals with explicit approve/apply and ECHA verification handoff. Codex runs against a disposable text-only snapshot (200 files, 64 KiB/file, 4 MiB total) that excludes private/ignored paths, likely-secret content, links, binaries and oversized files. Every returned path must exist in the snapshot and match the original workspace's current hash; out-of-snapshot and changed-file results are rejected. The turn sends an explicit restricted read-only root, declines privileged approvals, rejects all command/file-change/MCP/browser/unknown action items from live notifications or the completed turn, and never records Codex output as test evidence. Startup requires a provisioned isolated profile, verified snapshot cleanup, App Server account metadata, Windows sandbox readiness, and allowed/denied synthetic-file probes against temp, user-profile and Codex-profile paths; the same boundary checks repeat on each task client. Fake-transport tests verify the task handoff, not production inference. The installed Windows App Server currently reports `windowsSandbox/readiness.status = notConfigured`; the live probe stops before command execution, account metadata and inference. Active-turn restart recovery and complete acceptance remain unverified. | `test/codex-workspace-snapshot.test.ts`; `test/codex-task-worker.test.ts`; `test/codex-run-storage.test.ts`; `test/codex-engine-api.test.ts`; `test/codex-engine-integration.test.ts`; `test/codex-profile.test.ts`; live no-inference readiness probe; see TEST_RESULTS.md | Partial |
| 053 | Independent engineering verification | Independent worker reviews bounded captured TypeScript syntax indicators and checks recorded evidence freshness. Developer UI exposes findings and source navigation. Private sources are excluded. | src/independent-workspace-review*.ts; test/independent-workspace-review.test.ts; web/src/ui/developer-files.tsx | Partial — broad seeded defects, visual, accessibility, performance and runtime review remain. |
| 054 | Dot-like personal agents | [ECHA.md](../../../ECHA.md#L353) | Schema 40 stores project-isolated agent profiles and immutable task-time context; authenticated CRUD/history APIs and the accessible TanStack workspace are integrated. Current local-only privacy overrides older cloud snapshots, and pause/archive/privacy changes reach other Harness processes through persisted policy checks. Two agents with separate goals and tasks were restored after an API restart; a real local Ollama task resumed by exact ID to `verifying` while the other remained queued. Personal memory, connected-app/tool grants, schedules, notifications, background execution, subagents and independent completion verification remain open. | `test/personal-agents.test.ts`; `test/harness.test.ts`; web API/query tests; production CDP smoke; actual Ollama restart inference in TEST_RESULTS.md and INFRASTRUCTURE.md | Partial |
| 055 | Background daemon | [ECHA.md](../../../ECHA.md#L359) | Schema 42 adds a default-off daemon setting and independent per-task background grant. A separately launched worker filters cloud providers, inherits only an allow-listed environment, accepts only loopback Ollama URLs, uses shared SQLite lease/policy checks, and journals start/stop events. Authenticated opt-in/grant/revoke routes are documented in OpenAPI. Stop and startup failures clear active identity. Unexpected child exit matches the exact persisted PID and task lease, quarantines pending effects and blocks interrupted work; expired daemon leases are reconciled before a replacement process can start, including after API restart. A persisted error suppresses monitor relaunch until explicit retry. Real OS child termination after an authorized task claim now verifies blocked work, uncertain-effect quarantine and no replay; transient SQLite failures in lifecycle callbacks are contained for later startup recovery. Production direct-CDP twice verified actual qwen2.5:3b completion-tool calls across UI/API closure and API restart, with tasks held in `verifying` for independent review. Home reads the persisted daemon endpoint and distinguishes off, enabled-but-starting, ready/idle and working states; it calls the daemon “Working” only when the live lease also has an `activeTaskId`. It shows only the server-authorized queued-task count and links to the actual controls. Unit tests cover the state distinctions; production CDP checks authenticated API agreement and rendered text contrast. Broader authorization, notifications and independent task completion remain | `test/personal-agent-background-daemon.test.ts`; `test/personal-agent-background-daemon-manager.test.ts`; `test/fixtures/personal-agent-daemon-crash-worker.ts`; Home/query tests; `web/scripts/smoke-cdp.mjs --production --personal-workspace-only`; see TEST_RESULTS.md and INFRASTRUCTURE.md | Partial |
| 056 | Automation engine | [ECHA.md](../../../ECHA.md#L365) | Schema 47 persists one-time and bounded daily/weekly local-time schedules with unique occurrence keys, request-hash idempotency, IANA zone, explicit overlap resolution, misfire policy and optional per-schedule local background permission. Authenticated TypeBox/OpenAPI API and Personal Agents UI create/list/disable schedules; the daemon promotes one due occurrence under its live lease and advances atomically. Restart, duplicate poll/request, skipped DST gaps (including an initial gap), overlap choices, misfire fast-forward/coalescing, disable, no-permission queueing and calendar exhaustion are tested. Production direct-CDP verifies the Dots-inspired schedule form, accessible weekdays, API persistence and live Activity summaries using a local fixture; no model inference occurred. Event-trigger scheduling, broader crash/revocation matrix and proactive notification acceptance remain | `test/schedule-time.test.ts`; `test/personal-agent-schedules.test.ts`; web API/query/activity tests; `web/scripts/smoke-cdp.mjs --production --personal-workspace-only`; see TEST_RESULTS.md | Partial |
| 057 | Durable execution | [ECHA.md](../../../ECHA.md#L371) | Schema 48 atomically persists a payload-free transactional outbox intent with the tool journal, fences one dispatch owner, records attempts, and reconciles uncertain results without replay. Inbox/task-effect contracts and accessible task/activity UI expose allow-listed delivery state only. Migration preserves legacy effects without fabricating outbox intents. A real detached-child test writes a local file before forced termination and proves recovery blocks the exact task, marks the effect/outbox uncertain and prevents same-key replay. Representative live third-party side effects, broader recovery/failure coverage and full gate remain open | `test/tools.test.ts`; `test/database-recovery.test.ts`; `test/project-inbox.test.ts`; `test/personal-agent-background-daemon-manager.test.ts`; web activity tests; see TEST_RESULTS.md | Partial |
| 058 | Proactive assistance | [ECHA.md](../../../ECHA.md#L377) | Partial bounded project-event triggers: schema 44 stores future-only, idempotent `task.failed`/`task.blocked` watches, linked follow-up tasks, notification state and quiet hours; schema 45 adds a durable round-robin cursor so trigger sets larger than one daemon page are not starved. Authenticated TypeBox API routes run through Elysia's Web handler behind the Hono auth/body-limit gateway. TanStack queries and the accessible Personal Agents workspace expose create/list/revoke, separate local-only unattended permission, notification controls and actual Activity events. Revocation disables future matches, cancels queued work, suppresses pending notices, removes grants, and persisted policy stops an active detached local run. Arbitrary monitored sources, recurrence, external/OS notifications and broader proactive policy remain open. | `test/personal-agent-event-triggers.test.ts`; `test/quiet-hours.test.ts`; `web/test/api.test.ts`; `web/test/query.test.ts`; `web/test/activity-events.test.ts`; production direct-CDP `--personal-agents-only` verified a real project task transition, persisted follow-up/activity events, UI revocation and mobile layout without starting inference; see `TEST_RESULTS.md` | Partial |
| 059 | Voice architecture | [ECHA.md](../../../ECHA.md#L385) | Partial browser-local Whisper STT plus explicit local Kokoro TTS. Pinned q8 models run in dedicated workers; push-to-talk feeds a reviewed transcript to the unsent draft, and assistant answers have an explicit “Read this answer aloud” action. Production direct-CDP verifies actual local Ollama Engineering inference and live browser Whisper preview while the durable task remains busy and cancellable. Speech-to-speech, spoken task delegation, full duplex and broader turn-taking remain open. | `web/scripts/verify-local-stt.mjs --offline`; `web/scripts/install-local-tts.mjs --verify-only`; production direct-CDP `--local-voice-only`, `--local-tts-only` and `--voice-during-task-only`; see TEST_RESULTS.md | Partial |
| 060 | Audio processing | [ECHA.md](../../../ECHA.md#L391) | Partial: permission-gated capture preserves the 30-second/15 MB limits and final local recording decode. A same-origin silent AudioWorklet performs bounded 20 ms RMS VAD (up to 30 seconds/32 segments/15 MB); one live local Whisper request and at most one pending segment are serialized, replaced and consumed PCM is zeroed, and an accessible transcript preview appears while push-to-talk remains pressed. Stop cancels live inference, flushes/zeros the worklet, stops tracks, and then transcribes the complete local recording before adding a reviewed draft. Production CDP with a public fake-microphone fixture and actual ECHA-routed Ollama `qwen2.5:1.5b` (HTTP 200, one run 5,632 ms) verified the live preview while the Engineering task remained running/cancellable, then final transcription after Stop; no ECHA audio mutation or external browser request occurred. Physical-device denial/disconnect/acoustics, wake word, duplex, barge-in, measured latency distributions and audible speaker output remain open. | `web/test/local-microphone-capture.test.ts` (18); `web/test/local-speech-vad-worklet.test.ts` (5); `web/test/local-speech.test.ts`; `web/test/local-speech-output.test.ts`; production direct-CDP `--local-voice-only`, `--local-tts-only` and `--voice-during-task-only`; see TEST_RESULTS.md | Partial |
| 061 | Conversational voice behavior | [ECHA.md](../../../ECHA.md#L397) | Partial voice/text switching: a user explicitly records, sees a local preview during capture, reviews the final transcript, and can explicitly ask ECHA to read a completed answer aloud. Speech output does not autoplay. The local transcript can be previewed while a real Engineering task remains busy; spoken commands do not yet dispatch autonomous tasks while conversation continues, and full duplex/turn-taking remain open. | Production direct-CDP `--local-voice-only`, `--local-tts-only` and `--voice-during-task-only`; see TEST_RESULTS.md | Partial |
| 062 | Voice privacy | [ECHA.md](../../../ECHA.md#L403) | Partial: visible permission-gated mic state, explicit capture/cancel, no silent recording, and local Whisper/Kokoro with remote model loading disabled. Pinned assets are served only by the authenticated loopback API; CDP observed revisioned same-origin GETs, no external browser request, no ECHA mutation/upload and no answer text in a request URL or body. Voice during an active local Engineering task made no audio mutation or external request. Output audio remains an in-memory Blob. Retention/settings, real hardware denial, actual speaker path and broader threat/privacy acceptance remain open. | `test/local-speech-model-api.test.ts`; `test/foundation.test.ts`; production direct-CDP `--local-voice-only`, `--local-tts-only` and `--voice-during-task-only`; see TEST_RESULTS.md | Partial |
| 063 | Multimodal input | [ECHA.md](../../../ECHA.md#L411) | Partial authenticated input covers text/code, PDF/Office, PNG/JPEG OCR, browser-local voice, and bounded local image understanding. For images, MIME/signature and size/dimension limits, Tesseract OCR, source references, cancellation/error mapping, scoped storage and server-only context are implemented. When local-only is selected, raw image bytes are sent only to a loopback Ollama model with live `/api/show` vision evidence; otherwise ECHA clearly falls back to OCR text and never forwards pixels to a cloud/text provider. Actual generated-image color identification passed through both authenticated ECHA streaming API and production chat UI. Camera, screen share, video frames and dataset input remain open; broader real-world vision quality is not established | `test/attachments.test.ts`; `test/ollama-vision.test.ts`; `test/vision-api.test.ts`; production direct-CDP `--image-attachment-only` and `--image-vision-only`; see TEST_RESULTS.md and INFRASTRUCTURE.md | Partial |
| 064 | Multimodal output | [ECHA.md](../../../ECHA.md#L417) | Persisted assistant answers can be saved as project-scoped Markdown artifacts. Authenticated APIs create/list/read/download/delete them; content is derived only from the saved assistant message, hashed, bounded to 256 KB and rendered by the existing safe Markdown preview. Actual local-only Ollama inference and production CDP verified exact source binding, replay idempotency, preview/download, reload, scoped deletion and Activity events. Image generation/editing, charts, diagrams, interactive output and DOCX/XLSX/PPTX/PDF creation remain open | `test/artifacts.test.ts`; web API/query/activity tests; `web/evidence/production-artifact-preview-cdp.png`; production CDP `--artifact-only`; see TEST_RESULTS.md | Partial |
| 065 | Image capabilities | [ECHA.md](../../../ECHA.md#L423) | Partial live capability discovery verifies loopback Ollama `/api/show` before offering a visual model. The local-only route binds bounded, signature-checked image bytes to the exact saved latest user turn; cancellation, request limits, provider failure and no cloud/text fallback are tested. UI clearly identifies verified local vision and the pixels-only-local policy; actual qwen3-vl:2b inference recognized shapes/colors in a generated PNG through the API and production UI. Image comparison, screenshots/documents on representative samples, generation/edit adapters, resize/convert and metadata policy, user-controlled references/deletion acceptance and model-quality evaluation remain | `test/ollama-vision.test.ts`; `test/vision-api.test.ts`; production direct-CDP `--image-vision-only`; see TEST_RESULTS.md and INFRASTRUCTURE.md | Partial |
| 066 | Application interface | [ECHA.md](../../../ECHA.md#L431) | Responsive React app with TanStack Query project-isolated task/activity/inbox data; Tailwind v4 and shared Radix/CVA shadcn-style controls. Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox use persisted APIs and SSE; Chat and Developer remain focused workspaces. Home prioritizes a project-backed event timeline, reports unresolved Activity tasks as open, keeps pending reviews separate, and preserves each task status instead of implying queued or waiting work is running, routes review items, and keeps quick task creation compact. Its background-status panel uses the authenticated daemon query and distinguishes off, starting, ready/idle and active-task execution; it shows the server-authorized queue count, refresh retry and a link to Personal Agents. Polling is fast while enabled and pauses when the page is hidden. The Activity Center merges its bounded recent/SSE feed with authenticated project-scoped older-history pages using exclusive sequence cursors, chronological page results and sequence deduplication, with accessible loading, retry and end states; it also shows project-scoped specialist assignments, persisted plan progress/current step and allow-listed latest events with exact task navigation, distinct successful-versus-uncertain browser outcome labels, bounded accessibility-inspection outcomes and accessible announcement of newly delivered summaries. Inbox routes real pending approvals and retains completed, human-reviewed personal-agent reports and notes with exact task links. Projects show selected-project counts and routes to existing task, conversation, memory, knowledge and agent work; Tasks shows real scheduled personal-agent work and ownership. Tasks supports safe queued pause/resume with project/revision checks and supervisor fencing. Production CDP verifies screen data, persisted task transitions, live event summaries, report approval, exact daemon-status/API agreement, Home-to-agent navigation, rendered contrast and mobile layout against real APIs/events. Connected Apps now displays authenticated local-browser availability, task-only permission scope, loopback boundary and the Tasks route; installed Edge CDP verified the card at 320 px. Existing 320/390 px navigation checks pass. Browser action producers, reconnect/OAuth, Shell, onboarding, themes, unified project instructions/files/conversations/agents and full assistive-technology/performance gates remain. Inbox clarification controls answer or dismiss persisted questions for the exact task, then offer separate continuation only after the API confirms the task is queued. Accessible desktop/mobile UI and the built direct-CDP flow passed with a deterministic local adapter; production inference was not used. | `web/scripts/smoke-cdp.mjs --production --personal-workspace-only`; `web/scripts/smoke-cdp.mjs --production --browser-link-only`; `web/scripts/smoke-cdp.mjs --production --image-vision-only`; Home/query/activity/project/task/Inbox tests; see TEST_RESULTS.md | Partial |
| 067 | Conversation experience | [ECHA.md](../../../ECHA.md#L437) | Streaming, cancellation, reload, search, project scoping, transcript-copy branches, edit/regenerate, rename, archive/restore, Trash/restore/purge, temporary chats and durable attachments have coverage. Schema 24 stores validated attachment bytes/chunks and idempotency; schema 25 stores assistant feedback; schema 26 stores conversation modes and message-to-task links. Chat resolves attachment context only from saved scoped user messages. Assistant citations use short-lived exact-answer/project/conversation receipts and hash-bound previews. Feedback is idempotent; reasoning controls use advertised capability metadata. Accessible drag/drop shares the picker allowlist, 2 MB cap and ten-file limit. Persisted Chat/Research/Engineering modes route through backend behavior: Research requires verified indexed evidence, supports citations in structured output and does not call a provider without evidence; Engineering links a saved text message to an exact durable task, applies the 10,000-character task bound, and routes edits, Stop and task-create cancellation through the task lifecycle. Computer and Personal Agent remain visibly unavailable. Direct-CDP coverage verifies mode selection, Research citations, task linkage, Engineering edit branches, cancellation during inference and task creation, reload and mobile layout. Broader keyboard-only, assistive-technology and release acceptance remain | Root storage/API/provider tests, web API tests and production direct CDP; see TEST_RESULTS.md | Partial |
| 068 | Rich response rendering | [ECHA.md](../../../ECHA.md#L443) | Sanitized GFM Markdown renders progressively during active streams; animation-frame coalescing and the isolated external store limit workspace repaint work. Saved fenced blocks lazily load one Shiki core with an explicit 26-language allowlist and GitHub Light grammar/theme chunks; tokens use React text spans, strict color validation and WCAG AA contrast filtering. Active streams remain unhighlighted and large blocks fall back to plain text. Saved inline/display math uses `remark-math`, `rehype-katex` and KaTeX 0.19.1 pinned by the web workspace override. `trust:false`, `maxExpand:1000`, `maxSize:10`, raw-HTML skipping and the existing link policy prevent math commands from injecting links, images, HTML or arbitrary classes. Output contains semantic MathML; display equations are named keyboard-focusable groups and wide equations scroll inside the message. Streams pass `renderMath=false` and retain literal delimiters. Project source previews remain hash-bound; assistant citations are bounded and answer-scoped. Images/audio output, charts/Mermaid, interactive forms/tool results, virtualized history and comprehensive assistive-technology acceptance remain | `web/test/markdown.test.ts`; `web/scripts/smoke-cdp.mjs --production --markdown-only`; citation/knowledge tests; see TEST_RESULTS.md | Partial |
| 069 | Dynamic generative UI | [ECHA.md](../../../ECHA.md#L449) | Partial: saved assistant responses support the strict version-1 `echa-ui+json` allowlist for text, cards, tables, charts, diagrams, progress, accessible typed forms, review-only buttons, previews, galleries, fixed arithmetic calculators, comparisons and standalone HTML mini-apps. TypeBox rejects unknown versions/components/actions, executable properties, malformed JSON, oversized input and inconsistent references; native responses render as accessible React controls and streaming remains inert. HTML mini-app code stays dormant until explicit launch, then is held only in bounded process memory behind a 256-bit, one-use, two-minute URL and runs with `sandbox="allow-scripts"`, opaque origin and restrictive document CSP. There is no host bridge or shared conversation, project, API-token, DOM or browser-storage access. Production direct CDP verified real script execution, denied host DOM/storage access, blocked fetch, ignored postMessage, keyboard calculator/form behavior and mobile layout. The isolated app can navigate its own frame away from ECHA, so the UI warns users not to enter secrets or personal data. One actual local-only Ollama qwen2.5:3b response generated a valid interactive calculator; wider model-output quality and complete assistive-technology acceptance remain | `test/sandbox-html-app-api.test.ts`; `web/test/generative-ui.test.ts`; `web/scripts/smoke-cdp.mjs --production --generative-ui-only`; `--generative-ui-live-only`; `web/evidence/generative-ui-cdp.png`; `web/evidence/generative-ui-mobile-cdp.png`; `web/evidence/generative-ui-live-cdp.png`; see TEST_RESULTS.md | Partial |
| 070 | Artifact workspace | [ECHA.md](../../../ECHA.md#L455) | Partial: project-scoped Markdown library/editor with immutable version snapshots, UTF-8/hash verification, atomic expected-version saves, idempotent replay, stale-write protection, bounded diffs, restore-as-new-revision, undo/redo, safe preview, export and scoped delete. Exact-version PDF, DOCX, XLSX and PPTX exports validate authenticated project/artifact/revision scope, cancellation, resource bounds and safe headers. Office generators omit raw HTML and external link/image resources; generated files reopen through ECHA's parser. DOCX has representative Microsoft Word rendering; Excel opened/rendered the workbook with formula-like strings remaining inert text. PPTX is a bounded text-only Markdown renderer isolated in a worker thread; abort terminates generation, nested lists preserve order, and one representative PowerPoint deck was opened/rendered. Root/API/UI and live production CDP verify historical-version download across all four formats with actual local Ollama inference. Charts/diagrams, tagged-PDF accessibility, broader structure/render quality and complete artifact acceptance remain open | `src/artifact-pdf.ts`, `src/artifact-docx.ts`, `src/artifact-xlsx.ts`, `src/artifact-pptx.ts`, `src/artifact-pptx-worker.ts`; corresponding root/client tests; production CDP `--artifact-only`; `web/evidence/project-artifact-pptx-cdp.png`, `web/evidence/project-artifact-pptx-powerpoint-check.png`; see TEST_RESULTS.md | Partial |
| 071 | Developer workspace | [ECHA.md](../../../ECHA.md#L461) | Task-bound file browsing, editing, reviewed patches, Git comparison, Monaco diagnostics, bounded TypeScript builds, isolated Node tests and source-bound verification history are integrated. Explicit completion rechecks current build and test evidence. The local test runner supports TypeScript and the workspace displays the real Git branch and commit. Applied patches can be restored through new hash-bound reviewed proposals. Saved self-contained HTML previews and queued task follow-ups are integrated. Follow-up history is restricted to local-only native runs. General project execution and full engineering acceptance remain open. | test/workspace-validation.test.ts, test/workspace-isolated-tests.test.ts, production direct-CDP and live local inference; see TEST_RESULTS.md | Partial |
| 072 | Project workspaces | [ECHA.md](../../../ECHA.md#L467) | Project list/create/select screen and persisted project-scoped tasks, activity, inbox, memory, plugin catalog and personal-agent activity. Projects displays live task, conversation, memory, knowledge-file and agent counts with accessible routes into existing screens. Revisioned instructions have bounded schema-52 storage, authenticated compare-and-swap API, an accessible project-scoped editor, chat/stream/native Harness context, Unicode bounds, restart persistence, stale-write recovery and navigation/cache safeguards. Codex App Server task prompts receive only the authenticated task project's bounded saved instructions as JSON-framed, lower-priority untrusted context when cloud-assisted Codex is explicitly selected. The current Projects screen also lists project-owned non-temporary conversations and bounded artifact metadata using project/view-keyed cancellable queries, with loading/empty/retryable error states and exact Chat/Artifacts navigation. A non-first artifact remains selected on initial mount; project switching clears stale selection. Production direct-CDP verifies A/B isolation, both exact destinations, metadata-only rows, and stacked 390px layout without horizontal overflow. Fake-transport A/B isolation, hostile-context, fixed sandbox/no-network and reviewable-hash proposal tests pass. The selected-project content panel now lists up to 100 authenticated metadata-only indexed sources with relative safe paths and no file content or absolute workspace roots; source rows navigate to the Developer preview only after project/ID/hash revalidation. Broad project files/agents, live Codex account/inference and overall workspace gates remain open | Root/web suites, focused Projects/Query tests, Codex fake-transport tests, and production direct-CDP project contents; see TEST_RESULTS.md | Partial |
| 073 | Voice interface | Local push-to-talk with streaming transcript previews, input-device selection, an accessible local input meter and explicit playback interruption. Capture pauses active speech playback and blocks concurrent local playback until capture ends. | web/src/ui/{push-to-talk,local-speech-output}.tsx; web/src/voice/local-microphone-capture.ts; web/src/voice/{speech-playback,microphone-devices}.ts; web/test/*speech*; web/test/microphone-devices.test.ts | Partial — a real local inference and WAV-fixture browser check verified simultaneous task interaction and simulated permission denial. Physical microphones and continuous voice remain unverified. |
| 074 | Agent dashboard | [ECHA.md](../../../ECHA.md#L479) | Home and Activity present persisted project events, exact task links, live updates and review decisions. The timeline filters loaded updates by task, category and visible text with accessible counts and clear controls. Tasks preserves selected details outside filters and supports keyboard focus and mobile navigation. | web/src/ui/activity-center.tsx; web/src/ui/activity-filters.ts; web/test/activity-filters.test.ts | Partial — broader dashboard and assistive-technology acceptance remain. |
| 075 | Accessibility and performance | [ECHA.md](../../../ECHA.md#L485) | Workspace navigation exposes `aria-current`, labelled forms, status/error regions, live-update connection state and keyboard-operable task links. Production CDP checks each of five mobile quick-navigation targets for distinct accessible name, one-row placement, non-overlap and ≥48 px touch height at 390 px and 320 px, plus no horizontal page overflow. The Home quick-task form is labelled; report decisions use named approve/decline controls; mobile review actions are tested at ≥44 px without horizontal overflow. Activity announcements use a polite live region for newly delivered safe summaries. Earlier UI gates cover focus and rendered contrast. Production Edge CDP verifies keyboard action search, focus restoration, activity filtering, exact older-message navigation and internal conversation scrolling. Full screen-reader, keyboard-only, performance budget and load acceptance remain | Production direct-CDP personal workspace flow; see TEST_RESULTS.md | Partial |
| 076 | Local execution | [ECHA.md](../../../ECHA.md#L493) | Task-bound local workspace reports actual host, OS, resources, directory and permission policy. Task starts journal the local execution policy for the engineering timeline. Full execution and recovery acceptance remains open. | test/execution-host.test.ts and production direct-CDP; see TEST_RESULTS.md | Partial |
| 077 | Cloud execution | [ECHA.md](../../../ECHA.md#L499) | Scoped text-summary worker registration, leased jobs, heartbeat, review and revocation over optional TLS gateway. Local-only project policy rejects remote access and invalidates outstanding workers and leases. | src/remote-workers.ts; test/remote-workers.test.ts; docs/REMOTE_WORKERS.md; loopback HTTP worker integration | Partial — external hosting, cost, uptime and broader distributed execution remain unverified. |
| 078 | Remote workers | [ECHA.md](../../../ECHA.md#L505) | Project-scoped text workers, expiring credentials, exclusive leases, heartbeat, revocation, reviewed recovery, input capacity matching and an opt-in TLS gateway are integrated. General remote execution and external deployment remain open. | test/remote-workers.test.ts, production direct-CDP and docs/REMOTE_WORKERS.md | Partial |
| 079 | Execution environments | [ECHA.md](../../../ECHA.md#L511) | src/execution-environments.ts, src/workspace-isolated-tests.ts, src/api.ts, web/src/ui/developer-files.tsx | test/execution-environments.test.ts, test/workspace-browser-api.test.ts | Partial — explicit capability and availability checks for task-bound container tests; broader environment execution remains open. |
| 080 | Security architecture | [ECHA.md](../../../ECHA.md#L519) | Authenticated loopback API foundation only | See TEST_RESULTS.md where applicable | Partial |
| 081 | Approval system | [ECHA.md](../../../ECHA.md#L525) | Task scoped approvals are time limited, proposal bound, revocable and surfaced through a review UI | See TEST_RESULTS.md where applicable | Partial |
| 082 | Prompt-injection defense | [ECHA.md](../../../ECHA.md#L531) | src/harness.ts rejects tool calls absent from the current advertised set | test/prompt-injection.test.ts, test/harness-mcp.test.ts | Partial — workspace, local browser and MCP injection fixtures verified. Broader untrusted sources and adversarial coverage remain. |
| 083 | Secrets management | [ECHA.md](../../../ECHA.md#L537) | src/secret-redaction.ts, src/tools.ts, src/harness.ts, packaging/manage.ps1 | test/secret-redaction.test.ts, scripts/test-release-install.mjs | Partial — common credential redaction, DPAPI local token rotation and worker revocation verified. Broad secret lifecycle and telemetry scanning remain. |
| 084 | Privacy controls | [ECHA.md](../../../ECHA.md#L543) | Project privacy policy, cloud disclosure, bounded project export, opt-in local diagnostics, memory event scrubbing and index deletion | test/project-export.test.ts, test/privacy-recovery.test.ts, test/diagnostics-api.test.ts, production CDP data controls | Partial — wider data routing and backup retention acceptance remain. |
| 085 | Authorized cybersecurity capabilities | [ECHA.md](../../../ECHA.md#L549) | Explicitly authorized local read-only JavaScript/TypeScript syntax review with bounded native workspace access and a required prior result. | src/secure-code-review.ts, test/secure-code-review.test.ts, web/test/tasks-security-review.test.ts | Partial — broader defensive assessment and acceptance remain. |
| 086 | Reliability engine | [ECHA.md](../../../ECHA.md#L557) | Bounded provider retries, deadlines, cancellation and fallback now include per-provider inference circuit breakers with single half-open recovery. Browser forced termination immediately rejects pending CDP commands. | test/provider-circuit-breaker.test.ts, test/cdp-termination.test.ts, focused installed Edge recovery | Partial — wider fault injection, resource exhaustion and release gates remain. |
| 087 | Verification engine | [ECHA.md](../../../ECHA.md#L563) | Workspace evidence is independently rechecked and completion records method, revision and evidence hash atomically. Saved artifact revisions have bounded integrity and ancestry checks, retained receipts and an independent browser hash check. Human-reviewed reports retain their explicit review path. | test/tasks.test.ts, test/artifact-verification.test.ts, web/test/artifact-receipt-check.test.ts | Partial — broader semantic and evidence verification remain. |
| 088 | Observability | [ECHA.md](../../../ECHA.md#L569) | Opt-in bounded local request, task, tool, model and optional daemon queue/worker spans; validated Responses token counts. Detached daemon diagnostics remain process-local. | test/local-diagnostics.test.ts, test/model-diagnostics.test.ts, test/personal-agent-background-daemon.test.ts | Partial — comprehensive instrumentation, detached transport and operational acceptance remain. |
| 089 | Performance engineering | [ECHA.md](../../../ECHA.md#L575) | Bounded SQLite benchmarks and opt-in browser timing samples provide descriptive p50/p95 and long-task measures. Local JSON comparison shares validation and normalization between the CLI and diagnostics UI. An opt-in literal-loopback streaming benchmark measured real Ollama latency and client resources. Browser workload and hardware comparability remain unverified. | scripts/benchmark-storage.ts; scripts/compare-browser-timing.mjs; web/src/ui/browser-timing-*; test/browser-timing-comparison.test.ts; web/test/browser-timing-compare.test.ts | Partial — voice, GPU/resource and representative release baselines remain. |
| 090 | Persistence schema | [ECHA.md](../../../ECHA.md#L583) | SQLite schema 58 with versioned migrations, reversible conversation lifecycle, owner-scoped task leases, immutable plans, durable specialist reports/reviews, supervisor recovery/synthesis records, project-isolated personal agents, default-off daemon authorization, local event journals, daily/weekly schedules and unique occurrences, transactional side-effect outbox with payload-free uncertain review, integrity checks and validated backup/restore; remaining product entities and full release gates remain | [TEST_RESULTS.md](TEST_RESULTS.md) | Partial |
| 091 | Event architecture | [ECHA.md](../../../ECHA.md#L589) | Version 1 envelope, task correlation, ordered event journal, Last-Event-ID replay through restored API, and browser consumption; broader typed event families and deduplication gates pending | [TEST_RESULTS.md](TEST_RESULTS.md) | Partial |
| 092 | API architecture | [ECHA.md](../../../ECHA.md#L595) | Authenticated Hono REST and TypeBox generated OpenAPI cover project privacy, export, memory correction, diagnostics and artifact verification with shared schemas. | test/privacy-contracts.test.ts, test/project-export.test.ts, test/memory-correction.test.ts, test/artifact-verification.test.ts | Partial — full route-family and transport contract coverage remains. |
| 093 | Proposed monorepo | [ECHA.md](../../../ECHA.md#L603) | New root scaffold; complete monorepo pending | See TEST_RESULTS.md where applicable | Partial |
| 094 | Testing strategy | [ECHA.md](../../../ECHA.md#L611) | Latest root suite 523/523 and web suite 178/178 pass; focused actual-browser task integration 2/2 passes; root/web typechecks, production builds and dependency audits pass. Production direct-CDP verifies exact historical Markdown-to-PDF/DOCX/PPTX exports with real local inference, and Microsoft Office performed representative render checks. The browser task integration used a deterministic local adapter, not live inference. Provider reliability, full screen-reader/performance acceptance, physical microphone/speaker, live edit/regenerate and broad workload evaluations remain | [TEST_RESULTS.md](TEST_RESULTS.md) | Partial |
| 095 | Agent evaluation framework | [ECHA.md](../../../ECHA.md#L617) | Versioned dataset 1.1.0 adds exact structured output, instruction and read-only permission cases. The runner retains bounded answer-shape and tool-effect diagnostics, with strict scoring. Live local qwen2.5:1.5b scored 1/5. | src/agent-evaluation.ts, test/agent-evaluation.test.ts | Partial — broader modality datasets, quality and live provider comparisons remain. |
| 096 | Phase-level testing | Reviewed test selections for all 19 phases with bounded execution, cancellation, structured summaries and explicit unverified gate status. | scripts/test-phase.mjs; scripts/phase-test-manifest.mjs; test/phase-test-manifest.test.ts | Partial — phase-wide integrated acceptance, hardware and external dependencies remain. |
| 097 | Development phases | [ECHA.md](../../../ECHA.md#L631) | All 19 phases remain incomplete. The Windows native shell and release inventory are verified slices of Phase 18. | [TEST_RESULTS.md](TEST_RESULTS.md), [QUEUE.md](QUEUE.md) | Partial — no full phase acceptance has been established. |
| 098 | Operating instructions | [ECHA.md](../../../ECHA.md#L639) | Implementation started | See TEST_RESULTS.md where applicable | Partial |
| 099 | Progress management | [ECHA.md](../../../ECHA.md#L645) | Checkpoint documents and state started | See TEST_RESULTS.md where applicable | Partial |
| 100 | Failure handling | [ECHA.md](../../../ECHA.md#L651) | Initial test failure diagnosed and fixed | See TEST_RESULTS.md where applicable | Partial |
| 101 | Completion discipline | [ECHA.md](../../../ECHA.md#L657) | Verified foundation evidence recorded | See TEST_RESULTS.md where applicable | Partial |
| 102 | Final deliverables | [ECHA.md](../../../ECHA.md#L663) | Windows x64 format 2 package includes the Tauri desktop shell, managed launcher, runtime and six SBOMs. Isolated WebView2 startup and package inventory were verified. Uninstall checks the inventory and preserves user data. | native/desktop-shell/; packaging/; scripts/build-release.mjs; scripts/verify-release.mjs; scripts/test-release-install.mjs | Partial — unsigned package, clean-machine installation and full product acceptance remain open. |
| 103 | Final product acceptance | [ECHA.md](../../../ECHA.md#L669) | Release inventory explicitly reports acceptance as false while product gates lack evidence. | scripts/check-acceptance.mjs; scripts/verify-release.mjs | Partial — full end-to-end product acceptance remains open. |
| 104 | Final directive | [ECHA.md](../../../ECHA.md#L675) | Persistent queue and evidence records track outstanding requirements and phase gates. | [QUEUE.md](QUEUE.md), [state.json](state.json) | Partial — completion requires all applicable acceptance gates. |
### 2026-12-14 browser-download evidence supplement

The existing REQ-038–042 rows remain **Partial**. The following newly verified browser download slice closes only the exact bounded download gate; it does not close broader CDP capability, network-isolation, browser interaction, accessibility or product acceptance.

| Requirement | New evidence | Status |
|---|---|---|
| 038 | An exact approved loopback link downloads through the isolated Chrome/Edge CDP session and authenticated task API; no Playwright or Selenium is used. | Partial |
| 039 | Fetch response interception and IO stream reads are negotiated and checked before use. Actual installed-browser tests cover success, byte-cap rejection, declared-length truncation and cancellation. | Partial |
| 040 | Tasks exposes a one-time review of the exact local link, filename, type and byte limit, then a single-use authenticated save handoff. The UI test clicks Save and confirms byte-identical output. | Partial |
| 041 | The download binds a fresh observed anchor and exact 200 response; redirect, unsupported metadata, malformed content, cancellation and uncertain outcomes fail closed. Temporary staging is removed, one-time receipts are project/task scoped and expiring, and uncertain dispatch is never replayed. | Partial |
| 042 | File content is capped at 512 KiB, restricted to TXT/CSV/JSON/PDF, checked against the reviewed name/type and content structure, held in transient storage and omitted from model context and durable activity. Activity contains only a redacted outcome. | Partial |

### 2026-12-14 REQ-066 / REQ-074 Dots-inspired Home-to-Inbox journey — source 030792b

This advances only the integrated UI and Activity Center evidence. The requirement rows above remain **Partial**, and the release contract remains open.

| Requirement | Verified slice | Evidence | Status |
|---|---|---|---|
| 066 | The built application opens Chat to choose an available local model, creates a task with the Home composer, and presents the same saved task through Activity and Tasks before its Inbox outcome. | `node web/scripts/smoke-cdp.mjs --production --dots-agent-journey-only`; installed Chromium through direct CDP; 390px Inbox check. | Partial |
| 074 | Activity displays the persisted task event and its exact task link. The same Harness task creates a saved question; Inbox saves the user's answer without executing automatically, and a separate Continue action resumes that exact task into independent verification. | Built UI/API and isolated SQLite; no browser runtime errors. Deterministic local adapter confirmed the selected model, non-streaming tool request shape, two-turn answer context and exact task state. | Partial |

The test adapter is not production inference evidence. The broader screen-reader/performance gates, provider quality, notification behavior, and all remaining ECHA requirements are still open.

### 2026-12-14 Phase 8 / REQ-041 safe JavaScript dialog handling

| Requirement | New evidence | Status |
|---|---|---|
| 038 | Required dialog command/event negotiation is checked before connecting to an installed browser; isolated Chrome/Edge runs remain direct-CDP and local-only. | Partial |
| 039 | Installed Edge verifies allow-listed alert, confirm, prompt and beforeunload outcomes. Synthetic unknown/failure coverage verifies fixed-value reporting and exact-target/browser/CDP cleanup escalation. | Partial |
| 041 | Dialogs are always dismissed with accept=false; page messages and prompt defaults are never stored. Async dialogs abort the exact Harness run before a later tool can execute; Activity contains only task ID, outcome and safe dialog type. | Partial |

### 2026-12-14 REQ-066 / REQ-074 — project-scoped Activity history — source `468db50`

| ID | Acceptance exercised | Evidence | Status |
|---|---|---|---|
| 066 | Authenticated Hono route serves ascending pages with a strict exclusive sequence cursor. Activity combines those pages with the bounded recent feed and real SSE events, deduplicates by sequence, and exposes accessible loading, retry, end and older-page states. | Root API/storage/OpenAPI tests; web client/query/UI tests; production direct-CDP `--personal-workspace-only` on installed Edge. | Partial |
| 074 | A saved task older than the recent 100-event window is found only after loading history pages; a new live event remains at the top during retry and pagination, without duplicate sequence rows. Mobile control meets the 44px target and the 390px timeline has no horizontal overflow. | `web/scripts/smoke-cdp.mjs`; 624 root and 208 web tests; no model inference in this smoke. | Partial |

The UI smoke used the real isolated ECHA API, SQLite event store, authenticated routes and SSE stream. Only the injected history outage was synthetic. No provider inference was run.

## 2026-12-18 execution and interface evidence

| ID | Additional evidence | Status |
|---|---|---|
| 050 | Real Windows ConPTY helper, bounded resize/input, environment filtering, process-tree cleanup and UTF-8 streaming. Git object inspection passed with SHA-1 and SHA-256 repositories. The API restricts input to object IDs and the read-only xterm display has a plain-text transcript. Edge verified a real Git result and resize. General shell execution remains unverified. | Partial |
| 066 | Home uses the local-time greeting and exposes completed tasks. Settings persists system/light/dark appearance. Edge verified theme persistence and representative surfaces. Full contrast and assistive-technology review remains open. | Partial |
| 078 | Schema 62 stores idempotent owner review decisions. A retry creates a distinct job, and old leases remain fenced. The Developer UI and production Edge smoke verified review, retry, cancellation and persistence with real SQLite/API. External hosting remains open. | Partial |
| 086 | Uncertain remote work requires an explicit durable decision. Focused restart, authorization, conflict and privacy tests passed. Remote computation already delivered cannot be recalled. | Partial |
| 035 | Saved-source preview receives keyboard focus and restores it to the originating control on Escape or close. Edge verified the flow with seeded source snapshots. | Partial |
| 066 | The workspace action palette searches active project chat messages and indexed files with cancellation and bounded results. File previews verify the selected hash and line range in a scoped dialog. Focus returns to the palette opener. | Partial |

## 2026-12-18 workspace history and connector evidence

| ID | Additional evidence | Status |
|---|---|---|
| 029 | Google Calendar supports explicit desktop OAuth setup with PKCE, loopback state validation and Windows user-scoped DPAPI storage. Existing grants can refresh access tokens and can be revoked with separate confirmation. Local disconnect leaves the grant intact. Controlled token exchanges and a real DPAPI round trip passed. Live Google authorization and revocation remain unverified. | Partial |
| 066 | Chat opens an optional artifact/task panel backed by real project data. Its divider supports keyboard and pointer resizing with a saved width. Narrow layouts use a full-width panel with focus restoration. Production Edge verified the panel and workspace search across two projects. | Partial |
| 067 | TanStack Virtual measures and bounds mounted conversation rows, retaining focused and edited rows. A scoped target window and forward pagination support older search results. Edge verified a 2,200-message fixture, exact focus, pagination, live append and preserved reading position. Archived and trash search retain their previous bounded navigation. | Partial |
| 072 | Schema 63 backfills and maintains a secure-delete FTS5 index of active, non-temporary project messages. Archive, trash, deletion and edits update the index. Active search reaches beyond 2,000 messages; short queries scan the project-scoped document index. Authenticated window routes enforce project and lifecycle scope. | Partial |

| ID | Additional evidence | Status |
|---|---|---|
| 033 | Explicit semantic index builds warm the local model with synthetic input and verify identity before publishing. A live 16-file, 22-query project corpus completed without failures after two degraded runs. This small corpus does not establish production retrieval quality. See [evaluation](../PROJECT_RETRIEVAL_EVALUATION.md). | Partial |
| 035 | Schema 64 retains publisher-declared publication dates and provenance on immutable snapshots. Comparison exposes bounded cross-host repeated-sentence cues with hash-bound previews and copying warnings. Independent publisher verification and broad claim support remain open. | Partial |
| 066 | Virtual history announces newly saved turns separately from history navigation. Comparison validates provenance and invalidates stale source versions and mismatched preview references. | Partial |
| 078 | An opt-in local Ollama processor completed one real isolated worker job with cloud disabled. It checks model identity before and after inference. External deployment and general remote execution remain open. | Partial |

| 077 | An optional non-root, read-only text-worker container and a worker-only nginx TLS configuration are supplied. The built container completed a synthetic job over a real local TLS gateway. External hosting and network policy remain unverified. | Partial |
| 078 | The actual container claimed and completed a scoped job and exited after credential revocation. The native TLS gateway is tested. nginx has static checks only. General remote execution remains open. | Partial |

| 050 | Bounded process termination now has a watchdog and reports uncertain outcomes. The API, stored activity and UI distinguish uncertainty and omit output from durable terminal events. Broader terminal execution remains open. | Partial |
| 066 | Secondary workspaces and Windows settings load on demand. Production Edge verified navigation and deferred chunks. Large editor chunks and full accessibility acceptance remain open. | Partial |
| 071 | Exact selected Node test paths run in the isolated container and cannot satisfy full-suite verification. Bounded independent TypeScript review detects captured local module contract errors. Production Edge verified the review and selection controls. Broader engineering acceptance remains open. | Partial |
| 086 | Terminal timeouts and cancellations expose uncertainty and preserve safe outcome metadata. Focused process tests passed. Broader resource exhaustion and fault acceptance remain open. | Partial |

| 079 | Container cleanup verifies ownership and removes by immutable ID. Unconfirmed cleanup is reported in the API and project Activity. Full environment execution remains open. | Partial |
| 078 | The nginx configuration passed isolated TLS, worker-route, denial and untrusted-upstream checks using real containers. Public hosting remains unverified. | Partial |
| 098 | An isolated pre-cleanup Windows package passed inventory, installation, runtime and uninstall checks. Signing and clean-machine validation remain open. | Partial |

| 060 | Explicit capture supports opt-in playback interruption when local detection and applied echo cancellation are available. Production Edge verified synthetic fallback and cancellation. Device latency and real barge-in remain open. | Partial |
| 061 | Playback can be interrupted during explicit push-to-talk. The browser smoke verified default-off consent and safe fallback with a synthetic stream. Natural turn-taking and spoken delegation remain open. | Partial |

| 065 | Local PNG/JPEG conversion and bounded resizing strip metadata. Equal-dimension pixel comparison reports exact differences and optionally returns a grayscale image. Production Edge verified the consented flows with synthetic images. Generation, editing and representative quality remain open. | Partial |

| 065 | An opt-in loopback image generation adapter validates and re-encodes one PNG. The authenticated project API and Artifacts interface provide bounded settings, consent and cancellation. A controlled HTTP fixture verifies the integrated path. Live model inference and image editing remain open. | Partial |

| 065 | Local img2img editing connects bounded PNG/JPEG source selection to a consented authenticated API and a loopback service. Source and output metadata are stripped. Production Edge and HTTP fixture tests passed. Live image-model quality and service behavior remain unverified. | Partial |

| 064 | Editable chart and directed-diagram data renders to bounded self-contained SVG through authenticated project routes. Production Edge verified previews and download controls. Broader multimodal output acceptance remains open. | Partial |
| 070 | Artifacts offers bounded bar/line chart and directed-diagram authoring, accessible SVG descriptions, validation, preview and download. Dense graph crossings remain possible. | Partial |

| 063 | Chat supports explicit camera and screen frame capture with track cleanup and bounded draft staging. Optional local FFmpeg extracts a PNG from a bounded MP4 through a consented authenticated project route. Production Edge and real FFmpeg synthetic-video tests passed. Physical devices and broader datasets remain open. | Partial |
| 065 | Camera, screen and video frames can be reviewed as local chat image attachments. Scope changes discard pending capture. Device and real-world visual quality acceptance remain open. | Partial |
| 063 | Artifacts profiles consented local UTF-8 CSV/TSV files through an authenticated project route. It reports bounded types, missing values, formula-like counts and numeric summaries without evaluating or returning cell values. Production Edge verified the real local API and scope cleanup. Broader multimodal acceptance remains open. | Partial |
| 061 | Explicitly reviewed voice transcripts can create an idempotent queued task and separately start or cancel a restricted local-only run while chat continues. Live Ollama 1.5b reached independent review. Physical voice and natural duplex remain open. | Partial |
| 063 | Browser-local PCM16 WAV import supports bounded normalization and reviewed transcript staging without audio upload. Production Edge used synthetic audio and a deterministic transcription worker. | Partial |

## 2026-12-18 recovered vertical slices

| Requirement | Evidence | Status |
|---|---|---|
| 060 | Explicit foreground wake listening checks a standalone phrase locally for up to 25 seconds and releases capture on detection, cancellation, settings closure or page hiding. Production Edge verified synthetic capture and cleanup. Live recognition, background listening and device latency remain open. | Partial |
| 070 | Typed chart and diagram previews export bounded PNG files through authenticated project routes. Production Edge verified actual downloads and dimensions. | Partial |
| 083 | Explicit saved-revision scans return hash-bound credential categories without values. New durable activity events are redacted and checked before persistence. Scoped file scanning is available through the CLI. Historical records, arbitrary secrets and complete telemetry coverage remain open. | Partial |

| Requirement | Evidence | Status |
|---|---|---|
| 064 | Chart and diagram previews expose captioned tables and directed relationship lists. Tagged PDF exports have logical structure verified using PDF.js. | Partial |
| 070 | Tagged PDF structure survives tested page breaks; chart and diagram PNG export and accessible text alternatives are available. PDF/UA validation and broader visual acceptance remain open. | Partial |
| 075 | Isolated production API startup and synthetic long-conversation HTTP response benchmark passed configured p95 budgets. UI and assistive technology performance remain open. | Partial |

## 2026-12-18 additional verified slices

| Requirement | Evidence | Status |
|---|---|---|
| 072 | Authenticated, explicitly selected workspace metadata export includes bounded conversation, artifact and personal-agent metadata and instruction status. Text bodies are excluded. Production Edge verified download and selection. | Partial |
| 075 | Production Edge benchmark measured workspace navigation and a 1,000-message conversation against configured budgets. Screen-reader and broader hardware acceptance remain open. | Partial |
| 078 | Remote worker completion rejects recognized credential-bearing results without consuming the lease. External deployment and general execution remain open. | Partial |
| 083 | Remote result filtering covers recognized credential formats. Unknown formats and comprehensive lifecycle coverage remain open. | Partial |
| 092 | OpenAPI covers visual artifact, secret scan, workspace metadata, dataset and video frame routes with focused authenticated contract tests. Other route families remain open. | Partial |
| 102 | Format-aware release verification checks launcher, recovery and runtime dependencies. Clean-machine signing and full product acceptance remain open. | Partial |

## 2026-12-18 project decisions, routing and API contracts

| Requirement | Evidence | Status |
|---|---|---|
| 010 | Project model preferences persist with revision checks. Routing enforces current privacy and capabilities and supports soft fallback. Live bounded Ollama probes passed. | Partial |
| 072 | Projects links to exact agents and tasks and exposes unresolved decisions with navigation to review and Inbox. Production Edge verified the workflows. | Partial |
| 083 | Ollama request paths check remote metadata and cloud aliases before local inference. Metadata trust and the check-to-use race remain limitations. | Partial |
| 092 | Published contracts cover image, research, workspace inspection and GitHub/Google Calendar connectors with focused tests. Other API families remain incomplete. | Partial |

## 2026-12-19 project controls, search and research

| Requirement | Evidence | Status |
|---|---|---|
| 010 | Project model preferences are revisioned and privacy/capability constrained. Live local Ollama probes passed. | Partial |
| 033 | A synthetic judged memory corpus measures precision, recall, MRR, nDCG, latency, project isolation and failure handling using SQLite and a controlled embedding adapter. Live quality for this corpus remains unverified. | Partial |
| 035 | Authenticated citation audit checks literal quoted text against the exact saved source hash and line range. The comparison UI exposes an editable audit. Quote attribution does not establish claim truth. | Partial |
| 072 | Project search opens exact task and memory records alongside active messages and indexed files. Project write permissions and native step limits are revision-controlled. Edge verified search isolation and budget persistence. | Partial |
| 083 | Revoked project permissions prevent new governed operations; active sessions are cancelled or disposed where supported. OS effects already dispatched can remain uncertain. | Partial |
| 092 | Additional authenticated OpenAPI contracts cover terminal and project execution settings and research citation audit. Other route families remain open. | Partial |


| 072 | Reopened project data and policies survive a SQLite restart with project isolation. Explicit workspace metadata downloads include bounded task, active memory, indexed source, settings and history records. Production Edge verified selection and download. Repository binding and broader workspace acceptance remain open. | Partial |

| 072 | Project repository bindings persist across restart, enforce authorized Git roots and directory identity, and support explicit selected-task execution. Production Edge verified connection, task binding, isolation and disconnection with a controlled model transport. | Partial |

| 072 | Project conversation files have authenticated bounded metadata pagination, lifecycle filtering, exact message navigation and selected metadata export. Production Edge verified exact navigation and project isolation. | Partial |

| 072 | Active and archived project files navigate to exact messages through bounded lifecycle-scoped windows. Production Edge verified both views and project isolation. | Partial |


## 2026-12-19 provider resilience and workspace navigation

| Requirement | Evidence | Status |
|---|---|---|
| 010 | Provider Retry-After cooldown and fallback verified with deterministic tests. FreeLLMAPI and Ollama live inference passed. OmniRoute was recently rate limited. | Partial |
| 072 | Connected Apps, memory and Inbox filters are integrated with project-scoped data and verified in production Edge. Full workspace and release acceptance remain open. | Partial |
| 092 | Memory settings, pipeline and MCP tool OpenAPI contracts share runtime schemas with authenticated integration tests. Remaining API families require coverage. | Partial |


## 2026-12-19 memory contracts and task cancellation

| Requirement | Evidence | Status |
|---|---|---|
| 072 | Task cancellation confirmation restores keyboard focus and persists cancellation in production Edge. Projects layout now constrains long content. Full conflict journey remains to be rechecked. | Partial |
| 092 | Memory CRUD and retrieval use shared runtime schemas with authenticated project isolation and revision-conflict tests. | Partial |


## 2026-12-19 contracts and retrieval

| Requirement | Evidence | Status |
|---|---|---|
| 035 | Research deduplicates exact content hashes across project sources, preserving original source attribution. Independent-source breadth and full research acceptance remain open. | Partial |
| 037 | Research and semantic fusion retain distinct content versions. A subsequent SQLite distinct-content query handles duplicate-heavy candidate sets. | Partial |
| 092 | Authenticated memory and plugin API contracts and MCP tool schemas have focused tests. | Partial |
| 102 | Windows package inventory and isolated runtime restart passed for the package before the latest changes. A new build and clean-machine acceptance remain open. | Partial |


## 2026-12-19 CLI and workspace verification

| Requirement | Evidence | Status |
|---|---|---|
| 072 | Production Edge verified the workspace journey, including revision conflicts, project isolation and mobile navigation. | Partial |
| 075 | Home approval has a 44px mobile target. Production browser checked it and the workspace journey. Full assistive technology acceptance remains open. | Partial |
| 102 | CLI supports authenticated loopback project, task and conversation operations. Real Ollama streaming and saved history passed an isolated runtime smoke. Updated package verification remains open. | Partial |

## 2026-12-19 citation, worker and release verification

| Requirement | Evidence | Status |
|---|---|---|
| 035 | Literal claim/source-line correspondence and review-required outcomes are exposed in the citation UI. Factual accuracy still requires review. | Partial |
| 078 / 086 | Long-running workers recover transient claim failures with cancellation and preserve lease fencing after lost acknowledgments. | Partial |
| 102 | Format 4 requires installed CLI files; isolated Windows installer locking, package inventory and runtime restart passed. Signing and clean-machine acceptance remain open. | Partial |

## 2026-12-19 repository guidance

| Requirement | Evidence | Status |
|---|---|---|
| 049 / 051 | Scoped native workspace guidance discovery reads ancestor AGENTS.md files, detects changed content and excludes private paths. Focused Windows integration passed. The model can request guidance before proposing patches. | Partial |

## 2026-12-19 chat and citation UI verification

| Requirement | Evidence | Status |
|---|---|---|
| 067 / 072 | New chat and scoped in-memory drafts are verified in production Edge, including navigation and disconnect clearing. | Partial |
| 035 | Production Edge verified literal and contradictory claim audit labels using real scoped API and seeded source versions. | Partial |

## 2026-12-19 context, Git and microphone evidence

| Requirement | Evidence | Status |
|---|---|---|
| 019 | Bounded context compaction tracks byte changes and groups adjacent tool history with source hashes, preserving user/system constraints. Long-history test passed. | Partial |
| 049 / 051 | Staged gitlinks remain visible despite Git ignore settings and block a checkpoint without changing HEAD or the user index. | Partial |
| 059 / 060 | Push-to-talk exposes microphone recovery and handles removed inputs and permission failures. Physical device hot-plug remains unverified. | Partial |

## 2026-12-19 stable workspace verification

| Requirement | Evidence | Status |
|---|---|---|
| 052 / 053 | Independent verification checks matching receipts, shared file agreement and repeated source snapshots. Real filesystem mutation and cancellation tests passed. Filesystem traversal remains non-atomic. | Partial |

## 2026-12-19 conversation copy and contract coverage

| Requirement | Evidence | Status |
|---|---|---|
| 052 / 053 | Bounded independent review reports source-line syntax errors and local type mismatches without exposing compiler messages. External declarations and project settings remain outside the review. | Partial |
| 067 | Assistant messages copy original Markdown with an accessible selected-text fallback. Production CDP verified both paths. | Partial |
| 092 | Authenticated model, vision and Codex status endpoints publish shared TypeBox response contracts and validate outputs. Focused tests passed. | Partial |

## 2026-12-19 review freshness and runtime contracts

| Requirement | Evidence | Status |
|---|---|---|
| 052 / 053 | Independent review rechecks observed source and test fingerprints after analysis. Changed inputs return HTTP 409. Real native filesystem mutation and cancellation tests passed. | Partial |
| 092 | Browser, Windows UIA and independent-review APIs share TypeBox response schemas with published OpenAPI and runtime checks. | Partial |

## 2026-12-19 accessible navigation and safety review

| Requirement | Evidence | Status |
|---|---|---|
| 052 / 053 | Bounded AST review detects additional TLS verification disabling, dynamic code and shell execution indicators. Seeded positive and negative tests passed. Arbitrary runtime bindings remain outside coverage. | Partial |
| 055 / 092 | Background daemon status and opt-in updates share TypeBox runtime and OpenAPI contracts, including sanitized failure handling. | Partial |
| 066 / 067 / 075 | Keyboard skip navigation and Research source navigation passed production CDP checks. Voice and media controls are loaded on demand. | Partial |


## 2026-12-19 workspace contracts and activity focus

| 052 / 053 / 092 | Workspace browser, validation, build, test and Git contracts share runtime and OpenAPI schemas. Native compiler and real Git approval tests passed. | Partial |
| 066 / 074 / 075 / 092 | Activity and Inbox filter reset restores keyboard focus, verified in production Edge. Project event pages use shared schemas and canonical cursor validation. | Partial |


## 2026-12-19 API and Activity recovery

| 066 / 074 / 075 | Activity and Inbox filter reset and explicit stream recovery preserve keyboard focus. Production CDP verifies the recovery flow. | Partial |
| 092 | Shared contracts cover artifact, event, workspace patch, Git and execution routes, with real local integration evidence. Follow-up creation also validates its task response. | Partial |

## 2026-12-19 milestone, review and activity recovery

| Requirement | Evidence | Status |
|---|---|---|
| 018 | Optional revisioned milestones persist report fingerprints, checked-file counts and reuse provenance. Migration and corrupt evidence tests pass. UI exposes designation and reported progress. Final task verification remains separate. | Partial |
| 053 | Independent TypeScript review reports statically disjoint comparisons in captured sources. Focused real worker tests pass. Project-specific compiler settings and dependencies remain outside the bounded review. | Partial |
| 066 / 074 / 075 / 091 | Home includes open questions and keyboard navigation focuses the selected answer. Stream reconnect resumes from the last delivered event and ignores duplicates. Real SSE replay and production CDP tests passed. | Partial |
| 092 | Document parsing, image processing, agent activity, health and OpenAPI routes have shared contracts. A mounted-route inventory checks HTTP method coverage. Schema coverage and complete acceptance remain open. | Partial |


## 2026-12-19 integrated milestone and workspace verification

| Requirement | Evidence | Status |
|---|---|---|
| 018 | Serial Harness execution reserves steps with a lease-fenced SQLite transaction. Policy-selected batch claims and rollback have focused tests. Shared execution context still prevents parallel dispatch. | Partial |
| 066 / 074 / 075 | Projects and Home open the exact Inbox question and focus its answer. Production CDP verified the Projects flow with a deterministic adapter. Motion animates live Home events with reduced-motion support. | Partial |
| 053 / 092 | Bounded independent TypeScript mismatch review and shared document/image response schemas have focused tests. Mounted-route inventory checks API coverage. | Partial |


## 2026-12-19 per-step state and activity history

| Requirement | Evidence | Status |
|---|---|---|
| 009 / 011 / 012 | OmniRoute receives a bounded configurable catalog deadline. Live discovery succeeded, while the latest inference returned 429. | Partial |
| 018 | Serial Harness steps use isolated messages, counters, successful-tool evidence and stable effect keys. Focused integration tests passed. Parallel execution remains gated on independent dispatch and cancellation. | Partial |
| 066 / 074 / 075 | Activity history respects page boundaries despite the larger recent-event cache. Keyboard loading focuses the first newly displayed event in production CDP. Project-keyed views isolate pending focus and drafts. | Partial |

## 2026-12-19 execution, retrieval and keyboard follow-up

| Requirement | Evidence | Status |
|---|---|---|
| 017 / 018 | Independent step deadlines propagate cancellation and dispose their timers. Blocked outcomes emit blocked events. Windows terminal cancellation waits for tree termination under a watchdog. Focused tests pass. | Partial |
| 009 / 011 / 012 | Provider catalog deadlines are bounded per provider. Authenticated OmniRoute discovery succeeds with its longer deadline. Live inference most recently returned 429. | Partial |
| 037 | Semantic search counts distinct content before applying its result limit. SQLite integration tests cover duplicate-heavy results and project isolation. | Partial |
| 066 / 074 / 075 | Production CDP verifies keyboard focus after clearing task search and status filters, alongside history pagination focus. | Partial |

## 2026-12-19 integrated parallel and voice evidence

| Requirement | Evidence | Status |
|---|---|---|
| 018 | Explicit local workspace read-only steps use isolated native execution, per-step deadlines and cancellation, scoped tool dispatch, hash rechecks and atomic lease-fenced completion. The editor exposes the opt-in. General effectful parallel execution remains open. | Partial |
| 059 / 060 / 073 | Stop releases the microphone immediately while preview and worklet cleanup settle. Focused platform-fake tests cover asynchronous recorder events and timeout cleanup. Physical-device acceptance remains open. | Partial |
| 017 | Windows command termination waits for the tree-kill helper under the watchdog. Full regression passed after temporary-directory cleanup retries. | Partial |
## 2026-12-19 recovery, research and Home accessibility

| Requirement | Evidence | Status |
|---|---|---|
| 018 | Schema 70 persists bounded, redacted step reports and workspace-bound file hashes. Explicit plan reuse copies the evidence and the Harness rechecks files before inference. Legacy completed steps without evidence fail closed. SQLite restart and Harness tests cover changed and unchanged files. | Partial |
| 035 | Research retains up to 16 ranked candidates, verifies live source hashes and uses at most four valid sources. A real SQLite and filesystem test covers stale top hits. More than 12 stale candidates may exhaust the reserve. | Partial |
| 063 | Camera and screen capture stop on page hiding or exit. Late permission and encoding results are discarded. Physical capture remains unverified. | Partial |
| 066 / 074 / 075 | Home announces newly delivered safe activity labels, provides task-specific accessible names and distinguishes navigation actions. Production Edge verified the personal workspace journey. Screen-reader acceptance remains open. | Partial |
| 086 | CDP smoke cleanup targets the exact executable and unique profile even after launcher exit. Focused cleanup tests and a production Edge smoke passed without leaving a smoke browser root. | Partial |

## 2026-12-19 recovery and diagnostic verification

| Requirement | Evidence | Status |
|---|---|---|
| 009 / 011 / 012 | A second short catalog 429 now preserves its cooldown. Concurrent rate limits retain the longest active window. Controlled transport tests cover recovery. | Partial |
| 018 | Independent workspace evidence rejects indirect, hard-linked, changed, binary and malformed UTF-8 files. Native and fallback text reads preserve BOM bytes for matching hashes. | Partial |
| 035 | Citation quotation matching uses canonical Unicode normalization, preserving meaningful notation. Malformed identifiers are rejected before source access. Semantic support remains subject to review. | Partial |
| 066 / 074 | Explicit Home question navigation clears hiding Inbox filters and focuses the intended field. Production Edge verified keyboard navigation using a deterministic model adapter. | Partial |
| 078 / 086 | Remote workers enforce server lease expiry and reject malformed or late renewals. Fault-injection tests cover stalled heartbeats and cancellation. | Partial |
| 087 | Artifact verification checks the bytes and links of every ancestor within a 128-version bound. Longer histories fail closed and need a separate verification strategy. | Partial |
| 088 | Opt-in local diagnostics expose authenticated, no-store per-trace inspection and JSON export. Production Edge verified collection, export, clearing and disabling with a deterministic local model adapter. | Partial |
| 091 | Scoped SSE validates envelope, event name, cursor and UTF-8 before delivery. Conflicting IDs do not advance the replay cursor. Conversation and message events share stable workflow correlation. | Partial |
| 092 | The diagnostic trace endpoint has a TypeBox response contract and published OpenAPI path. Gateway route inventory and authentication tests passed. | Partial |

## 2026-12-19 verification source membership

| Requirement | Evidence | Status |
|---|---|---|
| 087 | Build and test evidence now require identical membership and content for shared TypeScript sources. Focused native and mutation tests passed. Traversals remain non-atomic and are repeated to check stability. | Partial |

## 2026-12-19 recovery and interaction

| Requirement | Evidence | Status |
|---|---|---|
| 035 | Literal quote matching enforces Unicode token boundaries and paragraph boundaries. Wrapped lines remain supported. Exact source-line matching stays separate from semantic review. | Partial |
| 066 / 072 / 074 | Project instruction conflicts offer draft preservation, latest-revision review and explicit save. Production Edge verified both keep and discard paths. Home live announcements distinguish repeated labels by event sequence. | Partial |
| 087 | Artifact decoding preserves a UTF-8 BOM for hash-bound revisions. Recovery rejects missing security-critical schema columns and tables in current-version snapshots. | Partial |
| 095 | Evaluation comparison rejects duplicate case IDs and invalid measurements and flags lost usage telemetry. Focused evaluation tests passed. | Partial |
| 102 | Windows package at eb00213 passed inventory and installed-runtime smoke. Clean-machine signing and full release acceptance remain open. | Partial |

## 2026-12-19 task review drafts

| Requirement | Evidence | Status |
|---|---|---|
| 074 / 075 | Task review notes are scoped to project and task while Tasks is mounted. Late saves clear only the submitted draft. Production Edge verified switching tasks and returning to the draft. Navigation away or reload still discards in-memory drafts. | Partial |

## 2026-12-19 semantic index freshness

| Requirement | Evidence | Status |
|---|---|---|
| 037 / 033 | Semantic search checks model identity, dimensions and source generation in the same SQLite read snapshot as the vectors. A concurrent same-generation rebuild with a different model digest rejects the old query. | Partial |

## 2026-12-19 knowledge and scheduling

| Requirement | Evidence | Status |
|---|---|---|
| 037 | Indexed source reads reject internally relinked paths even when content matches. Real filesystem tests covered deletion and symlink replacement. | Partial |
| 056 / 058 | Quiet-hours delivery resolves skipped local dates and rechecks the next valid local quiet window. Focused schedule and notification tests cover the Pacific/Apia date-line change. | Partial |

## 2026-12-19 encrypted task review recovery

| Requirement | Evidence | Status |
|---|---|---|
| 066 / 074 / 075 | Task review notes can be recovered after authenticated reload through explicit, encrypted per-tab opt-in. Disconnect and opt-out clear saved data. Production Edge verified restoration and clearing. Same-origin script compromise remains outside the vault boundary. | Partial |

## 2026-12-19 evidence and interaction

| Requirement | Evidence | Status |
|---|---|---|
| 035 | Citation checks cancel on edited text and reject responses for a different claim or source version. Production Edge checked literal and contradictory claim labels. | Partial |
| 066 / 074 / 075 | Inbox failure restores the initiating control when focus has not moved. Continue actions have task-specific accessible names. Direct CDP verified failed answer focus and successful retry. | Partial |
| 096 / 101 | A verified requirement now needs a scoped successful evidence receipt with a matching file hash. Phase and requirement gates remain partial. | Partial |

## 2026-12-19 reviewed report and recovery evidence

| Requirement | Evidence | Status |
|---|---|---|
| 035 | d90cbd2 builds a report from hash-verified project snapshots with exact claim/quote/range review and final revalidation. 1c5916f adds line selection and focus recovery. Production CDP verified review, download and source removal invalidation using seeded snapshots. | Partial |
| 057 | 814b5de reconciles a pending local notification with its existing scoped journal receipt. SQLite fault-injection tests verify transaction rollback and no duplicate event. External delivery remains open. | Partial |
| 066 / 074 / 075 / 034 | 1ecb1fb preserves Home drafts on failed requests and isolates projects. 5806ae3 preserves Memory correction drafts on revision conflict and exposes the latest revision. Production CDP verified both flows. | Partial |
| 014 / 089 / 095 | b0f67d5 and 438beb1 validate and compare versioned quality reports and restrict local evaluation transport. Live qwen2.5:1.5b and qwen2.5:3b each passed four synthetic cases. Two synthetic retrieval queries scored 1.0. Single runs do not establish broad quality or hardware comparability. | Partial |

## 2026-12-19 durable reports and engineering review

| Requirement | Evidence | Status |
|---|---|---|
| 035 / 072 / 092 | 262f6fd persists reviewed project research reports with revision checks, idempotent creation, final receipt and explicit deletion. Production Edge verified a lost response retry without duplication and conflict recovery using seeded sources. | Partial |
| 050 / 071 / 087 | 94a1be9 pins Git HEAD and rechecks HEAD and working-file hashes during review. Real Git fixture tests cover nonregular entries and concurrent edits. Observations are non-atomic. | Partial |

## 2026-12-19 worker, voice and installation evidence

| Requirement | Evidence | Status |
|---|---|---|
| 078 / 086 | 1a3c269 persists worker completion receipts and permits exact authenticated retries without reprocessing. Restart, privacy, revocation and mismatch cases are covered. External deployment remains open. | Partial |
| 059 / 060 / 061 / 062 | 905f228 exercises reviewed local Whisper task creation, local Ollama execution, concurrent chat persistence and cancellation through production Edge. Audio uses a fake microphone fixture. Physical audio and full duplex remain open. | Partial |
| 066 / 075 | 09f13a2 serves the pre-paint theme script through a bounded production static allowlist. | Partial |
| 102 / 103 / 104 | Managed installer smoke passed on the existing Windows host for release-94a1be9. Clean-machine signing and complete acceptance remain open. | Partial |

## 2026-12-19 activity, knowledge refresh and independent review

| Requirement | Evidence | Status |
|---|---|---|
| 037 / 033 | 6e4dd96 adds explicit identity-bound local refresh approval, bounded periodic scans, revocation and generation fences. Production Edge verified a real scheduled update and disable in an isolated workspace. Broad retrieval evaluation remains open. | Partial |
| 050 / 053 / 071 / 087 | 6e4dd96 independently reviews current TypeScript and JavaScript before completion. High findings, incomplete coverage and stale acknowledgments fail closed. Review rationales are checked for secrets and controls and only their digests and lengths are journaled. Tasks, specialist and Developer controls use the gate. Full engineering acceptance remains open. | Partial |
| 059 / 060 / 061 / 062 | 9d6da6b adds opt-in local speech-end capture with an unsent transcript. Production Edge used local Whisper and a fake microphone fixture. Physical audio and full duplex remain unverified. | Partial |
| 066 / 074 / 075 | 6e4dd96 displays authoritative pending Inbox decisions with exact task navigation in Activity. Production Edge verified the persisted decision and responsive personal-workspace journey. | Partial |
| 035 | 9d6da6b restores keyboard focus after report replacement and deletion confirmations. Production Edge verified cancellation and deletion focus with seeded reports. | Partial |

## 2026-12-19 source context, routing and distributed recovery

| Requirement | Evidence | Status |
|---|---|---|
| 033 | 3495238 adds a versioned synthetic two-project SQLite lexical holdout. Recall@4 1.0000, MRR 0.9167 and nDCG@4 0.9385 across 12 queries. Semantic quality remains open. | Partial |
| 035 | aaa9c45 requires complete hash-verified source context for claim acceptance and finalization. Production Edge verified surrounding lines and durable report recovery using saved fixture sources. | Partial |
| 009–014 | c3e546d aligns ordinary chat with streaming fallback on provider authentication errors. Pinned and local-only routing tests passed. Live Ollama chat, stream, structured output and tools passed. FreeLLMAPI chat and stream passed, with structured and tool requests timing out. OmniRoute discovery returned 200 and chat returned 429. | Partial |
| 078 / 086 | c3e546d adds schema 75 cancellation receipts and tab-scoped retry keys for remote queue submission. Cancellation replay, isolation, atomicity and migration validation passed. Remote deployment remains open. | Partial |
| 050 / 053 | 3495238 adds a production browser smoke for claim-only review with a real native workspace. The scoped test uses seeded task claims without model or Docker execution. | Partial |

| 059 / 060 / 061 / 062 | bdbd4c2 adds opt-in bounded wake follow-up and unsent local drafts. Unit tests cover handoff and cancellation. Production Edge verified consent and cancellation with a fake microphone; synthetic wake recognition was not established. | Partial |

## 2026-12-19 terminal, notification and engineering recovery

| Requirement | Evidence | Status |
|---|---|---|
| 050 / 071 | 8e5790f records terminal termination causes and avoids claiming process-tree termination for pipe sessions. 0de9909 requires executed Node tests in every selected file and rejects empty, skipped and forged-output suites. Real Node subprocess fixtures passed. Docker integration is unavailable on this host. | Partial |
| 057 | fe9ce8a adds opt-in metadata-only local notification receipts, private spool checks, durable cleanup and conflict preservation. Seven focused Windows tests passed. The save journey passed production CDP. Cleanup browser acceptance and external delivery remain open. | Partial |
| 066 / 074 / 075 | fe9ce8a retains the same task-creation key after an uncertain response. Production CDP verified a real committed task followed by response loss and retry, with exactly one task and project isolation. | Partial |
| 078 / 086 | fc650db validates exact remote worker responses and rejects secret-shaped input and output. Authenticated API fault-injection tests passed. External worker hosting remains open. | Partial |
| Windows computer use | 8e5790f adds a guarded owned-Notepad probe. The real installed package launched, but the exact-child window identity could not be established on this host. Fixture transport tests passed. | Partial |

## 2026-12-19 provider deadlines and Git metadata

| Requirement | Evidence | Status |
|---|---|---|
| 009–014 | bdadc18 bounds catalog and inference waits even when transport cancellation is ignored. Focused tests verify local-only failover and late response cancellation. | Partial |
| 050 / 071 | 113d81a rejects redirected or unsafe Git metadata and verifies blob hashes. Real Git fixtures passed. Linked worktrees and oversized metadata are conservatively refused. | Partial |

## 2026-12-19 live semantic evaluation and snapshot cancellation

| Requirement | Evidence | Status |
|---|---|---|
| 033 / 014 | abe44c9 adds a versioned semantic holdout and live local Ollama evaluation. Fourteen synthetic queries across two projects gave semantic recall@4, MRR and nDCG@4 of 1.0000. Broader representative evaluation remains open. | Partial |
| 050 / 071 | abe44c9 forwards cancellation through Codex snapshot creation and cleans owned temporary files. Pre-abort and mid-copy fixtures passed. Real Codex sandbox execution remains unavailable. | Partial |
| 057 | Production direct-CDP verified notification receipt save, cancelled cleanup preserving bytes and confirmed removal with durable status. | Partial |
| 102 | Windows package 113d81a passed inventory and managed installation on this host. It predates later changes and lacks clean-machine signing evidence. | Partial |

## 2026-12-19 chat, research, voice and Home follow-up

| Requirement | Evidence | Status |
|---|---|---|
| 020 | 4a83017 verifies scoped persisted assistant suffixes and downgrades forged or foreign turns in both chat routes. Persistence does not prove model authorship. | Partial |
| 035 | 59efe60 distinguishes restricted and unavailable remote sources. Controlled transport tests passed. | Partial |
| 059 / 060 | 8a0dd25 adds rate-scaled local resampling with synthetic passband and alias tests. Physical microphone acceptance remains open. | Partial |
| 066 / 074 | eb3115f retains project-scoped Home drafts and reports actual gateway connection status. Browser lifecycle verification is in progress. | Partial |

## 2026-12-19 Activity and engineering follow-up

| Requirement | Evidence | Status |
|---|---|---|
| 050 / 071 | a2e0147 adds read-only uncertain Git commit inspection with real Git interruption tests. | Partial |
| 049 | 7f5e5bc rechecks nested guidance and ancestor presence after discovery. Native integration and race fixtures passed. | Partial |
| 066 / 074 | ad3d57f, 051d4ef, c0b76c4, c966d28 and 9f4ddea expose current task states, unresolved Inbox counts and project agent presence. Production CDP checked task navigation and counts. | Partial |

## 2026-12-19 research, voice and worker follow-up

| Requirement | Evidence | Status |
|---|---|---|
| 035 | 8df7839 and 6bd1dbd provide local, editable search planning and retain explicit external search consent. Focused API and web tests passed. Browser verification remains in progress. | Partial |
| 059 / 060 / 062 | 4de466a clears owned PCM after resampling and inference. Synthetic success and failure tests passed. Physical audio and abrupt worker memory release remain unverified. | Partial |
| 078 / 086 | 661bce2 and f051066 bound stalled transport cancellation and quarantine unsafe legacy queue inputs. Focused real SQLite/API and transport tests passed. External hosting remains open. | Partial |
| 076 / 102 | bfbcd3c repairs console-less launcher process handling. Windows candidate passed inventory and managed debug WebView2 startup on the development host. Build ran during source edits, so exact commit equivalence is unproven. | Partial |

## 2026-12-19 incremental knowledge and runtime follow-up

| Requirement | Evidence | Status |
|---|---|---|
| 033 / 037 | c5636bb and 606e4c0 reuse unchanged identity-bound semantic vectors. Focused SQLite tests and actual local Ollama incremental build/search passed. | Partial |
| 035 | 6284a91 production CDP verifies local search planning, explicit review and local-only denial without external requests. | Partial |
| 059 / 060 / 062 | a17186d bounds stalled synthesis and clears invalid returned audio. Nine focused tests passed. | Partial |
| 037 / 066 | 71b11fe invalidates stale knowledge views and fences pending source/search requests on index changes. Focused test and typecheck passed. | Partial |
| 076 / 102 | Actual release executable passed isolated managed startup, WebView2, DPAPI authentication and Developer view handoff. Candidate source equivalence remains unproven due to concurrent edits. | Partial |

## 2026-12-19 privacy and MCP evidence

| Requirement | Evidence | Status |
|---|---|---|
| 078 / 084 / 086 | b21ae7a commits privacy policy, credential revocation and job quarantine atomically. Rollback, restart and project isolation tests passed. | Partial |
| 026 | b07b085 provides allowlisted MCP resources and prompts in Connected apps, backed by authenticated project routes. Real stdio and loopback HTTP fixtures passed. External hosting and subscriptions remain unverified. | Partial |
| 033 / 066 / 074 | eee40f4 fences semantic memory search and build to saved revisions. Focused UI tests passed. Production browser verification is in progress. | Partial |
| 076 / 102 | A clean 96f4a11 Windows build passed inventory and isolated managed native startup on this host. Signing, clean-machine installation and full acceptance remain open. | Partial |

## 2026-12-19 MCP and memory follow-up

| Requirement | Evidence | Status |
|---|---|---|
| 026 | 13db8c0 adds bounded tool pagination, privacy cancellation and OpenAPI contracts. 2db5fab verifies explicit MCP content inspection in production CDP against a loopback server. | Partial |
| 033 / 066 / 074 | b389e85 fences lexical results and reports exact project totals. 2db5fab verifies correction and deletion races in production CDP with a local embedding protocol fixture. | Partial |

## 2026-12-19 additional partial acceptance evidence

| Requirement | Evidence | Status |
|---|---|---|
| 009 / 011 / 012 | ab0722c adds explicit live capability probes. Ollama and FreeLLMAPI passed chat, stream, schema and tools. OmniRoute inference returned 429. | Partial |
| 026 | 7da840c exposes allowlisted project MCP resources and prompts, verified with official SDK clients on both transports. Subscriptions remain open. | Partial |
| 035 | 42bb97e adds consented multi-query search, source provenance and partial-failure handling. Production UI smoke used a loopback search fixture. | Partial |
| 037 | e8413c fences search against index and boundary changes and retains current results behind stale candidates. Production CDP verified the stale-source journey. | Partial |
| 033 | 58bfd66 adds schema 78 FTS memory retrieval with migration, isolation, correction and deletion tests. | Partial |
| 050 / 052 / 053 / 071 | e8413c rechecks workspace fingerprints after validation, build and isolated tests. Real native mutation tests passed; Docker execution remains unverified here. | Partial |
| 059–065 | 9d6fd57, 8cc91e0 and 243e0b7 bound speech resources, review captures and bind video extraction consent to the local preview. Physical audio/camera and permission dialogs remain unverified. | Partial |
| 078 / 084 / 086 | 8a8036a verifies ConPTY shutdown and privacy-revoked remote credentials. External hosting remains open. | Partial |

| 051 / 071 | 1264c6d binds commit approval to the reviewed branch and displays it before approval. Real Git branch-switch and detached-HEAD tests passed. | Partial |
| 033 | 3103c79 verifies indexed recall past 105 newer notes through the production interface using a local provider fixture. | Partial |
| 078 / 086 | f40497c and 3802358 publish private-safe lifecycle events and make revocation idempotent. Focused worker and Activity tests passed. | Partial |
| 065 | 18a04ab provides local comparison previews and consent reset. Browser verification is in progress. | Partial |

## 2026-12-19 subsequent verified work

| Requirement | Evidence | Status |
|---|---|---|
| 035 / 037 | a2331b7 rechecks immutable source snapshots with consent. 6664249 exports linked line citations and binds review to publisher and retrieval metadata. Production CDP used local source fixtures. | Partial |
| 050 / 052 / 053 / 071 | 4d6426b, 518b448 and 6664249 reserve terminal capacity before startup, cap retained managers and include TSX in cross-run evidence checks. Real Windows native tests passed. Docker-dependent tests remain skipped. | Partial |
| 059–062 | 6664249, a49da88 and f2cbb39 add local WAV preview, restrict model requests and verify pinned model file digests. Real local Whisper and Kokoro production CDP passed with test audio. Physical audio remains unverified. | Partial |
| 078 / 086 | 366aa8c, ea83cdf and 07e363c add background lease reconciliation, bounded TLS gateway admission and jittered retry hints. Focused worker and real TLS tests passed. External hosting remains open. | Partial |
| 076 / 102 | A clean 2a4a2a5 Windows package passed file inventory, seven SBOM checks and managed lifecycle smoke on this host. The package predates subsequent changes. | Partial |

## 2026-12-19 follow-up evidence

| Requirement | Evidence | Status |
|---|---|---|
| 033 | fcef5e6 shares chat and evaluation rank fusion. 116fb53 adds an explicit live local embedding probe, which passed ten synthetic queries. Representative quality acceptance remains open. | Partial |
| 035 / 037 | fcef5e6 compares compatible numeric units exactly while preserving original source quotations and hashes. Focused tests passed. | Partial |
| 050 / 052 / 071 | 389f960 prepares captured classic JSX in a bounded compiler worker and binds preparation to evidence. Focused tests and build passed. Docker execution remains unverified. | Partial |
| 059–062 | 665191a requires an explicit new microphone choice after device loss. Production CDP passed with injected device enumeration and permission denial. Physical devices remain unverified. | Partial |

REQ-050/052/071 follow-up: 99678ba repairs the review fixture timing. The opt-in pinned Docker suite passed 18/18, including TSX execution, failure and stale evidence checks. Full engineering acceptance remains partial.

## 2026-12-19 recovery and resilience evidence

| Requirement | Evidence | Status |
|---|---|---|
| 035 / 037 | 9285e6e adds quotation context and review warnings. Production CDP used controlled source fixtures. | Partial |
| 056 / 058 | 3e0bba9 rechecks local quiet hours after downtime with transactional SQLite deferral and idempotent delivery. | Partial |
| 059–062 | e86235a adds explicit speech section navigation. Production CDP used real local Kokoro synthesis and verified audio discard. Physical audio remains unverified. | Partial |
| 078 / 086 | 4690400 continues polling after individual job failure or uncertain completion. Hono and SQLite tests verify no duplicate processing and subsequent completion. | Partial |
| 076 / 102 | Clean 99678ba Windows inventory and managed installation lifecycle passed on this host. Signing and clean-machine acceptance remain open. | Partial |

## 2026-12-19 independent review and recovery follow-up

| Requirement | Evidence | Status |
|---|---|---|
| 033 / 037 | c4c28e8 preserves complementary research facets through bounded reranking. Real SQLite and focused tests passed. | Partial |
| 035 | 0f91bbf detects publisher metadata changes independently of text and retains immutable citations. Production UI used a controlled response. | Partial |
| 052 / 053 / 071 / 087 | 8009cee, 447c47c and 807129c reject changing source membership and non-waivable syntax defects in TypeScript and JavaScript. Focused tests passed. | Partial |
| 060 / 061 | 477bbc9 reports local session-only speech detection, preview and final transcription timing. Real Whisper with synthetic microphone passed production CDP. | Partial |
| 078 / 086 | 4690400 and 5910ca4 keep workers available after uncertain jobs and bound stalled local inference cancellation. Focused integration tests passed. | Partial |
| 076 / 102 | Clean 4690400 Windows package passed inventory and managed lifecycle on this host. Later changes require a fresh package. | Partial |

## 2026-12-20 workspace and provider slices

| Requirement | Evidence | Status |
|---|---|---|
| 011 / 012 | f286d79 supports validated per-model operator declarations for both local gateway installations, with privacy and reasoning constraints tested using controlled discovery. | Partial |
| 036 | 93bdee9 adds bounded local dataset preview with explicit upload consent, covered by parser tests and real Edge CDP profiling. | Partial |
| 066 / 072 / 074 | e8f174f groups workspace, agent and tool navigation and displays task event descriptions. Real Edge CDP verified project-scoped attention and mobile navigation. | Partial |

## 2026-12-20 follow-up evidence

| Requirement | Evidence | Status |
|---|---|---|
| 012 / 013 | 542c1a7 tests bounded admission fallback across chat, stream and tools, explicit selections and cancellation. | Partial |
| 066 / 074 | 9117b26 adds task context and a full current-work link to Home, with focused rendering tests. | Partial |


## 2026-12-20 provenance and recovery checkpoint

| Requirement | Evidence | Status |
|---|---|---|
| 011 / 012 / 066 | 8e16460 persists and displays the successful model route with a server-issued content-bound receipt. Production Edge smoke used deterministic inference. | Partial |
| 017 / 021 / 026 | 8e16460 journals bounded MCP progress and reconciles never-dispatched tool intents safely. Full MCP interoperability remains open. | Partial |
| 060 / 062 | 410b051 selects the same microphone for wake and consented follow-up, with removal handling. Physical hardware remains unverified. | Partial |
| 078 / 086 | 4a83da1 stops polling after a non-cooperative processor fails to settle on abort. Arbitrary in-process code can retain handles. | Partial |


## 2026-12-20 worker and voice recovery

| Requirement | Evidence | Status |
|---|---|---|
| 060 / 061 / 062 | ea4841a selects speaker output before enabling playback; wake input selection passed production Edge with synthetic devices. Physical audio remains unverified. | Partial |
| 078 / 086 | bbf48d7 isolates configured Ollama worker jobs in disposable threads with bounded termination. Threads retain process OS privileges. | Partial |

## 2026-12-20 gateway, privacy, voice and mobile search

| Requirement | Evidence | Status |
|---|---|---|
| 021 / 026 / 092 | 70e5afc handles bounded MCP server requests and request-scoped cancellation. ec26407 publishes resource watch and task diagnostic contracts. Real subprocess and loopback HTTP tests passed. | Partial |
| 033 / 034 / 083 / 084 | ec26407 redacts credential fields and keys. c7844ba aligns workspace and indexing filters. 0767737 revalidates historical sources and excerpts before retrieval without mutating stored data. | Partial |
| 060 / 061 / 062 | 7582f33 coordinates WAV previews with capture and measures speech output timing. Production Edge checks used controlled audio and devices. | Partial |
| 066 / 072 / 075 | 55bf97b exposes mobile workspace search with focus restoration and task navigation, verified in production Edge at 390 x 844. | Partial |

## 2026-12-20 research, release and accessibility

| Requirement | Evidence | Status |
|---|---|---|
| 035 / 037 | b7f3537 distributes deep-search results across HTTPS origins. ec09d46 ranks nearby whole-token saved-source matches while retaining hash-bound line offsets. Origin breadth does not establish independent publishers. | Partial |
| 050 / 051 / 071 | d1e2523 and bec7923 withhold credential-shaped filenames from Git status and developer workspace access. Real Git and native API tests passed. | Partial |
| 066 / 072 / 075 | 1fc3fde improves dark focus contrast and mobile navigation. 935ea57 focuses the exact selected task. 5110d05 reports partial search failure. Production Edge and focused checks passed. | Partial |
| 092 / 102 | ee9dd98 validates runtime SBOM identity; bdf90f2 binds installed release IDs to manifest hashes. PowerShell installer fixture passed. The 1fc3fde managed package passed local lifecycle checks. | Partial |

## 2026-12-20 activity, scheduling, recovery and voice checkpoint

| Requirement | Evidence | Status |
|---|---|---|
| 033 / 034 / 037 | 923be63 ranks multi-term memory coverage while preserving scope and correction behavior. | Partial |
| 035 / 037 | 94efbc5 flags identical saved content hashes across sources. It cannot establish publisher independence or detect paraphrases. | Partial |
| 050 / 051 / 071 | f31cdc1 restricts Git configuration for bounded terminal inspection. Concurrent hostile filesystem replacement remains a limitation. | Partial |
| 059 / 060 / 061 / 062 | 851d811 exposes bounded spoken-turn pause settings to the local audio worklet. Physical microphone behavior remains unverified. | Partial |
| 066 / 072 / 075 | 7d99b11 bounds live activity subscriptions and closes them on disposal. e1e262f honors bounded retry delays. | Partial |
| 078 / 086 | 74b6c17 releases failed authenticated worker leases to review without automatic replay. External deployment remains open. | Partial |
| 102 | 2f758f8 binds the release schema claim to the packaged schema version. Signed clean-machine acceptance remains open. | Partial |

## 2026-12-20 engineering recovery and release evidence

| Requirement | Evidence | Status |
|---|---|---|
| 050 / 051 / 071 | 7deb5a0 binds approvals to exact proposals and requires disposition before completion. 6f26367 reconciles interrupted native writes without replay. 7c68db6 verifies recovery in Edge using isolated native workspace fixtures. Legacy unowned operations and unknown file hashes remain blocked. | Partial |
| 097 / 098 / 102 | baf437c bounds inventory parsing and installer manifest sizes. 39082df enforces supported stable Node versions. The 851d811 package passed inventory and managed lifecycle on this host. Publisher signing and clean-machine acceptance remain open. | Partial |
| 066 / 072 / 075 | 21520ec verifies actual proposal rejection in Edge. Navigation benchmark did not show a reliable first-open preloading benefit, so 7deb5a0 removes it. | Partial |

## 2026-12-20 task review and research checkpoint

| Requirement | Evidence | Status |
|---|---|---|
| 050 / 051 / 071 | 29f38ed exposes all blocking proposals through task-scoped pagination. 78a313e verified 120 native proposals in Edge, including a proposal beyond the project inbox cap. | Partial |
| 035 / 037 | 0bb52c8 treats conventional www aliases as a single source for diversity checks. Other subdomains do not prove independent publishers. | Partial |

## 2026-12-20 follow-up, research selection and release

| Requirement | Evidence | Status |
|---|---|---|
| 050 / 051 / 071 | 9911180 and e9a81fa expose eligibility and atomic follow-up creation for reviewed workspace tasks. Unresolved effects and proposals block creation. | Partial |
| 035 / 037 | 9ccfd89 and e124c11 allow selection of up to 20 verified project snapshots, including older sources. Source hashes bind cached comparisons and previews. | Partial |
| 060 / 061 | dc70cd9 keeps cancellation active through microphone flush and decode and discards late samples. Physical devices remain unverified. | Partial |
| 097 / 098 / 102 | 77306eb validates bundled Windows binary architecture and format in both installer and verifier. Clean 29f38ed package passed local managed lifecycle. | Partial |

## 2026-12-20 integrated workspace checkpoint

| Requirement | Evidence | Status |
|---|---|---|
| 018 / 021 / 050 | 881b829 adds serial plan file SHA-256 checks against actual reads and independent rereads, including resumed evidence. The editor saves the same contract. Focused tests and production Edge editor smoke passed. Broader semantic acceptance remains open. | Partial |
| 033 / 035 / 066 / 072 | 881b829 exposes readiness-gated local meaning search in the project command palette, exact artifact navigation from Activity, and a persisted accessible Developer task-panel divider. Production Edge verified the flows. Search smoke used a synthetic loopback embedding fixture. | Partial |
| 038 / 040 / 071 | 881b829 exposes one-use reviewed checkbox and radio actions with native state revalidation. A live Rust UIA probe passed on an owned WinForms window, including stale-state rejection. Broad application compatibility remains unverified. | Partial |
| 097 / 098 / 102 | 881b829 preserves exact installer state bytes on repeated installation. The isolated Windows installer fixture passed. A fresh package and managed lifecycle check are running. Publisher-signed clean-machine acceptance remains open. | Partial |
