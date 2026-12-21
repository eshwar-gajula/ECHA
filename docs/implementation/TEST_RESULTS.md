# Test results

## 2026-12-21 live agent and recovery verification

- `10f0cfd`: `pnpm probe:isolated-agent` with loopback Qwen 2.5 3B passed the authored fixture, with a real Docker full-suite receipt and two tool effects. Repeated after the diagnostics change with the same result. This is a restricted tool surface and a synthetic task.
- `09bc784`, `fb67a77`, `43afb74`: 11 focused tests passed with real Docker after the diagnostic and secret-filter changes; the final five agent tests and root typecheck passed after the invalid-selection recovery change.
- `53fe4f0`: 17 focused evaluation tests and root typecheck passed. Live Qwen 2.5 1.5B scored 0/1 on the missing-file recovery case, blocked after three model calls.
- `9fadc9c`, `b6f8f97`: real TLS Docker smoke passed for text and numeric workers with dropped acknowledgments and a killed worker, natural lease expiry, reviewed replacement and revoked old credentials.
- `4481c7f`: 13 focused tests, web typecheck, production build and Edge smoke passed using synthetic audio devices. Physical microphone behavior remains unverified.

## 2026-12-21 integrated run and follow-up

- `.data/regression-f70bdad-status.json` records successful root, web, build and typecheck commands. The root working-tree run passed 1,864, failed zero and skipped two with Docker enabled. Web passed 777 with zero failures or skips. Source revisions changed during the root and web-build runs, so this is working-tree evidence. The web and typecheck runs recorded their revisions in the status file.
- `aa881ac`, `d548e29`, `f08e99d` and `f1d8832` passed focused TypeScript review and native gate tests and both typechecks. `b673fae` passed 10 focused isolated tests with real Docker and root typechecking.
- `291e067` passed seven focused web tests, web typechecking, production build and real API Edge smoke. `0dd1286` passed 11 focused speech tests, web typechecking, production build and Edge smoke using local Kokoro. Physical audio was not verified.
- `1188d44` passed 19 focused evaluation tests and root typechecking. `3296c51` passed seven focused tests, root typechecking and real TLS text and numeric worker smoke against a fresh Docker image.

## 2026-12-21 isolated execution and review follow-up

- Root regression `.data/regression-2461503-root-docker.log` passed 1,850 tests, zero failed, two skipped with Docker enabled. The working tree changed during the run, so it is not a clean-commit result.
- `435451d` passed seven focused permission and isolated-agent tests including a real Docker run, plus root typechecking. `2c6cd92` passed production Edge task consent with real Docker and a deterministic model adapter.
- `a703547` passed 18 backend and 14 web focused tests; `14f0052` passed 19 backend and 14 web tests. Both typechecks passed for each.
- `5e1c356` and `d503514` passed actual local TLS nginx worker lifecycle smokes. The latter built a fresh image and passed three closure/configuration tests. `f70bdad` passed 17 module/review/gate tests, eight native review tests and both typechecks.
- An integrated root, web, build and typecheck run is in progress in `.data/regression-f70bdad-*`. The runner records source changes and exit codes. Its results need review before release claims.

## 2026-12-21 real isolated verification and regression

- Docker Desktop local Linux engine and the existing pinned image were verified. `ECHA_TEST_DOCKER=1` ran 10/10 focused isolated runner and cleanup tests with real containers. `.data/docker-isolated-verification.log` contains the results.
- `4879c17` passed a production Edge smoke with real authenticated build, lint, isolated Node tests, independent review and submitted completion. The browser interceptor initially blocked the verification POST; the corrected smoke passed. `.data/real-workspace-verification-ui.log` records the final result.
- `09ec9cb` regression used the project-local Windows native toolchain. Web 771/771, root and web builds passed. Root 1,839 passed, 1 failed and 10 skipped. The failure combined an otherwise valid file with a linked directory that correctly makes coverage incomplete. `9623fba` fixed the fixture and its focused test passed. The source tree changed during this run, so the counts describe the working-tree run only. A new full run is required.
- `4941a3e` passed 16 focused tests with one Docker opt-in skip before the real Docker run. `bc0ee5d` passed 12 focused tests and root typecheck. `c25b5ca` and `968d6de` passed six focused web tests, web typecheck and production Edge focus/draft smokes.
- `2497939`, `4c347ba` and `38a7bd6` passed real Windows installer upgrade/rollback and corruption tests. Unsigned packages do not establish publisher signing or clean-machine acceptance.

## 2026-12-21 engineering and release verification

- Clean `d528d4b` passed 1,800 root tests, 13 skipped and zero failed, including 45/45 installed-browser tests. Web passed 762/762. Both typechecks and builds passed. Logs are in `.data/regression-d528d4b-{root,web}.log`.
- `e49c1d9` passed 17 focused native patch/claim tests. `45f204c` passed 22 permission tests. `7665179` passed 14 remote/environment tests. Both typechecks passed.
- `321cc36` passed two focused API tests, with one Docker-dependent test skipped. `a56a91c` passed four focused web tests, web typecheck and production Edge native lint smoke.
- `12c8f96` passed five focused agent tests and real local Qwen 2.5 3B synthetic engineering probe with restricted read/edit/completion tools. Exact fixture content was checked before the host Node test ran. TypeScript lint/build and independent review passed. Docker-isolated execution was not verified.
- `247caec` and `9d7805d` passed actual installed desktop launch, WebView2, normal shutdown, SQLite integrity and live backup/restore on an unsigned `e49c1d9` Windows candidate. Signing and independent clean-machine acceptance remain open.
- Full regression at `12c8f96` is running in `.data/regression-12c8f96-root.log`. The one-line permission fence in `b8a3ea3` was typechecked separately.

## 2026-12-21 follow-up verification

- Clean 4fcbb2f full regression passed 1,780 root tests, zero failures and 17 skips, and 762 web tests with zero failures. Both typechecks passed. Native SHA-256 matched the root build. These counts precede the follow-up commits.
- c5d7327 passed both typechecks, two focused tests and isolated production Edge smoke for saved image references, consent, cancellation and project isolation. Image editing used a synthetic loopback service.
- f1f4aa7 passed Rust release build, three Rust tests, JavaScript syntax and an isolated Windows native-menu restart smoke with a missing launcher.
- 421a5f5 passed 10 event-trigger tests and root typecheck. cdf205f passed four focused tests, both typechecks and production Edge conversion and PNG persistence smoke using the real local worker.
- 1ceaf0a passed seven focused vision tests and root typecheck. Actual loopback Ollama Moondream 1.8b inference through the project API and streaming registry recognized the synthetic red shape, with project isolation and checksum verified. An earlier short question returned an empty answer. Descriptive prompting succeeded. Probe output omits model text. The isolated service was stopped afterward.
- 063f5fa passed two focused tests, both typechecks and isolated production Edge memory-save smoke using a synthetic vision fixture.

## 2026-12-21 library and recovery verification

- Clean `67ebdde` root regression reported 1,774 passed, three failed and 17 skipped. Failures concerned recovery schema validation, a stale version expectation and a native runtime fixture. `4fcbb2f` repaired them. Clean focused regression passed 24/24 and root typecheck passed.
- `ea1fe84` passed two focused web tests and an isolated Edge saved-image chat flow with real OCR and a fixture model. `fb902a6` passed four focused tests, both typechecks and an Edge comparison with the real local pixel worker and synthetic images.
- `09876cc` and `a9a2b6e` passed event correlation, image lifecycle and filter tests. `0ebade0` passed four project export and upgrade tests and root typecheck.
- `1d76d9a` passed focused API tests, both typechecks and Edge with a synthetic local Ollama vision adapter. Real vision inference remains unverified. `e9273f9` passed focused search tests, both typechecks and Edge opening document 105.
- Full clean regression at `4fcbb2f` is running.

## 2026-12-21 chat, providers and images

- `67ebdde` passed both typechecks, 24 focused backend tests, five chat reconnect tests and three project export tests. Production Edge verified chat reload and Stop with deterministic inference. The image library smoke used a local image fixture and real storage, including isolation and deletion.
- Production Edge verified explicit chat, streaming, structured output and tool calling for local Ollama qwen2.5:1.5b. Earlier provider probes passed narrow Ollama and FreeLLMAPI capabilities. OmniRoute discovery passed and inference returned HTTP 429.
- `0b10129` repaired a stale temporary-chat test and regenerated the dark theme. All 760 web tests and web typecheck passed. `f3ff76d` passed a disk-backed v87-to-v88 migration, standalone artifact and image export, cross-project isolation and corruption test, plus root typecheck.
- A clean detached `67ebdde` root regression with SHA-256 matched native artifacts is running. Its result is pending.

## 2026-12-20 transport and diagnostics verification

- `b6eea4e` passed 13 focused chart/generative UI tests. `a5e59a7` passed three focused diagram tests and web typecheck. Initial assertions corrected React's text separators and duplicate test edges.
- `ca0a154` passed three backend tests and an isolated production Edge download smoke using real Hono/SQLite. The downloaded OTLP JSON contained two correlated spans and no session token.
- `3a4c757` passed three real loopback Elysia transport tests and root typecheck. A production entry-point smoke and clean regression are in progress.
- Live synthetic probes passed discovery, chat, multi-event streaming, structured output and tools for Ollama and FreeLLMAPI. OmniRoute discovery passed; inference returned HTTP 429 and its circuit opened. No credentials or provider response text were logged.

## 2026-12-20 verified recovery slices

- Clean detached `6359396` passed 1,755 root tests with 10 skipped and 743 web tests. Both typechecks passed. Native helper binaries were SHA-256 matched to previously verified builds.
- `f7415a0` passed 10 focused XLSX/chart tests. Installed Excel opened generated bar and line workbooks and exposed each chart, title, series and numeric cell. An invalid chart namespace found during initial Excel verification was corrected.
- `4db4a51` passed 8 focused backend tests and 5 focused web tests, both typechecks and a staged secret scan. Production Edge verified interrupted-stream replay and Stop with a deterministic provider, and authored chart/diagram saves against SQLite. The v86 migration retained dependent version and verification rows.

## 2026-12-20 paused verification

- fe85502 passed 8 memory-pipeline tests and root typecheck. The staged secret check passed after replacing credential-shaped test literals with constructed fixtures.
- 6359396 passed 5 focused historical Git tests including existing coverage, root/web typechecks, production build and isolated Edge history/diff smoke. The standalone historical diff test passed 3/3 after adjusting a credential-shaped fixture.
- b4fa43b passed isolated production Edge Stop/disconnect smoke after the final project-switch fence. Provider was deterministic. The clean integrated regression was started and interrupted, with no final result collected.
- Uncommitted conversation export passed 2 focused tests and web typecheck before the final cancel-control edit. Browser verification remains pending. Uncommitted stream journal has no verified result.

## 2026-12-20 focused recovery and engineering verification

- 8132719 passed six focused backend tests, ten focused web tests, both typechecks, production web build and an isolated Edge/Hono/SQLite comparison smoke. The first smoke exposed a missing fixture publication field, which was corrected.
- d5e782e passed four focused filesystem tests and root typecheck. 6810d54 passed eight browser-download tests and root typecheck.
- a9c8bc7 passed four focused real-Git and API tests, both typechecks, production build and Edge history inspection, pagination and HEAD-fence smoke. The initial smoke selected the wrong fixture commit; the selector was corrected.
- 4869c62 passed 20 scheduling tests and root typecheck, including corrupt-row isolation and SQLite failure recovery.
- b4fa43b passed web typecheck and a production Edge chat smoke with a deterministic provider. Stop during save and disconnect/reconnect produced no inference requests. The normal-send control produced one. The isolated smoke passed twice before the final project-switch fence and is being rerun on the final source.
- check:acceptance and check:release report 104 partial requirements, 19 unverified phases and releaseReady false. A clean b37eec5 regression passed 1,738 root tests with 10 skipped and 737 web tests. The next clean regression is at b4fa43b.

## 2026-12-20 latest focused verification

- 5c6ea41 passed 5 conversation draft tests, web typecheck, production build and direct Edge draft isolation. The browser smoke initially targeted the wrong workspace and raced composer readiness. It passed after both test setup fixes.
- 231c0a6 passed 21 focused speech tests, web typecheck and production build. Edge used real local Kokoro for two sections with a controlled ended event, then verified stop and discard. Physical audio was not verified.
- d6b9c76 passed 12 focused remote worker tests, including an actual loopback HTTP worker, capability isolation, result validation, retry and schema 85 migration. Root/web typechecks and the production web build passed. External hosting remains unverified.
- Cargo clean dry-run and execution confirmed 6,618 generated files and 2.8 GiB removed. Existing native release binaries and the project-local toolchain were retained.

## Local fetch, inference monitoring and concurrent workload

- `4ed3815` passed three focused tests, both typechecks, production build and real Edge/local Git approval, fetch and dirty-file preservation. Permission is rechecked before the ref update.
- `8831735` passed three focused tests, both typechecks, production build, dependency audits and Edge diagnostics monitoring.
- `149ed62` passed six focused tests and strict TypeScript. A real loopback Ollama run with qwen2.5:1.5b completed 13 streams, 12 overlapping UI measurements. Loaded UI p95 was 48.491 ms, first-content p95 62.373 ms, total inference p95 70.199 ms, client cancellation cleanup 1.048 ms. Five device-wide NVIDIA samples peaked at 1,630 MiB and 47.47 C. The isolated workload used synthetic PCM, with no physical audio or sustained thermal verification.
- `2baf949` passed four composer tests, web typecheck/build and production Edge recovery smoke using the keyboard shortcut.


## Native cancellation, GPU telemetry and detached regression

- Clean `ad041c0` passed root 1,717, skipped 10, web 732, both typechecks. Native artifacts were SHA-256 matched and installed JS dependencies junctioned.
- `0dc386f` passed Rust formatting and release build, TypeScript and five terminal checks using a freshly built isolated helper, including actual descendant cancellation.
- `f750a6f` passed six focused tests and TypeScript. Real loopback Ollama profiling captured NVIDIA utilization, VRAM, temperature and clock-reason masks on this host. Device-wide samples may include other processes. The report is in `.data/local-inference-nvidia-profile.json`. A staged scan flagged a pre-existing synthetic secret test literal; it was renamed and the scan passed.


## Research documents and Git inspection

`7625fab` passed focused backend and web tests, both typechecks, production build and real Edge smoke checks for final research PDF/DOCX, Git divergence and bounded terminal batches. The report smoke first exposed a stale comparison selector and a DOCX XML-run assumption. Both were repaired and the full durable report smoke passed. Native ConPTY and governed pipe verification passed for terminal batches.


## Worktree and receipt freshness verification

- `ad041c0`: five focused backend tests, four web receipt tests, both typechecks and production build passed. Real Git and native workspace snapshots passed isolated Edge smokes. The first web test invocation from the root used the wrong JSX configuration. The web-directory rerun passed.
- Clean `11657fc` Windows build passed inventory for 13,593 files and seven SBOMs. Isolated managed install, reinstall, status, authenticated API, health, web, uninstall and data preservation passed. Existing JS dependencies were linked. The package remains unsigned and development-only.


## Repository history and native probe verification

- `1878399` and `2432889` passed 15 focused tests, both typechecks and the production web build. A real Edge/Hono/SQLite/Git smoke verified pagination, changed-HEAD rejection and refresh. The first smoke exposed a stale-HEAD refresh bug, repaired before the passing rerun.
- Live Notepad discovery exhausted its bounded attempts. Read-only diagnostics showed a packaged Notepad window in a pre-existing process. No edit or save was performed.
- Clean `11657fc` passed 1,706 root tests with 10 skipped, 732 web tests and both typechecks. Installed dependency trees were linked and fresh native binaries were hash-checked in the detached checkout.


- Clean `17882fb` root regression passed 1,704 tests with 10 skipped and zero failures. Both typechecks passed. Web passed 726 with one stale activity assertion, repaired in `fa212b4`. The next clean regression is underway.

- `11657fc` passed focused backend and web tests, both typechecks, production build and an actual Edge/Hono/SQLite smoke with a controlled loopback embedding service. Live embedding quality remains unverified.

## 2026-12-20 native and voice verification

- Fresh native builds using the project-local Microsoft toolchain succeeded for all four Rust components. Rust tests passed 25/25 and isolated native integration tests passed 31/31. Windows UIA enumeration returned 18 windows. The desktop release linked with missing debug-PDB warnings. Native runtime tests used copied, hash-matched binaries and isolated source.
- `a3f6dd4` passed a focused toolchain environment test. A detached full runner build is in progress. `f306423` passed four focused draft/location tests and a production Edge smoke with the native workspace reader.
- `d271fa8` passed five backend and ten web voice tests, both typechecks, production build and an Edge/Hono/SQLite smoke with controlled media, WebRTC and upstream events. Live speech and physical audio remain unverified.
- The clean `17882fb` web run found one stale activity-count assertion, repaired in `fa212b4`. The root regression is still running.
- `a3f6dd4` full scoped toolchain runner passed in a detached checkout, including desktop release linking. A mixed-provenance fixture with the new desktop executable passed actual WebView2 navigation, HTTP health, rendered root and normal shutdown. The fixture does not establish clean-source package provenance. Logs are under ignored `.data/toolchain-probe`.

## 2026-12-20 recovery and navigation verification

- Clean `123dfcc` passed 1,698 root tests with 11 skipped and 722 web tests. Both typechecks and offline frozen installs passed. Three prebuilt native artifacts were hash-checked, and no native rebuild was included in that regression.
- `930cc1d` passed 21 focused release tests. Snapshot checks detect observed file and directory changes during verification, without providing an atomic snapshot.
- `633a58e` passed two focused tests, web typecheck and production Edge/Hono/SQLite specialist search and focus smoke. `ae25dbd` passed two focused tests and an Edge smoke using the native workspace reader and actual Monaco cursor positions.
- `93a2ea7` passed two pagination tests and four remote-panel tests, both typechecks, production build and an Edge/Hono/SQLite smoke. The smoke reached an older review beyond 50 newer entries and verified lost-response recovery. An initial smoke had a transient unlock timeout and a disabled refresh control in the test; the repaired rerun passed.

## 2026-12-20 native generation and infrastructure recheck

- `58aaa17` passed 11 focused stream/citation/diagnostic tests and root typecheck. `186d67e` passed 20 focused native generation, harness and citation tests and root typecheck.
- `6edf8d6` synchronized the installed dependency inventory after the Zod and Mermaid changes. Architecture, technology and 50-subsystem inventory checks passed. Root and web production audits reported no known vulnerabilities.
- Live loopback Ollama passed chat, streaming, structured output and tool calling. FreeLLMAPI passed discovery and all four inference checks. OmniRoute discovery passed and inference returned HTTP 429. No credentials or response bodies were recorded.

## 2026-12-20 memory, provider and MCP lifecycle

- `9a3a9df` and `01b80b2` passed focused video and routing tests and root typecheck. Real FFmpeg extraction and production Edge review passed.
- `7304403` passed web typecheck, build and a real Edge/Hono/SQLite effect-review smoke.
- `c1759cf` passed eight citation and diagnostic tests and root typecheck. `274c505` passed three focused web tests, web typecheck/build and a real Edge/Hono/SQLite memory deletion smoke.
- The clean `7304403` web run passed 721 tests and both typechecks passed. The root run exposed premature admission release during cancellation. `67bd03c` passed 22 focused coordination, routing and admission tests after repair.
- `123dfcc` passed 12 focused lifecycle tests and root typecheck, including real child termination and delayed HTTP cleanup. A fresh clean regression is in progress.

## 2026-12-20 selected task and stream recovery

- Clean `99a4e1a` passed 1,685 root tests with 11 skipped and 715 web tests. Both typechecks and offline frozen installs passed. Three prebuilt native artifacts were SHA-256 verified. Fresh native linking was outside the run. Logs are in `.data/*regress-99a4e1a*`.
- `c3ca4d6` passed six focused MCP subscription tests and web typecheck, including malformed, out-of-order and invalid UTF-8 frames.

- `c1c29b2` passed 10 focused citation and diagnostics tests after correcting a short fixture token.
- `4b3c8b2` passed four focused web tests, typecheck and production build. An Edge CDP smoke used real Hono, SQLite and the task harness with a deterministic provider fixture. It verified selected-task execution, project isolation and local-only privacy.
- `ec978b7` passed 10 focused project and MCP stream tests and web typecheck, including stalled cancellation.
- `078a9a4` passed 22 focused UI Automation and owned-child tests and root typecheck. Real child processes were tested. Physical UI actions remain unverified.

## 2026-12-20 automation, release and recovery checkpoint

- `4cff274` passed 33 schedule tests and root typecheck, including real SQLite recovery at both sides of a DST overlap.
- `9a9387b` passed two focused Windows installer tests and the isolated install, upgrade, rollback, corruption, pin and unlisted-file fixture. Whole-directory atomicity against privileged concurrent writers remains unverified.
- `252a150` passed 14 research review/report tests and root typecheck. `12e2371` passed nine stream/citation tests and root typecheck.
- `64d7eb6` passed 58 web API/save tests and web typecheck. The save helper retries only uncertain persistence with the same key, without regenerating the response.
- `64d1d92` verified lost-acknowledgment recovery in production Edge with real Hono/SQLite and a deterministic inference adapter. One assistant message and one inference were recorded.
- `99a4e1a` passed four focused tests, web typecheck/build and Edge project-decision search, expansion, focus and exact-review navigation with eight persisted tasks.
- `b05f217` passed 20 focused UI Automation tests and root typecheck using controlled native transports and audit failures. Physical UI actions were outside this check.
- `1df55e0` and `4b92754` reject incomplete provider streams and verify a failed gateway diagnostic span. The focused stream, citation and diagnostics suite passed after correcting a malformed fixture.

## 2026-12-20 chat and local tool checkpoint

- `401045a` and `e5963df` passed 60 focused API and bounded-stream tests, including cancellation and the exact response-size boundary.
- `83ad3e5` passed 17 focused Markdown and preview tests, web typecheck and production build. An Edge CDP smoke against the authenticated gateway and SQLite verified keyboard expansion, collapse, scroll-region access and full copying.
- `5bfe7bf` passed 16 focused Ollama protocol and prompt tests and root typecheck. Three live qwen2.5:3b runs failed both exact-answer cases against the unchanged scorer. Tool protocol correction reduced calls in those runs but did not establish reliable answer quality.
- The production UI benchmark passed seven budgets on this host using Edge, isolated SQLite, 10 measured iterations and one warm-up. Navigation was 492.75 ms and 1,000-message scroll p95 was 94.14 ms. The synthetic headless workload does not measure inference or physical accessibility. Report `.data/ui-benchmark-current.json`.
- Clean `5cf27e3` passed 1,673 root tests with 11 skipped and 705 web tests. Both typechecks and offline frozen installs passed. The root run used verified prebuilt native artifacts. `bb16524` passed eight focused citation/stream tests and root typecheck.

## 2026-12-20 workspace and recovery checkpoint

- `e04190c` clean detached regression passed 1,670 root tests with 11 skipped and 698 web tests. It used SHA-verified prebuilt native artifacts, including a stale ConPTY helper. Logs `.data/root-regress-e04190c.log` and `.data/web-regress-e04190c.log`.
- `a7dd8d7` passed seven real SQLite recovery tests, including injected trigger/view rejection, and root typecheck.
- `8b16e92` passed the production build and Edge CDP sidebar smoke against real Hono/SQLite at desktop, compact desktop and mobile widths. The smoke now waits for CSS application before measuring layout.
- `9d52eda` passed three frame scheduling tests and web typecheck.
- `ac6ac52` passed three grammar/security tests, 16 Markdown tests, web typecheck, production build and production dependency audit. Edge verified inert flowchart image rendering, unsafe-source fallback and copy controls against Hono/SQLite. Streaming remains literal until completion.

## 2026-12-20 activity and infrastructure checkpoint

- `9a74733` passed five focused decision tests, a production build and an Edge smoke with seven SQLite-backed reviews, keyboard expansion and exact task navigation.
- `49cae18` passed gateway configuration and real TLS worker abandonment tests. nginx itself is unavailable on this host.
- `3dd35e9` passed focused file and inventory tests and root typecheck. A prior release inventory matched 13,523 entries.
- `5ef44c0` passed focused comparison tests. Two live local Ollama runs confirmed the same model digest and produced a valid comparison. Client timings do not measure GPU or server resources.
- `ea467f3` passed seven focused worker recovery and response validation tests. `e04190c` passed the isolated image validation test. Both TypeScript checks passed.
- The clean `d58581d` regression had 1,666 root passes, one failure and 11 skips, plus 696 web passes and one failure. The two failures were repaired in `ea467f3` and `e04190c`. A fresh isolated regression is running.

## 2026-12-20 recovery and performance

- `49ff610` passed a focused failure-message test, web typecheck/build and Edge voice smoke including microphone denial before any cloud credential request. Controlled media and upstream were used.
- `723a5b6` passed five video validation tests and production Edge/FFmpeg smoke through the authenticated gateway with a synthetic MP4. The frame was staged without upload.
- `a40465a` passed the Windows managed installer lifecycle fixture suite, including incompatible upgrade cleanup and tampered-current rollback rejection. Log `.data/installer-stage-preflight-final.log`.
- `16e6549` passed root typecheck, focused comparison validation, and two real temporary SQLite benchmark runs with 50 rows and five iterations. These timings describe this host and synthetic data.

## 2026-12-20 integrated activity and terminal

- `efe887f` passed two web validation tests, six backend recheck tests, web typecheck/build and production Edge research smoke with controlled recheck responses.
- `30b6a3e` passed Windows-target `cargo check --locked --tests`, Rust formatting and TypeScript checks. The focused terminal run passed 15 with one skipped new-helper runtime test. The existing helper passed its independent ConPTY test and the API selected the pipe fallback. Fresh native linking remains unavailable.
- `2512e35` passed the timing unit test and web typecheck. `d58581d` passed Edge/Hono/SQLite smoke with controlled WebRTC and local provider responses, including continued transcript delivery while the delegated task ran. No physical audio or live cloud was tested.
- `dd0a85e` passed 14 focused Activity tests, web typecheck/build and production Edge/Hono/SQLite/SSE pause and resume smoke.

## 2026-12-20 voice input and worker recovery

- `290fd54` passed four microphone catalog tests, web typecheck/build and production Edge/Hono/SQLite voice smoke. Controlled media, WebRTC and upstream fixtures verified device removal, renewed consent, one queued task and no automatic message send. No physical audio or live cloud was tested.
- `67bc978` passed focused claim, completion and heartbeat recovery tests and root typecheck. Fault injection used the real API and SQLite. Both source commits passed staged secret scanning.
- Clean `f37a14c` web regression passed 687/687. The root run found terminal contract failures associated with the governed Git fixture and pipe transport. Repairs are being verified separately. Native compilation used hash-verified prebuilt artifacts.

## 2026-12-20 resumed verification

- `f0d5647` passed web typecheck/build and Edge realtime smoke with controlled media, including task review and objective focus. No task is created automatically.
- `cac4ac5` passed web typecheck, zoom unit test and Edge direct-CDP image comparison smoke against real Hono/SQLite. Synthetic images exercised comparison, mismatch, view switching and zoom.
- `fd26f81` passed 12 focused remote worker tests and root typecheck. SQLite tests cover expired credentials, privacy revocation, legacy quarantine and transaction rollback.
- Clean `9285ca0` root regression passed 1,650 with 10 skipped and web passed 683/683. Clean `f37a14c` regression is running with SHA-verified prebuilt native artifacts.

## 2026-12-20 latest focused verification

- `dfe1120` passed eight focused release tests and root typecheck. The prior real package inventory verified 13,523 files with the new SBOM reader. It is a prebuilt package with incomplete source provenance.
- `9285ca0` passed six root and six web focused voice tests, both typechecks, production build and Edge smoke with controlled media and upstream. Privacy recheck failure and cancellation stop the browser session. Browser timers govern revocation latency.
- `e778843` passed five focused gateway tests and ten focused web voice/transcript tests, both typechecks and production build. Edge/Hono/SQLite smoke verified separate transcription consent, ordered temporary transcripts, explicit draft insertion, no automatic sends and cleanup. Physical audio and live cloud remain unverified. The separate voice-task smoke passed.
- `381b449` passed nine focused terminal tests and root typecheck, including real Git configuration and parent-repository rejection. A fresh native build remains unavailable because the Windows linker is missing.
- Clean `9285ca0` web regression passed 683/683. Root regression was running at the latest checkpoint. Earlier full root results apply to `4e79f3d` only.

## 2026-12-20 latest verified source

- Clean detached `4e79f3d` root regression passed 1,642, failed 0, skipped 10. Web passed 680/680. Offline frozen installs succeeded. Logs are `.data/root-regress-4e79f3d.log` and `.data/web-regress-4e79f3d.log` with matching status files. Three prebuilt native artifacts matched the previous release manifest and native source was unchanged. Fresh native compilation was not performed.
- `4e79f3d` passed root/web typechecks, web build, focused realtime tests and the production Edge voice-task review smoke. Its transcription and model responses were controlled.
- `a4bcc72` passed focused synthesis validation and restart recovery tests and root typecheck. Legacy JSON retention and stale consumption rejection were exercised with SQLite.
- `afa67ce` passed focused gateway/HTTP tests and web typecheck. The production Edge realtime smoke exercised actual Hono and SQLite with controlled microphone, WebRTC and upstream responses. No live OpenAI account or physical microphone was verified. The build retains existing large-chunk warnings.
- Staged secret scans and `git diff --cached --check` passed for each checkpoint. The `4e79f3d` full regressions precede the later consent and synthesis changes.

# 2026-12-20 recovered verification

- Clean `7a94d90` root suite with native artifacts copied from the verified `9fca14c` package after source and SHA-256 checks passed 1,410, failed 0, skipped 10. See `.data/test-prebuilt-7a94d90.log` and `.status`. This run did not rebuild native code.
- Clean `7a94d90` web tests passed 673/673, typecheck and production build passed. The build reported existing large-chunk warnings.
- `.data/pipeline-prebuilt-7a94d90-r2.status` records `PASS_PREBUILT_NATIVE_PROVENANCE_UNAVAILABLE`. Inventory verified 13,524 files and managed Windows install, idempotence, status, runtime, CLI, uninstall and data preservation passed on this host. A fresh native build and source attestation remain unverified.
- `d2fe70e` passed six focused receipt tests and typecheck. `8ad5ed9` passed focused isolated runner tests with five Docker-dependent skips. `b127ebc` passed 25 focused provider tests with controlled responses and typecheck.
- `b63e091` and `8a5ccfe` passed real Edge direct-CDP production UI smokes against Hono and SQLite, plus focused tests and web typecheck/build. `e7ab0c7` passed nine plugin tests and root typecheck. Imported packages are declarative and require explicit activation.

## 2026-12-20 cancellation, review and release checks

- `512dd8c` passed 14 focused tests and root typechecking. Provider cancellation was controlled; SQLite coordination was real.
- `1e74794` passed two focused tests, web build and a real Edge/API/SQLite handoff smoke. The review decision remained unchanged.
- `cc5eb72` passed 15 daemon tests including real child crash recovery, and root typechecking.
- `6c076d9` passed eight focused evaluation tests. `560a0d8` passed ten evaluation tests. `f0d2c5f` passed three report-file and CLI tests, including real subprocess exit codes, and root typechecking. Self-comparison passed for an unsuccessful live report and does not imply task success.
- `0c1c594` and `e697545` passed focused release tests and typechecking. The entry audit passed on the existing package. The clean `a7d35f4` web regression passed 669/669 and production build completed with bundle-size warnings. Its root regression failed one traversal retry test, corrected by `7a94d90` with 38/38 focused tests and root typecheck passing.
- The clean `7a94d90` web regression passed 673/673, typecheck and build. The first root run could not find Cargo in its PowerShell environment. It was restarted with the installed Rust toolchain explicitly on PATH. The clean Windows package pipeline is also running with that environment.

## 2026-12-20 project history and release integrity

- `f16afae` and `1226107` passed focused web tests, typechecking, production builds and real Edge CDP checks against SQLite and the API. The project history smoke verified isolation, pagination, focus and exact task navigation. Browser cleanup may retain an isolated profile.
- `caa3ae3` passed 8 focused coordinator tests and root typechecking, including real SQLite contention and expiry.
- `7e08e42` passed focused digest tests and root typechecking. The updated verifier checked 13,522 files in `release-96fed37`. The clean `9fca14c` Windows package passed inventory and managed installation, runtime, CLI, uninstall and data-preservation smoke on this host. See `.data/pipeline-9fca14c.status`.
- `a7d35f4` passed 12 focused evaluation/prompt tests and root typechecking. The live `qwen2.5:3b` run in `.data/eval-expected-shape.json` exited 1. File selection hit the step limit and the untrusted-document answer contained the expected code with extra text. Both fail exact scoring.
- Clean root and web regression results for `a7d35f4` are pending in `.data/test-a7d35f4.*` and `.data/web-a7d35f4.*`.

## 2026-12-20 evaluation and performance checkpoint

- Clean `d831d84` root regression passed 1,593 tests, 10 skipped, zero failures. See `.data/test-d831d84.log` and `.status`. The source predates subsequent changes.
- Web regression at the `86cb0d6` source state passed 667/667. Production Edge/SQLite/API smoke verified open-question navigation, exact answer focus, persisted answer and queued task.
- `e31d562` passed 22 focused memory tests and root typecheck. Expiry cleanup is bounded to 100 rows per pass. WAL truncation is best effort with concurrent readers.
- `39e7c94` and `7a4e898` passed three focused benchmark tests and root build. Two real production Edge UI benchmark runs passed configured budgets on this host, including a 1,000-message conversation workload and compatible baseline comparison. Timings include CDP overhead and concurrent host activity. See `.data/ui-bench-39e7c94.json` and `.data/ui-bench-compare-39e7c94.json`.
- `bada95f` passed 11 focused evaluation tests and root typechecking. Real Ollama `qwen2.5:3b` reached both new cases after native path handling was corrected, but both scored incorrect. See `.data/eval-12-qwen3b-native-fixed.json`. Controlled adapter tests do not establish live model quality.

## 2026-12-20 activity and recovery checkpoint

- `597b857` passed root typechecking and 10 focused MCP privacy tests, including real stdio and loopback API. Denied prompts never reached the server.
- `3ef833c` passed web typechecking, build, five focused tests and a real Edge/SQLite/API focus and removal smoke. Remote fetching was not exercised.
- `da230d7` and `f4408d3` passed four focused local knowledge refresh tests, ten activity description tests and both typechecks. Events omit paths and errors, and retries avoid repeated events.
- `2ee58e3` passed 12 focused web tests, typecheck, build and Edge task-timeline navigation against real API and SQLite. The complete web run passed 666/666. See `.data/web-2ee58e3.log` and `.data/activity-current-timeline-retest.log`.
- Clean `03a9f42` root regression failed one browser frame test with a CDP evaluation timeout. The exact test passed in isolation. `d831d84` removes the fixture polling race and replaces synthetic credential literals. Three focused frame runs and two browser tests passed. The root typecheck and staged secret scan passed. A clean full regression is running in `.data/test-d831d84.log`.

## 2026-12-20 MCP privacy, knowledge status and release

- `fb63f03` passed root typechecking and nine focused tests, including real stdio and authenticated API denial. Tests were repeated after replacing synthetic credential literals.
- `abc9a3d` passed root/web typechecks, focused knowledge refresh and web controls tests, and production build with existing large-chunk warnings. Edge verified a real scheduled scan, timestamp agreement, project isolation and disable against isolated SQLite/API. See `.data/smoke-knowledge-refresh-ui.log`.
- `96fed37` Windows package built with clean commit/tree provenance, verified 13,522 files and seven SBOMs, and passed managed install/idempotence/status/runtime/CLI/uninstall/data preservation on this host. `.data/pipeline-96fed37.status` is PASS. Publisher signing and clean-machine acceptance remain unverified.
- Clean `03a9f42` root run had a browser Harness CDP evaluation timeout. The exact test passed in isolation, with browser profile cleanup warnings in the full run. Full regression remains unverified pending completion and diagnosis.

## 2026-12-20 isolated testing, recovery and project search

- The clean `584bdc6` root suite failed one lost-claim test, which expected the pre-nonce behavior. `d94e289` corrects the expectation to verify same-lease recovery and exactly one execution. Three focused runs passed 19/19 each.
- `0ecc7c5` passed typechecking and focused TSX preparation/runner tests. Docker-dependent cases were skipped because the local engine was unavailable. Real Node execution passed and failed the fixed TSX fixture as expected.
- `03a9f42` passed 17 focused web tests and a production Edge CDP search workflow against the real API and SQLite. The first full web run found stale generated dark CSS. `b5bd3f7` regenerated it, and the subsequent full run passed 663/663.
- `f553364` passed root typecheck and 15 focused recovery/remote claim tests. `938e7e9` fixed the acceptance checker to locate the authoritative table by its headings, with four tests passing. The release gate remains false.
- `96fed37` Windows release built with clean source identity and 13,522 files. See `.data/pipeline-96fed37.status` for final inventory and managed lifecycle results. The clean `03a9f42` root regression is in progress.
- `0fc27c7` passed two focused research search tests, web typechecking, production build and Edge CDP against real API and SQLite with seeded sources. No external fetch or model inference was exercised. Browser cleanup reported one retained isolated profile.
- The clean `03a9f42` root run exposed a browser frame Harness failure. Diagnosis and a focused clean-worktree retest are in progress.

## 2026-12-20 receipt and live provider evidence

- `96fed37`: root and web typechecks passed, 17 focused backend tests passed, 663 web tests passed and the production web build passed with existing large-chunk warnings. The final receipt web tests passed after replacing a synthetic credential literal with a generated test value.
- Production Edge direct CDP passed authenticated receipt display, cross-project denial and real native verification against HTTP and SQLite. The initial smoke failed on a navigation selector and the corrected run passed. No model inference was used. See `.data/receipt-ui-cdp-retest.log`.
- `862c545` focused stream tests passed. Live Ollama qwen2.5:1.5b passed discovery, chat, streaming, structured output and tools. Live FreeLLMAPI auto passed all five using a longer stream prompt with seven content events and nine chunks. Earlier probes had a timeout or only one content event. OmniRoute discovery passed and inference returned HTTP 429. No credentials or generated responses were recorded.
- The schema 85 `163ae51` package verified 13,519 files and passed managed lifecycle on this host. Its source provenance was unavailable. Clean `96fed37` package verification is running. The clean `584bdc6` root regression is running.

## 2026-12-20 diagnostic navigation and verification attestations

- `749956d` passed 27 focused diagnostics tests and both typechecks. `de738ba` passed nine focused web tests and web typechecking.
- `752f9ec` passed seven focused task navigation tests, web typechecking, production build and an isolated Edge task-list smoke.
- `584bdc6` passed root/web typechecking, 20 focused workspace review tests and three additional final attestation tests. The latter used real native workspace access and SQLite.
- `.data/root-checkpoint-163ae51.log` was contaminated by concurrent source edits and failed on a transient missing export. No full-suite pass is claimed. A clean detached-worktree run is pending.
- The clean `7466488` package passed inventory and managed installation, runtime, CLI and uninstall on this host. The `163ae51` schema 85 inventory passed, with source provenance unavailable in its manifest.

## 2026-12-20 native controls and distributed claim recovery

- `7466488` passed 17 focused UIA tests, root typechecking, Rust tests 4/4 and the optimized Rust build. Owned Windows fixture probes passed normal capture and password-control blocking. Foreign-process subtree behavior has code-level coverage only.
- `b7c0251` passed the production web build and Edge/CDP task navigation smoke using the application API and SQLite.
- `163ae51` passed root typechecking and 21 focused tests in `.data/claim-verify.log`. Tests cover real SQLite restart, schema 84 migration, backup restoration, tampered schemas, lost and truncated responses, clock skew and worker isolation.
- The full root suite is running in `.data/root-checkpoint-163ae51.log`. Clean Windows packaging and managed smoke are underway for `7466488`.

## 2026-12-20 composer and recovery verification

- `6267be7` passed 659/659 web tests, web typechecking and the production build. Vite reported its existing large-chunk warning.
- Production Edge/CDP passed Home artifact navigation and chat composer shortcuts, multiline editing, automatic resizing and preference persistence. The composer used a deterministic model adapter with real application API and SQLite state.
- The root regression at `3441449` passed 45 browser and 1,513 other tests with nine skips and one failure in an unleased running-task fixture. The corrected fixture passed 2/2 focused tests. A full rerun is pending.
- Root and web production audits passed. The dirty Windows package produced by an incorrect argument was excluded from release evidence.


## 2026-12-19 stable regression and follow-up

- `.data/root-stable-20261219.log` passed 1,344 tests with six Docker-dependent skips. This run precedes fcef5e6 and 389f960.
- `.data/web-checkpoint-389f960.log` passed 585/585. The production web build passed.
- Shared memory ranking and research quantities passed 16 focused tests and root typechecking. The live local Ollama probe completed ten synthetic queries with 768-dimensional embeddings and zero failures. Both lexical and hybrid recall and nDCG were 1.0 on this small corpus.
- Microphone recovery passed focused voice checks, web typecheck/build and production CDP with injected device removal. The smoke verified no microphone request before explicit selection. Physical audio was not tested.
- TSX preparation and evidence checks passed 15 focused tests with four Docker skips. Root typecheck and build passed. The pinned container image could not be checked on the stopped Docker engine.

## 2026-12-03 foundation

Environment: Windows 11 Home Single Language, Intel Core i5-12450H (8 cores / 12 logical processors), 16.5 GB visible RAM, Node v24.21.0, pnpm v12.18.0, Rust v1.98.1, NVIDIA RTX 3050 Laptop GPU with 4 GiB VRAM. These are local command results, not release benchmarks.

| Command | Exit | Result |
|---|---:|---|
| `pnpm install --frozen-lockfile=false` | 1 | pnpm initially blocked esbuild postinstall pending dependency approval. |
| `pnpm run typecheck` | 0 | TypeScript strict check passed. |
| `pnpm run test` (initial) | 1 | 4 passed, 1 failed: Node SQLite rows have a null prototype. Assertion fixed. |
| `pnpm approve-builds esbuild --yes` | 1 | Lockfile mismatch after pinning @types/node; resolved by regeneration. |
| `pnpm install --frozen-lockfile=false` | 0 | Dependency install and esbuild postinstall passed. |
| `pnpm run typecheck` | 0 | Strict typecheck passed. |
| `pnpm run build` | 0 | TypeScript build passed. |
| `pnpm run test` (final) | 0 | 5 passed, 0 failed, 0 skipped. |

The five tests cover schema/foreign keys, atomic writes and ordered events, idempotent retries, project isolation, and API auth/input rejection. They do not prove end-to-end model, desktop or gateway behavior.

## 2026-12-03 model adapter

| Command | Exit | Result |
|---|---:|---|
| `pnpm run typecheck` | 0 | Strict typecheck passed. |
| `pnpm run build` | 0 | TypeScript build passed. |
| `pnpm run test` | 0 | 9 passed, 0 failed, 0 skipped. Four new tests cover privacy routing, missing key behavior, provider URL validation and catalog failure. Mock fetch tests do not prove live inference. |
| `curl.exe ... http://127.0.0.1:20128/v1/models` | 0 | Live OmniRoute responded HTTP 401 without a key. |
| `curl.exe ... http://localhost:3001/v1/models` | 0 | Live FreeLLMAPI responded HTTP 401 without a key. |

Port check showed OmniRoute on `127.0.0.1:20128` and FreeLLMAPI on `[::]:3001`; no Ollama listener was found on port 11434. No credentials were read or printed.

## 2026-12-03 final foundation recheck

| Command | Exit | Result |
|---|---:|---|
| `pnpm audit --prod` with `@hono/node-server@1.19.9` | 1 | 4 advisories: 1 high, 3 moderate. |
| `pnpm audit --prod` with `@hono/node-server@1.19.18` | 1 | 1 moderate advisory remained. |
| `pnpm install --frozen-lockfile=false` with `@hono/node-server@2.1.11` | 0 | Patched version installed. |
| `pnpm run typecheck` | 0 | Strict typecheck passed. |
| `pnpm run build` | 0 | TypeScript build passed. |
| `pnpm run test` (first 10-test run) | 1 | 9 passed; HTTP smoke test raced server listen. Test synchronized on listening event. |
| `pnpm run test` (final) | 0 | 10 passed, 0 failed, 0 skipped; includes real loopback HTTP request/auth test. |
| `pnpm install --frozen-lockfile` | 0 | Lockfile reproducibility and supply-chain policy check passed. |
| `pnpm audit --prod` | 0 | No known production dependency vulnerabilities found. |

No UI, installer, model-generation or native Windows automation release scenario has been verified.

## 2026-12-03 durable task state

| Command | Exit | Result |
|---|---:|---|
| `pnpm run typecheck` | 0 | Strict typecheck passed. |
| `pnpm run build` | 0 | TypeScript build passed. |
| `pnpm run test` | 0 | 13 passed, 0 failed, 0 skipped. New tests cover transition validity, revision conflicts, idempotent task creation, restart readback, project isolation and v1→v2 migration. |

Task records do not yet drive external side effects or demonstrate crash recovery during one. The completion evidence field is a caller-provided string, not an independently verified proof.

## 2026-12-03 interrupted recovery verification

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm run typecheck` | 0 | Root strict TypeScript check passed. |
| `pnpm run build` | 0 | Root production build passed. |
| `pnpm run test` | 0 | 28 passed, 0 failed. |
| `pnpm --dir web run typecheck` | 0 | Web strict TypeScript check passed. |
| `pnpm --dir web run build` | 0 | Web production build passed. |
| `pnpm --dir web test` | 0 | 6 passed, 0 failed, including authenticated project SSE event parsing. |
| `pnpm audit --prod` / `pnpm --dir web audit --prod` | 0 | No known production dependency advisories. |
| `node web/scripts/smoke-cdp.mjs --production --live-inference` | 0 | Direct Chrome CDP production workflow passed with live Ollama response persisted through UI. |
| `git diff --check` | 0 | No whitespace errors. |
| `git check-ignore -v .data/*.key.dpapi .data/*.db` | 0 | Local key/database paths are ignored; `git ls-files .data` empty. |

The latest full root checks were run after the harness, API and tool changes. Web tests were rerun after adding SSE coverage. OmniRoute upstream inference is unavailable (HTTP 503, no active upstream); its model catalog/auth check is not counted as inference evidence.

## 2026-12-03 workspace context and verifier slice

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm run typecheck` / `pnpm run build` | 0 | Root TypeScript and production build passed. |
| `pnpm run test` | 0 | 31 passed, 0 failed. Includes bounded list/search, ignored sensitive paths, API root confinement, denial without read claims and successful current-file hash verification. |
| `pnpm --dir web run typecheck` / `pnpm --dir web run build` | 0 | Web checks and production bundle passed with task verification form. |
| `pnpm --dir web test` | 0 | 6 passed, 0 failed. |
| `pnpm audit --prod` / `pnpm --dir web audit --prod` | 0 | No known production dependency vulnerabilities. |

Workspace tool behavior was verified against temporary fixtures. The browser/CDP live-inference smoke was previously run on the recovery slice; it has not been rerun after the task workspace additions.

## 2026-12-03 approval and atomic patch groundwork

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm run typecheck` | 0 | Root strict typecheck passed after approval schema and APIs. |
| `pnpm run test` | 0 | 33 passed, 0 failed; exact proposal binding, expiry and revocation covered; patch tool refuses absent approval and performs an atomic expected-hash replacement in a temporary fixture. |

Patch recovery metadata is returned for rollback, but durable rollback API and reviewed UI preview are not yet connected. The task harness intentionally denies autonomous patch approval until a UI preview-and-approval handoff is implemented.

## 2026-12-03 reviewable workspace patch slice

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm run test` | 0 | 34 passed, 0 failed. Covers proposal preview, approve without mutation, expected-hash apply, and rollback restoring original bytes. |
| `pnpm run typecheck` / `pnpm run build` | 0 | Root TypeScript check and production build passed. |
| `pnpm --dir web run test` | 0 | 7 passed, 0 failed, including proposal and approval client routes. |
| `pnpm --dir web run typecheck` / `pnpm --dir web run build` | 0 | Web typecheck and production bundle passed. |
| `git diff --check` | 0 | No whitespace errors. |

The UI/API patch workflow uses temporary filesystem fixtures in tests. A live browser smoke was not rerun for this slice. Hard process termination between each rename has not been simulated.

## 2026-12-03 patch concurrency and recovery hardening

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm run test` | 0 | 34 passed, 0 failed; duplicate apply/rollback rejected and rollback preserves a user-modified target. |
| `pnpm run typecheck` / `pnpm run build` | 0 | Root checks passed. |
| `pnpm --dir web run test` | 0 | 7 passed, 0 failed. |
| `pnpm --dir web run typecheck` / `pnpm --dir web run build` | 0 | Web checks passed. |
| `pnpm audit --prod` / `pnpm --dir web audit --prod` | 0 | No known production dependency advisories. |
| `git diff --check` | 0 | No whitespace errors. |

These tests exercise sequential duplicate requests and user edits in temporary fixture directories. They do not simulate hard process termination between each filesystem rename.

## 2026-12-03 terminal and model capability slice

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm run test` | 0 | 37 passed, 0 failed; new capability-routing, terminal policy/cancellation, and authenticated terminal API tests. |
| `pnpm --dir web run test` | 0 | 7 passed, 0 failed. |
| `pnpm run build` / `pnpm --dir web run build` | 0 | Root and web production builds passed. |

Tests use temporary workspace fixtures and local Node/Git executables. Persistent terminal sessions and live model capability probes remain unverified.

## 2026-12-03 chat fallback and terminal approval slice

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm run test` | 0 | 39 passed, 0 failed; includes bounded fallback and single-use terminal approval. |
| `pnpm --dir web run test` | 0 | 7 passed, 0 failed. |
| `pnpm run build` / `pnpm --dir web run build` | 0 | Both production builds passed. |
| Direct Ollama chat/JSON/tool/SSE probes | 0 | Real loopback responses succeeded for `qwen2.5:1.5b`; streaming returned 3 data frames and `[DONE]`. |

Provider fallback tests use fixtures. Live gateway outage failover and persistent terminal recovery are still unverified.

## 2026-12-03 interactive terminal and MCP stdio slice

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm run test` | 0 | 43 passed, 0 failed, including real MCP subprocess/API and interactive Git object session fixture tests. |
| `pnpm --dir web run test` | 0 | 7 passed, 0 failed. |
| `pnpm run build` / `pnpm --dir web run build` | 0 | Both production builds passed. |

Interactive terminal uses process pipes and ephemeral in-process session state. MCP coverage is stdio legacy handshake only; no live third-party server was exercised.

## 2026-12-04 memory retrieval and dual MCP transport slice

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm run test` | 0 | 47 passed, 0 failed; includes project memory retrieval, HTTP MCP API, stdio MCP, terminal and provider fallback coverage. |
| `pnpm --dir web run test` | 0 | 8 passed, 0 failed. |
| `pnpm run typecheck` / `pnpm --dir web run typecheck` | 0 | Both strict checks passed. |
| `pnpm run build` / `pnpm --dir web run build` | 0 | Root and web production builds passed. |
| `pnpm audit --prod` / `pnpm --dir web audit --prod` | 0 | No known production dependency vulnerabilities. |
| `node web/scripts/smoke-cdp.mjs --production --live-inference` | 0 | Direct CDP production workflow passed with a real local Ollama answer saved in the conversation. |
| Current `.env.example` credential scan | 0 | Provider key fields are blank; no credential value exists in the current sample file. A historical local Git revision did contain values; see BLOCKERS.md. |

MCP protocol fixtures use local stdio and HTTP servers; a live third-party MCP server and modern stateless MCP revision remain unverified. The browser smoke verifies chat persistence but does not inspect the exact serialized memory context sent to inference.

## 2026-12-04 bounded MCP schema and autonomous ToolRegistry integration

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm exec tsx --test test/mcp-http.test.ts test/mcp.test.ts test/harness-mcp.test.ts test/json-schema.test.ts test/mcp-config.test.ts` | 0 | 11 passed, 0 failed; nested schema validation, fail-closed unsupported schemas, tool filtering, actual MCP stdio subprocess invocation through ToolRegistry, audit/idempotency evidence, annotation stripping and local-only nonconnection. |
| `pnpm run test` | 0 | 53 passed, 0 failed, 0 skipped. |
| `pnpm run typecheck` / `pnpm --dir web run typecheck` | 0 | Both strict checks passed. |
| `pnpm run build` / `pnpm --dir web run build` | 0 | Root TypeScript build and web production bundle passed. |
| `pnpm --dir web run test` | 0 | 8 passed, 0 failed, 0 skipped. |
| `pnpm audit --prod` / `pnpm --dir web audit --prod` | 0 | No known production dependency vulnerabilities. |
| `node web/scripts/smoke-cdp.mjs --production --live-inference` | 0 | Direct CDP production workflow passed project/conversation/task creation, task cancellation, branching, desktop/mobile layout and persisted assistant response from live local Ollama. |
| `.env.example` secret-pattern scan | 0 | Provider keys and MCP bearer token are blank; no configured value matched. |

One initial full run failed because the HTTP MCP test still expected the pre-validation request count; the expectation was corrected and focused plus full tests then passed. A later hardening run caught an overbroad test assertion because the generic model-visible tool description contained the ordinary word “lookup”; the description was made identifier-free and the full root suite reran at 53/53. One initial CDP run failed on a stale conversation-form selector; the script now targets the rendered adjacent form and its rerun passed. MCP harness integration uses a mock model response and real stdio fixture, not live model tool selection or a third-party MCP server. Only a bounded JSON Schema subset is supported, and unsupported schema keywords make a tool unavailable. Autonomous MCP is excluded in local-only mode because configured processes have no enforceable network sandbox. The configured “read-only” classification is not independently verified against server behavior.

## 2026-12-04 MCP failure isolation follow-up

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm exec tsx --test test/mcp-http.test.ts test/mcp.test.ts test/harness-mcp.test.ts test/json-schema.test.ts test/mcp-config.test.ts` | 0 | 12 passed, 0 failed; includes a real MCP subprocess crash, failed-effect audit, sanitized failure result, and successful native workspace fallback. |
| `pnpm run test` | 0 | 54 passed, 0 failed, 0 skipped. |
| `pnpm run typecheck` / `pnpm --dir web run typecheck` | 0 | Both strict checks passed. |
| `pnpm run build` / `pnpm --dir web run build` | 0 | Root and web production builds passed. |
| `pnpm --dir web run test` | 0 | 8 passed, 0 failed, 0 skipped. |

The new fallback path catches MCP invocation failures except task cancellation, removes the failed MCP tool from the next model request, and reports duplicate in-flight tool calls as unavailable. Its fixture uses a mock model to choose tool calls; it does not establish live model tool selection or third-party server behavior. Dependency audit and direct CDP evidence remain from the immediately preceding MCP integration verification; no dependencies or frontend files changed in this follow-up.

## 2026-12-04 terminal session restart recovery

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm exec tsx --test test/terminal-sessions.test.ts test/foundation.test.ts test/tasks.test.ts` | 0 | 17 passed, 0 failed; schema 8 migration, persisted output, prior-boot running-session interruption, project isolation, no input/stop after interruption, retention cap and command exit/cancellation. |
| `pnpm run test` | 0 | 57 passed, 0 failed, 0 skipped. |
| `pnpm run typecheck` / `pnpm --dir web run typecheck` | 0 | Both strict checks passed. |
| `pnpm run build` / `pnpm --dir web run build` | 0 | Root and web production builds passed. |
| `pnpm --dir web run test` | 0 | 9 passed, 0 failed, 0 skipped. |
| `node web/scripts/smoke-cdp.mjs --production --live-inference` | 0 | Production UI session was restored after page reload and graceful ECHA API restart on the same database. It returned as interrupted, disabled input/stop, and did not create a duplicate command. A real local Ollama answer also persisted in the chat. Desktop/mobile UI and conversation/task flows passed. |

The startup-recovery unit test seeds a prior-boot running record; the browser smoke exercises the actual graceful shutdown path. The engine still uses process pipes and a fixed Git object command; native ConPTY and general terminal environment/cwd controls remain pending. No dependency changed in this work unit; the previous production audits remain the current dependency evidence.

## 2026-12-04 automatic project memory and retention

| Command / workflow | Exit | Result |
|---|---:|---|
| `pnpm exec tsx --test test/memory-pipeline.test.ts test/memory.test.ts test/terminal-sessions.test.ts` | 0 | 13 passed, 0 failed; extraction/privacy exclusions, opt-in, project isolation, deduplication, contradiction supersession, durable restart recovery, disable behavior, bounded sanitized retries, retention expiry, manual-note persistence and terminal migrations/recovery. |
| `pnpm test` | 0 | 65 passed, 0 failed, 0 skipped, including TypeBox memory-settings request validation and authorization ordering. |
| `pnpm --dir web test` | 0 | 10 passed, 0 failed, 0 skipped. |
| `pnpm typecheck` / `pnpm --dir web typecheck` | 0 | Both strict typechecks passed. The first web check caught missing `expiresAt` in its API type; the type was fixed and the check passed again. |
| `pnpm build` / `pnpm --dir web build` | 0 | Root and web production builds passed. |
| `pnpm install --frozen-lockfile` | 0 | Lockfile install passed after adding `typebox@1.4.7`. |
| `pnpm audit --prod` | 0 | No known root production dependency vulnerabilities after TypeBox addition. Web dependencies were unchanged; the prior clean web audit remains the latest web audit evidence. |
| `node web/scripts/smoke-cdp.mjs --production --live-inference` | 0 | Direct CDP verified project/conversation/task flows, reload and API restart with interrupted terminal recovery/no command replay, local Ollama answer persistence, per-project memory opt-in and capture, desktop/mobile layout, and no console warnings/errors. Screenshot evidence: `web/evidence/production-desktop-cdp.png`, `web/evidence/production-mobile-cdp.png`, `web/evidence/live-inference-cdp.png`. |
| Node `node:sqlite` FTS5 probe | 0 | Created an FTS5 virtual table in an in-memory database and found a matching indexed term. |
| Git credential-pattern/ignore review | 0 | Zero added credential-pattern hits; `.data/` and `.env` are ignored. |

The first production CDP run failed because a delayed initial project-list response overwrote a project created immediately after unlock. The UI now merges initial results with current projects and preserves the active selection; the full production CDP workflow then passed. Another first-pass failure was a type mismatch for the new expiry metadata; the web API type was corrected. Inference used local Ollama `qwen2.5:1.5b` through `ollama-custom`, not a mocked provider. Memory extraction itself is deterministic; this does not verify semantic model quality. Temporary-session exclusion, embeddings/vector/hybrid retrieval evaluation, manual edit/export and deletion from backups remain unverified.

## 2026-12-04 resumed implementation verification

| Command / check | Result | Evidence |
|---|---:|---|
| pnpm test | 81/81 passed | Includes knowledge sync generation conflicts, short credential/private-path filtering, hard-link exclusion, parser limits, and direct CDP protocol tests. |
| pnpm typecheck / pnpm build | Passed | Strict root TypeScript check and production compilation. |
| pnpm --dir web typecheck / pnpm --dir web test | Passed; 16/16 tests | TanStack cancellation/cache isolation/polling and API client contracts. |
| pnpm --dir web build | Passed | Vite production bundle: 314.32 kB JS, 96.62 kB gzip; 24.33 kB CSS, 6.49 kB gzip. |
| pnpm audit --prod; pnpm --dir web audit --prod | Passed | No known production dependency vulnerabilities. |
| git diff --check | Passed | Git printed only CRLF normalization warnings. |
| node web/scripts/smoke-cdp.mjs --production --live-inference | Failed at restart | Initial browser auth, project/conversation/task creation/cancel, branch, and terminal-history reload passed. Restart polling returned fetch failed; post-restart recovery, inference, screenshots and knowledge workflow were not reached. An isolated fresh-process same-port API restart passed separately. |


## 2026-12-04 production CDP follow-up

| Command / check | Result | Evidence |
|---|---:|---|
| node web/scripts/smoke-cdp.mjs --production --live-inference | Passed | Direct CDP verified authenticated app access, project/conversation/task flows, restart recovery without command replay, actual local Ollama inference, opt-in memory provenance, keyboard knowledge index/search/clear, stale and deleted-file reconciliation, desktop/mobile layouts and screenshots. No console errors. |
| pnpm --dir web typecheck / pnpm --dir web test | Passed; 16/16 | Repeated after the accessible Clear index label and selector update. |
| pnpm --dir web build | Passed | Production bundle used by the successful CDP smoke. |
| node --check web/scripts/smoke-cdp.mjs | Passed | Browser acceptance script syntax validated. |

## 2026-12-04 document route and project skill integration

| Command / check | Exit | Result |
|---|---:|---|
| `pnpm test` | 0 | 94 passed, 0 failed, 0 skipped. Includes 4 Elysia document API tests and 9 project skill/harness tests. |
| `pnpm typecheck` | 0 | Strict root TypeScript check passed. |
| `pnpm build` | 0 | Root production build passed; output used by direct-CDP verification. |
| `pnpm --dir web test` | 0 | 17 passed, 0 failed, 0 skipped. Includes authenticated document upload, exact 2 MB acceptance, request cap and preflight oversize rejection. |
| `pnpm --dir web typecheck` | 0 | Strict web TypeScript check passed. |
| `pnpm --dir web build` | 0 | Production Vite build passed; 2,268 modules transformed, JS 322.26 kB raw / 98.93 kB gzip. |
| `pnpm audit --prod` | 0 | No known root production dependency vulnerabilities. |
| `pnpm --dir web audit --prod` | 0 | No known web production dependency vulnerabilities. |
| `node --check web/scripts/smoke-cdp.mjs` | 0 | CDP smoke script syntax passed. |
| `git diff --check` | 0 | Passed; Git emitted only Windows CRLF normalization notices. |
| `node web/scripts/smoke-cdp.mjs --production --live-inference` | 0 | Direct Chrome CDP against the built Node service passed authenticated project/chat/task flows, safe terminal restart recovery without replay, real local inference and memory provenance, document picker/keyboard extraction/source references/clear/oversize rejection/mobile bounds, project knowledge search/stale withholding/update/deletion, desktop/mobile layouts, and no browser console errors. Screenshots: `web/evidence/production-desktop-cdp.png`, `web/evidence/production-mobile-cdp.png`, `web/evidence/live-inference-cdp.png`, `web/evidence/production-document-parser-cdp.png`, `web/evidence/production-document-parser-mobile-cdp.png`. |

The skill matching tests use a fixture workspace and deterministic model adapter; they verify context selection/security behavior, not model compliance with the skill. The document CDP fixture exercises actual local parsing through the mounted Node route; PDF/Office/OCR and cloud document paths were not tested. Overall requirements 030, 036, 066 and 094 remain partial.

## 2026-12-04 current-session live model/provider checks (07:05 UTC)

| Probe | Result | Evidence boundary |
| --- | --- | --- |
| Ollama `qwen2.5:1.5b` chat at loopback `:11411` | Pass | Actual completion contained the requested marker. |
| Ollama SSE streaming | Pass | Parsed event stream contained the requested marker. |
| Ollama JSON-object output | Pass | Parsed JSON matched the requested `status` and `count` fields. |
| Ollama function tool calling | Pass | Actual response included the requested `record_result` function call. |
| FreeLLMAPI authenticated catalog and completion | Pass | 333 models discovered; actual completion contained the requested marker. DPAPI credential was kept in process memory and never reported. |
| OmniRoute authenticated catalog | Pass | `/v1/models` returned HTTP 200. |
| OmniRoute actual completion | Blocked | `/v1/chat/completions` returned HTTP 429; no HTTP 401 observed. This is not counted as verified OmniRoute inference. |

The Ollama feature probes used its documented OpenAI-compatible fields, excluding `tool_choice`, which the current compatibility page marks unsupported. They are functional probes, not quality or performance benchmarks.

## Recovery rerun

- Native compiled smoke passed. Focused workspace scope and approval tests passed 6/6. Full pnpm test passed 151/151 with zero skips after changing the root replacement fixture to use an otherwise readable path.

- Checkpoint ce8a7b4: pnpm build, pnpm --dir web build, and node web/scripts/smoke-cdp.mjs --production --live-inference all exited 0. The browser verified plugin consent cancellation and exact single-scope grant, real Ollama inference, document extraction, knowledge refresh, restart recovery and responsive layouts.

- Plugin settings checkpoint 933a8fc: web typecheck, 26 tests, production build and live CDP passed. CDP saved changed values, checked a fresh authenticated GET, and reopened the form.

- 078d168: plugin and configuration suites 15/15, root typecheck/build, and production live CDP verified project-specific source limits and excerpt guidance in the skill preview.

- 3ac60a7: focused configuration tests 8/8, web tests 26/26, root and web builds and production CDP passed. CDP confirmed the skill selector appears with the granted skill. Task request context and project isolation verified with a test model adapter.

- ec1cab4: production CDP with live Ollama exited 0. Browser queued a task, selected the approved research skill, and the model reported the configured 12-source limit and enabled excerpts through the completion tool. The task reached verifying; no independent completion was claimed.

- b2e6206: SQLite recovery tests 2/2; root typecheck and build passed; compiled backup/restore CLI round trip passed on Windows with a fixture database. Restore into a fresh directory preserves the active database.

- 0168bb6: database recovery and tool tests 8/8 and root build passed. A restored fixture proved interrupted task blocking, persistent uncertain effects, idempotent reconciliation, and unchanged queued work and source data.

- 58e3256: production CDP with live inference exited 0 after starting the server from a restored snapshot. Authenticated tasks/events routes reported the blocked task and single uncertain effect, and SSE replay returned that event as the first frame after its preceding cursor.

- 3f35cfd: recovery tests 3/3, web 26/26, both typechecks/builds, and production live CDP passed. Browser displayed one recovered uncertain effect. API tests covered authentication, project isolation and omission of result and input metadata.

- e422e12: recovery 3/3, both production builds, and production CDP passed. CDP recorded an inconclusive effect review after restored startup; tests verified project scope, idempotent repeat, and unchanged task and effect execution state. Two earlier CDP runs failed because Ollama paraphrased the configured limit incorrectly; requiring a verbatim settings quote passed.

- b822ebe: pnpm test passed 156/156 with zero skips. Restored task, uncertain tool effect and review events share the task correlation ID and retain sequence-based replay.

- 61c7504: task contract, foundation, and recovery tests 12/12; root typecheck/build and production CDP passed. Browser smoke checked OpenAPI authorization on the running restored gateway.

- ccac443: root suite 157/157, updated lifecycle contract regression, typecheck, build and production live CDP passed. Malformed run requests leave queued tasks untouched, invalid claims return 400, and fabricated completion evidence through transition returns 409.

- cdd7a2f: contract and foundation tests 10/10, root typecheck/build, and production CDP passed. Conversation tests verified schema-conforming responses, identical message retry, conflict on a changed body, and project isolation.

- 976b617: focused API contracts 2/2, root/web typecheck and build, and production CDP passed. CDP loaded 50 recent messages from a 51-message conversation then loaded the remaining message. API tests verified a stable older page after a newer insert and rejection of out-of-scope cursors.

- 900a112: contract tests 2/2, both typechecks and builds, and production CDP passed. Browser searched stored message history and opened the matching conversation. API assertions covered literal matching, query limits and project isolation.

- 1d898af: plan tests 2/2 and root typecheck passed. Architecture agent checked 37 local links and four Mermaid blocks (render unverified). Inventory agent checked 50 ordered rows and 69 existing referenced paths.

- 01e9a9c: root 161/161, web 27/27, both typechecks/builds, focused plan/API 5/5 and production CDP passed. Browser saved a plan revision on a restored blocked task. Older schema fixtures were corrected to remove the new table before simulating a downgrade.

- Schema 19 plan-step slice (uncommitted at verification): root 168/168, web 27/27, focused claim/API 7/7 and harness 10/10; both typechecks and production builds passed. Production direct-CDP smoke exited 0, saved a plan, and exercised desktop/mobile and restart flows. Root and web production audits found no known vulnerabilities. The browser smoke did not exercise a live planned model run; harness tests use a test adapter. Model-reported step completion is not independent acceptance.

- Plan evidence and replan slice (uncommitted at verification): root 173/173, web 27/27, focused harness/plan 20/20; both typechecks/builds and production audits passed. Production direct-CDP `--live-inference` exited 0 after a rebuild, using real local Ollama on a planned task; the persisted step became model-reported complete and the task reached verifying. A pre-rebuild smoke failed because compiled backend code was stale; rebuild and rerun resolved it. Tests cover source-hash changes before step advancement, immutable replan revisions, dependency-closed explicit reuse, and unresolved effect review. Generic step acceptance is still model reported.

- Schema 20 lease and acceptance slice (uncommitted at verification): root 180/180, web 27/27; focused harness 14/14 including a 10-second live inference cancellation after lease loss. Root and web typechecks/builds, production audits and production CDP without inference passed. Production CDP with real local Ollama passed a two-step arithmetic plan, persisted ordered start/finish events and left the task verifying. Earlier research-heavy live fixtures timed out or returned prose without a tool call; the bounded harness now offers one completion-tool reminder before blocking. MCP/skill `tool-succeeded` acceptance checks verify invocation only, not result truth.

## 2026-12-05 provider, budget, knowledge-contract and production UI verification

| Check | Result | Evidence |
| --- | --- | --- |
| `pnpm test` | Passed, 194/194 | Complete root backend/native integration suite; zero failures or skips. |
| `pnpm --dir web test` | Passed, 27/27 | Complete web API, rendering, TanStack and primitive suite. |
| `pnpm typecheck` and `pnpm --dir web typecheck` | Passed | Strict TypeScript checks for both packages. |
| `pnpm build` and `pnpm --dir web build` | Passed | Native workspace addon, root TypeScript output and optimized Vite production bundles. |
| Focused harness/provider/plan/knowledge-contract tests | Passed, 58/58 | Per-step budget expiry/cancellation/rearm, one retry and route failover, payload/deadline bounds, live stream cancellation, budget equality on reuse and authenticated knowledge OpenAPI responses. |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed | Smoke script syntax and whitespace checks. |
| `node scripts/probe-local.mjs` | Passed | Actual `ollama-custom` qwen2.5:1.5b completion returned the requested marker in 284 ms. |
| Actual qwen2.5:1.5b/qwen2.5:3b tool and SSE probes | Passed for targeted prompts | Both models returned one valid `task_recordCompletion` call (598 ms and 13,977 ms respectively); qwen2.5:1.5b SSE contained the expected marker. These are capability probes, not quality or reliability benchmarks. A prior less-specific tool prompt returned no function call. |
| `node web/scripts/smoke-cdp.mjs --production --live-inference` | Passed on diagnostic rerun | Direct Chrome CDP used the built Node service. It saved model/tool/time budgets through accessible controls and verified the exact authenticated API response; actual local two-step task finished in dependency order and remained `verifying`; memory, plugin consent/settings, document parse/source references, knowledge workflows, recovery, conversation pagination/search, desktop/mobile layouts and zero console errors also passed. Screenshots include `production-plan-budget-cdp.png`, desktop/mobile, live inference, parser and plugin-scope captures. |
| First production live-CDP attempt | Timed out at 120 seconds | The task stayed queued/running beyond the test gate; the smoke now emits sanitized task state, readiness and event types on failure. The diagnostic rerun passed. Root cause was not established; keep live task timing open. |

FreeLLMAPI actual adapter inference last passed in the 2026-12-04 credential-safe probe recorded in INFRASTRUCTURE.md. OmniRoute catalog authentication passed there, but actual completion returned HTTP 429 and is not counted as verified inference.

## 2026-12-05 recovery and structured-output verification

| Check | Result | Evidence |
|---|---:|---|
| `pnpm test` | Passed, 208/208 | Includes structured-output schema dialect, malformed and multi-choice rejection, provider-attempt budget exhaustion across retries/routes, fallback within remaining budget, per-step reset, and budget-key-order replan reuse. |
| `pnpm --dir web test` | Passed, 27/27 | Web API, safe Markdown, plugin scope, query behavior and primitives. |
| Root/web typecheck and production builds | Passed | `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, `pnpm --dir web build`. |
| Root/web production dependency audits | Passed | `pnpm audit --prod`; `pnpm --dir web audit --prod`; no known vulnerabilities. |
| `node scripts/probe-structured-output.mjs` | Passed | Actual authenticated Hono -> ModelRegistry -> loopback Ollama JSON Schema completion returned schema-conforming content under local-only routing. |
| Credential-safe gateway probe | FreeLLMAPI passed; OmniRoute failed | Provider discovery was available for both; actual FreeLLMAPI inference returned the marker. OmniRoute inference timed out at the bounded 30-second request deadline and is not counted as verified. The probe now returns failure unless both gateways pass. No key values or response bodies were printed. |
| `node web/scripts/smoke-cdp.mjs --production --live-inference` | Passed on final run | Direct Chrome CDP verified persisted plan budgets, rendered contrast 9.31:1, a live two-step Ollama plan, chat/memory, plugin consent/settings, document parser, project knowledge, recovery, history pagination and desktop/mobile layouts. One intermediate live task failed transiently before the final full run passed. |
| `node --check` smoke scripts; `git diff --check`; staged diff check | Passed | Syntax and whitespace validation; only Windows line-ending normalization notices. |

### 2026-12-05 checkpoint rerun

| Check | Result | Evidence |
|---|---|---|
| `pnpm test` | Passed, 208/208 | No failures, cancellations, skips or todos. Includes provider-attempt budget and strict structured-output regression tests. |
| `pnpm --dir web test` | Passed, 27/27 | No failures, cancellations, skips or todos. |
| Root/web typechecks and production builds | Passed | `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, `pnpm --dir web build`. |
| Root/web production dependency audits | Passed | Both `pnpm audit --prod` commands reported no known vulnerabilities. |
| Local structured output and production CDP | Passed | Authenticated Hono-to-Ollama JSON Schema inference and final production direct-CDP live-inference smoke passed. See the detailed live run above; OmniRoute remains unavailable for verified completion. |

### 2026-12-05 conversation branch vertical slice

| Check | Result | Evidence |
|---|---|---|
| Focused branch storage/API tests | Passed, 11/11 foundation tests | Independent copied rows, ordered content/timestamps, project isolation, idempotency namespace, no duplicated events/memory capture, transaction rollback and authenticated history readback. |
| Full root suite | Passed, 211/211 | Includes the three new branch regressions; no failures, cancellations or skips. |
| Web typecheck/tests and root/web builds | Passed | Web suite 27/27; production bundles built successfully. |
| Production direct-CDP branch smoke | Passed | Authenticated fixture message seeded without extra inference; Branch action created a copy, visible notice matched, inherited message rendered. Full live-inference smoke passed. |

### 2026-12-05 edit and regenerate vertical slice

| Check | Result | Evidence |
|---|---|---|
| Focused conversation storage/API tests | Passed, foundation suite 14/14 | Edited-prefix branch, immutable source, idempotent replay, conflicting-key rejection, invalid/foreign/assistant target rejection, one edited-turn memory job, and injected transaction rollback. OpenAPI contract covers the authenticated route. |
| Full root and web suites | Passed, 214/214 and 28/28 | No failures, cancellations or skips. |
| Root/web typechecks and production builds | Passed | Both TypeScript checks and `pnpm build` / `pnpm --dir web build` passed. |
| Focused edit CDP with live inference | Passed | Real local model returned `READY` for the edited prompt and excluded the old marker; regenerated child title has one `· edit` suffix. UI round-trip, keyboard activation, mobile bounds and parent preservation passed. |
| Full production direct-CDP smoke | Passed on final rerun | Includes edit/regenerate, live two-step Ollama task, chat/memory, plugins, documents, knowledge, history/recovery and desktop/mobile layouts. An intermediate run failed at a planned-task completion assertion; the final rerun passed. |

These are implementation and integration checks, not model-quality, comprehensive accessibility, performance, release or cross-provider availability benchmarks.

### 2026-12-05 conversation lifecycle and rich code controls

| Check | Result | Evidence |
|---|---|---|
| `pnpm test` | Passed, 217/217 | Includes schema 20→21 archive migration preservation/restart, archive filtering/search, rename contract boundaries, archived-write guards, and existing task/provider/workspace regressions. No failures or skips. |
| `pnpm --dir web test` | Passed, 32/32 | Includes conversation lifecycle API calls, safe Markdown, stable code block IDs, code-copy controls, long-code expansion state and clipboard denial handling. |
| Root/web typechecks and production builds | Passed | `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, and `pnpm --dir web build`. |
| Root/web production dependency audits | Passed | `pnpm audit --prod` and `pnpm --dir web audit --prod` reported no known vulnerabilities. |
| Production CDP lifecycle flow | Passed as a feature-specific flow | Keyboard rename/archive/restore, accessible names/status/focus, paused in-flight writes, duplicate rename suppression, active/archive search and list behavior, archived read-only controls, parent-child preservation, empty archived-view send guard, and renamed-title reload persistence. |
| `node web/scripts/smoke-cdp.mjs --production --markdown-only` | Passed | Direct Chrome CDP verified keyboard Copy code, actual `navigator.clipboard.readText()` contents (native Windows CRLF line endings), and long-block `aria-expanded`/`aria-controls` behavior. No mocked clipboard. |
| Full `node web/scripts/smoke-cdp.mjs --production` | Passed on final rerun | The full no-live run passed lifecycle, Markdown clipboard/expansion, restart recovery, older-history pagination (50 then 51 unique messages), task plans, plugins, documents, knowledge, and desktop/mobile layouts. Two earlier retries failed at generic task-card and pagination waits; the recovered-effect selector now scopes to the interrupted fixture task ID and includes failure diagnostics. |
| Full `node web/scripts/smoke-cdp.mjs --production --live-inference` | Failed; not counted as passed | A run stopped at the existing edit/regenerate assertion because no regenerated assistant answer was observed. Treat this as an unresolved live-inference/browser-smoke reliability issue, not verified model behavior. |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed | The current production smoke script parses and changed files have no whitespace errors; Git emitted only Windows line-ending normalization notices. |

These results verify only the implemented conversation lifecycle and bounded Markdown controls. Requirement 067 remains partial; requirement 068 remains partial; full production smoke, comprehensive accessibility and release acceptance remain open.

## 2026-12-05 schema 22 conversation lifecycle and privacy verification

| Check | Result | Evidence |
|---|---:|---|
| `pnpm test` | Passed, 223/223 | No failures, cancellations, skips or todos. Includes schema 21→22 migration, temporary expiry and isolation, task guard, saved-memory exclusion, source-memory cleanup, branch-copy preservation, scoped/idempotent purge, archived-state preservation through Trash restore and existing regressions. |
| `pnpm --dir web test` | Passed, 33/33 | Lifecycle routes and views, safe Markdown, stable code IDs, clipboard denial, long-block expansion and UI primitives. |
| `pnpm typecheck`; `pnpm --dir web typecheck` | Passed | Strict root and web TypeScript checks. |
| `pnpm build`; `pnpm --dir web build` | Passed | Native workspace addon, root TypeScript output and optimized Vite production bundles. |
| `pnpm audit --prod`; `pnpm --dir web audit --prod` | Passed | No known production dependency vulnerabilities. |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed | Smoke syntax and whitespace checks; Git reports only Windows line-ending normalization notices. |
| `node web/scripts/smoke-cdp.mjs --production` | Passed | Direct Chrome CDP verified all four views, temporary expiry boundary, temporary-task guard, Trash/restore, confirmed permanent purge and branch-copy disclosure; also Markdown clipboard/expansion, recovery, history, task plans, plugins, documents, knowledge and desktop/mobile layouts. No live inference was requested. |

Earlier direct-CDP attempts exposed stale selectors and confirmation focus timing; the smoke now waits for the focus effect and the final full production run passed. A separate full `--live-inference` run previously failed to observe an edit/regenerate answer; this no-live pass does not resolve that issue. OmniRoute actual inference remains unverified because its latest bounded completion timed out (a prior result was HTTP 429). These checks do not satisfy the remaining requirements in Phase 15 or the product release contract.

## 2026-12-05 progressive sanitized Markdown streaming

| Check | Result | Evidence |
|---|---:|---|
| `pnpm --dir web test` | Passed, 37/37 | Tests safe growing Markdown prefixes, stable heading IDs, raw HTML and URL filtering, incomplete code fences, clipboard controls, frame coalescing/final flush/cancel, and external-store subscriptions. |
| `pnpm --dir web typecheck` | Passed | Strict web TypeScript check. |
| `pnpm --dir web build` | Passed | Optimized Vite bundle; Markdown remains lazy-loaded. |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed | CDP syntax and whitespace checks; Git only reports Windows line-ending normalization notices. |
| `node web/scripts/smoke-cdp.mjs --production --streaming-markdown-only` | Passed with a test-only stream adapter | Direct Chrome CDP verified the heading appeared before later formatting deltas, emphasis and list content grew during the response, unsafe HTML/URLs stayed inert, the dynamic body was not a live region, the request stayed bound to the local fixture model and project/conversation, and the final assistant response persisted. This is not production inference evidence. |
| `node web/scripts/smoke-cdp.mjs --production` | Passed | Full no-live production UI regression: lifecycle, temporary expiry, Trash/restore/purge, Markdown clipboard/expansion, restart recovery, task plans, plugins, document parser, knowledge, history pagination and desktop/mobile layouts. The restart smoke now selects the history row before asserting details. |

No dependencies or backend source changed in this work unit; root tests remain at the previously verified 223/223. A separate full live-inference edit/regenerate run still has not observed the expected answer and remains unresolved. The deterministic SSE adapter is only an application-interface test and is not counted as real inference.

## 2026-12-05 lazy Shiki rendering and final browser recovery regression

| Check | Result | Evidence |
|---|---:|---|
| `pnpm --dir web test` | Passed, 40/40 | Supported-language allowlist, size/line bounds, pre-cancel behavior, real Shiki JavaScript tokenization, safe React text rendering, WCAG AA filtering, clipboard fidelity, and existing Markdown/streaming regressions. |
| `pnpm --dir web typecheck` | Passed | Strict web TypeScript check. |
| `pnpm --dir web build` | Passed | Vite build generated only the chosen 26 language grammar chunks and lazy Shiki core/theme/engine chunks. One optional C++ grammar chunk is 796.96 KB uncompressed (55.59 KB gzip) and triggers the default Vite size warning; it remains lazy and does not load for other languages. |
| `pnpm --dir web audit --prod` | Passed | No known production dependency vulnerabilities. |
| `node web/scripts/smoke-cdp.mjs --production --streaming-markdown-only` | Passed with an explicitly test-only SSE adapter | Direct Chrome CDP checked saved JavaScript token spans/colors, prose fence fallback, clipboard source text, long-block controls, plain-text partial stream and highlighting after persistence. It verifies UI/parser integration only, not provider inference. |
| `node web/scripts/smoke-cdp.mjs --production` | Passed | Final full no-live direct-CDP regression checked four conversation views and expiry/Trash lifecycle, saved Shiki blocks, clipboard and expansion, interrupted terminal/task recovery, task plan budgets, plugin consent/settings, local document parsing, project knowledge, 50/51 history pagination and desktop/mobile layouts. The TaskEffects disclosure is controlled and stays open through its data load. |
| `git diff --check`; `node --check web/scripts/smoke-cdp.mjs` | Passed | No whitespace errors; smoke script parsed and ran through both focused and full production suites. |

Root implementation was not changed, so its latest verified result remains **223/223**. The separate live edit/regenerate failure and OmniRoute inference timeout remain unresolved; neither is changed by this UI work. The test SSE adapter is not production-inference evidence.

## 2026-12-10 hash-bound project source preview

| Check | Result | Evidence |
|---|---|---|
| `pnpm test` | Passed, 225/225 | Full backend/native suite, including FTS-aligned source context windows, project-scoped handles, version mismatch, invalid offsets, removed/stale sources and non-disclosure. |
| `pnpm --dir web test` | Passed, 41/41 | Includes source-opening API contract/auth/signal coverage and all existing UI, Markdown, stream, query and accessibility primitive tests. |
| `pnpm typecheck`; `pnpm --dir web typecheck` | Passed | Strict root and web TypeScript checks. |
| `pnpm build`; `pnpm --dir web build` | Passed | Native workspace addon and root TypeScript build; optimized web production bundle. The Vite C++ grammar chunk size warning remains documented in the Shiki section above. |
| `pnpm --dir web audit --prod` | Passed | No known production dependency vulnerabilities. |
| `git diff --check` | Passed | No whitespace errors; Git emitted Windows line-ending normalization notices only. |
| `node web/scripts/smoke-cdp.mjs --production` | Passed on final rerun | Direct Chrome CDP covered keyboard knowledge indexing/search, hash-bound source preview open/close and focus return, stale/deleted source withholding, history pagination (50 then 51 unique messages), existing lifecycle/recovery/plugin/parser/task flows and desktop/mobile layouts. No live inference was requested. |

An independent review found that JavaScript substring scoring could select an earlier line where the query appeared only inside a longer word, and could disagree with FTS diacritic folding. The search now derives match lines from FTS5-highlighted tokens, with regression tests for `art` versus `cartography` and `cafe` versus `café`. The first complete CDP rerun also exposed focus assertions that ran before the button became visible or the requestAnimationFrame focus restoration completed. The smoke waits for enabled controls and restored focus; the final complete run passed.

The source preview verifies source navigation from project knowledge. It is not assistant-message citation metadata, does not resolve the failed live edit/regenerate assertion, and does not count as proof of Ollama, FreeLLMAPI or OmniRoute behavior. Requirement 067/068 and the product release contract remain partial.

## 2026-12-10 assistant-message citations

| Check | Result | Evidence |
|---|---:|---|
| `pnpm test` | Passed, **234/234** | Full root suite, including schema 22→23 migration, citation storage/branch copying, receipt-scoped persistence, knowledge source revalidation and existing regressions. No failures, cancellations or skips. |
| `pnpm --dir web test` | Passed, **44/44** | Citation reference validation, SSE citation envelopes, receipt-only create-message request and existing UI/API/rendering regressions. |
| `pnpm typecheck`; `pnpm --dir web typecheck` | Passed | Strict root and web TypeScript checks. |
| `pnpm build`; `pnpm --dir web build` | Passed | Native workspace addon, root TypeScript output and optimized web production bundle. Vite still warns that the lazy C++ grammar chunk is 796.96 KB uncompressed (55.59 KB gzip). |
| `pnpm audit --prod`; `pnpm --dir web audit --prod` | Passed | Both production dependency audits report no known vulnerabilities. |
| `pnpm exec tsx --test test/chat-citations.test.ts` | Passed, **5/5** | Unknown/forged marker stripping, split token boundaries, UTF-8/CRLF and missing-DONE SSE, cancellation, persistent-only retrieval, receipt binding, raw-client citation rejection, temporary chat exclusion and message persistence. |
| `pnpm exec tsx --test test/task-contracts.test.ts test/task-contracts-knowledge.test.ts` | Passed, **3/3** | Conversation and knowledge API contract regressions pass. |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed | CDP script syntax and whitespace validation. Git reports Windows line-ending normalization notices only. |
| `node web/scripts/smoke-cdp.mjs --production --citation-only` | Passed | Direct Chrome CDP against the rebuilt production app verified indexing/search, real ECHA chat and message routes, server-issued receipt persistence, reload, accessible citation navigation, mobile Activity switching, focus restoration and stale-source withholding. The isolated provider is deterministic test infrastructure; this is not live provider inference evidence. |

The combined full production CDP smoke was not rerun after this slice. Its previous attempt stalled during the unrelated Trash-restore fixture; the new bounded citation-only flow avoids that fixture and passed. Root and web tests/builds do not prove the remaining product gates, hardware UIA, voice, provider benchmarks, desktop packaging or release acceptance.

## 2026-12-10 current-tree verification rerun

| Check | Result | Evidence |
|---|---:|---|
| `pnpm test` | Passed, 235/235 | Full current root suite, including citation parsing, storage, branch copying, receipt/idempotency and regressions. |
| `pnpm --dir web test` | Passed, 44/44 | Current web API, citation, Markdown, interaction and TanStack Query tests. |
| `pnpm exec tsx --test test/chat-citations.test.ts` | Passed, 6/6 | Includes regression proving provider EOF without `[DONE]` emits no completion event or citation receipt. |
| Root and web typechecks | Passed | `pnpm run typecheck`; `pnpm --dir web run typecheck`. |
| Root and web builds | Passed | `pnpm build`; `pnpm --dir web build`. Vite warns about the lazy C++ grammar chunk (796.96 KB uncompressed, 55.59 KB gzip). |
| Production dependency audits | Passed | `pnpm audit --prod`; `pnpm --dir web audit --prod`; no known vulnerabilities. |
| `node web/scripts/smoke-cdp.mjs --production --citation-only` | Passed with a deterministic test provider | Production UI/API/storage flow verifies project retrieval, one-time receipt persistence, accessible source preview, mobile navigation, focus restoration and stale-source withholding. This does not verify production model inference. |
| Provider probes | Passed for individual requests | Credential-safe results in `INFRASTRUCTURE.md`: actual ECHA inference passed on local Ollama, FreeLLMAPI and OmniRoute; Ollama streaming, strict JSON Schema and targeted tool-call generation also passed. Initial concurrent OmniRoute discovery transiently missed before retry. This is not a reliability or quality benchmark. |
| `git diff --check`; `node --check web/scripts/smoke-cdp.mjs` | Passed | No whitespace or syntax errors; Git emitted Windows line-ending notices. |

The general full production CDP suite remains unverified after the interrupted Trash restore fixture. Seven screenshots modified by that interrupted run remain excluded from citation evidence and are not accepted as verified screenshots.

## 2026-12-10 durable conversation attachments

| Check | Result | Evidence |
|---|---:|---|
| `pnpm test` | Passed, **244/244** | Full root suite including schema 23→24 migration, parser/body limits, scoped and idempotent upload, ordered message bindings, branch sharing, one-hour abandoned-upload expiry, reference-safe purge, file-backed restart, and server-only chat context. No failures, cancellations, skips or todos. |
| `pnpm --dir web test` | Passed, **48/48** | Upload bytes/limits/idempotency, message attachment IDs, history summaries, scoped GET/204 DELETE, and userMessageId in chat/stream, plus existing API, Markdown, TanStack and accessibility primitives. |
| Attachment-focused root tests | Passed, **9/9** | `pnpm exec tsx --test test/attachment-storage.test.ts test/attachments.test.ts`; includes restart persistence, untrusted server context, branch retention, purge and cross-scope denial. |
| Root and web typechecks | Passed | `pnpm typecheck`; `pnpm --dir web run typecheck`. |
| Root and web builds | Passed | `pnpm build`; `pnpm --dir web build`. Vite retains the existing lazy C++ grammar chunk warning: 796.96 KB uncompressed, 55.59 KB gzip. |
| Production dependency audits | Passed | `pnpm audit --prod`; `pnpm --dir web audit --prod`; no known vulnerabilities. |
| Script and whitespace checks | Passed | `node --check web/scripts/smoke-cdp.mjs`; `git diff --check`. Windows line-ending normalization notices only. |
| `node web/scripts/smoke-cdp.mjs --production --attachment-only` | Passed with deterministic local test provider | Direct Chrome CDP verified scoped file upload, saved user-message attachment ID, server-resolved parsed context, reload, accessible preview and focus restoration. This is UI/API/storage verification, not live model inference. |

The general smoke script does not implement `--help`. An exploratory `node web/scripts/smoke-cdp.mjs --help` invocation fell through to the default general smoke and failed at the paused-rename fixture. Do not count it as a general smoke pass; a clean full post-change run remains outstanding. Seven screenshot evidence files from interrupted general smokes remain outside the verified source commit.

The verified source checkpoint is `0c9ead1` (`feat: persist conversation attachments`), based on `8542706`. The integration remains partial under requirements 036 and 067: document libraries, research, editable artifacts, feedback, drag/drop, model/reasoning controls, conversation modes and broader accessibility acceptance remain. The seven modified screenshots are not part of this checkpoint.

## 2026-12-10 Responses provider and conversation feedback controls

| Check | Result | Evidence |
|---|---:|---|
| `pnpm test` | Passed, **260/260** | Full root suite after adding non-completed Responses regression coverage; includes provider routing, feedback persistence/lifecycle, migrations and native workspace integration. |
| `pnpm --dir web test` | Passed, **50/50** | Web API, feedback, reasoning metadata, attachment, Markdown, accessibility primitive and TanStack Query tests. |
| `pnpm exec tsx --test test/openai-responses.test.ts` | Passed, **13/13** | Responses text, stream, JSON Schema, function call and history mapping; retry budget, pre-token fallback, no replay after visible output, local-only exclusion, strict capability allowlist, reasoning metadata, and rejection of incomplete/failed/non-terminal responses. |
| Root and web strict typechecks | Passed | `pnpm typecheck`; `pnpm --dir web typecheck`. |
| Root and web production builds | Passed | `pnpm build`; `pnpm --dir web build`. Vite reports the existing lazy C++ grammar chunk at 796.96 KB uncompressed (55.59 KB gzip). |
| Production dependency audits | Passed | `pnpm audit --prod`; `pnpm --dir web audit --prod`; no known vulnerabilities. |
| Production direct CDP feedback flow | Passed | Persisted assistant vote, change, clear, reload, `aria-pressed` state and keyboard activation. No model inference was involved. |
| Production direct CDP model/reasoning flows | Passed | Verified explicit advertised reasoning options, automatic-only fallback, keyboard selection, exact forwarding to the local deterministic adapter, and no selectable model when explicit chat capabilities are empty. These flows verify UI/API behavior, not live inference. |
| `git diff --check`; `node --check web/scripts/smoke-cdp.mjs` | Passed | No whitespace errors or script syntax issues; Git reports only Windows LF/CRLF normalization notices. |
| Live OpenAI inference | **Not verified** | `ECHA_OPENAI_API_KEY` is not configured in the current process. Deterministic fetch adapters are not production inference. No credential value was read or logged. |

The full general production CDP smoke and live edit/regenerate flow remain unresolved separately. Seven interrupted-smoke screenshot modifications remain excluded from the verified source checkpoint.

## 2026-12-10 accessible attachment drag-and-drop

| Check | Result | Evidence |
|---|---:|---|
| `pnpm --dir web test` | Passed, **50/50** | Web API, feedback, reasoning metadata, attachment, Markdown, accessibility primitive and query tests. |
| `pnpm --dir web typecheck` | Passed | Strict TypeScript project build with `--noEmit`. |
| `pnpm --dir web build` | Passed | Optimized production assets; known lazy C++ grammar chunk warning is 796.96 KB uncompressed (55.59 KB gzip). |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed | Direct-CDP smoke syntax and whitespace validation. |
| `node web/scripts/smoke-cdp.mjs --production --attachment-drop-only` | Passed with deterministic local adapter | Verified accessible drop affordance, file-type and byte-size rejection, ten-file limit, persistent scoped upload, server-resolved attachment context, and archived read-only drop denial. This is application/UI/API verification, not provider inference. |

The file picker remains available for keyboard and assistive technology use. The full general smoke, live OpenAI inference, live edit/regenerate and full DELIVERABLE acceptance gates remain open.

## 2026-12-10 conversation modes and task cancellation

| Check | Result | Evidence |
|---|---:|---|
| `pnpm test` | Passed, **272/272** | Full root suite, including schema 25→26 migration, scoped mode storage, exact Engineering task leases, 10,000-character objective boundary, Research structured citations and fail-closed behavior when indexed evidence is unavailable. |
| `pnpm --dir web test` | Passed, **51/51** | Web API scoping, AbortSignal forwarding for task creation/run, feedback, citations, Markdown security, TanStack cancellation and UI primitives. |
| Root and web strict typechecks | Passed | `pnpm typecheck`; `pnpm --dir web typecheck`. |
| Root and web production builds | Passed | `pnpm build`; `pnpm --dir web build`. Vite reports the existing lazy C++ grammar chunk at 796.96 KB uncompressed (55.59 KB gzip). |
| Smoke syntax and whitespace | Passed | `node --check web/scripts/smoke-cdp.mjs`; `git diff --check`. |
| `node web/scripts/smoke-cdp.mjs --production --conversation-modes-only` | Passed with deterministic local adapter | Direct CDP verified persisted Research/Engineering selection, indexed-source citation preview, exact linked task execution, Engineering edit-branch task routing, cancellation during inference and while task creation was delayed, no leftover queued task, reload and mobile composer visibility. The runner closed its test server cleanly. This verifies application/API behavior, not production inference. |
| Live provider inference and complete release gates | **Not verified** | No OpenAI key is configured. The mode smoke used a deterministic adapter. Computer, Personal Agent, full general smoke, assistive-technology acceptance and the remaining DELIVERABLE requirements remain open. |

Verified source checkpoint: `2e3f1ec` (`feat: add persistent conversation modes`), based on `c7bb8c4`. Seven interrupted-smoke screenshot changes remain outside the checkpoint.

## 2026-12-10 accessible saved-response math

| Check | Result | Evidence |
|---|---:|---|
| `pnpm --dir web test` | Passed, **54/54** | Includes inline/display MathML, literal streaming math, safe malformed math, and rejected `\\href`, `\\includegraphics`, `\\htmlClass` and raw HTML. |
| `pnpm --dir web typecheck` | Passed | Strict TypeScript project build with `--noEmit`. |
| `pnpm --dir web build` | Passed | KaTeX CSS and fonts are emitted into production assets. Existing warning remains for the lazy C++ grammar chunk at 796.96 KB uncompressed (55.59 KB gzip); the Markdown chunk is lazy loaded. |
| `pnpm --dir web audit --prod` | Passed | No known production dependency vulnerabilities; the web workspace pins KaTeX 0.19.1 for both math plugins and the direct stylesheet import. |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed | CDP script parses and both staged/source changes have no whitespace errors. |
| `node web/scripts/smoke-cdp.mjs --production --markdown-only` | Passed, **exit 0** | Real Chrome CDP against the production app verified MathML after message save/reload, keyboard focus, accessible equation grouping, horizontal scroll, hidden visual duplicate, and rejection of untrusted links/images/classes. The fixture uses no model inference. |
| Root test suite | Not rerun for this web-only change | Last verified result is 272/272 at `2e3f1ec`; do not treat this as a new root-suite run. |

Requirement 068 remains partial. Images/audio, charts/Mermaid, interactive outputs, virtualized history and broad assistive-technology acceptance remain open. Verified source checkpoint: `df188ad` (`feat: render accessible math in saved replies`), based on `2e3f1ec`. Seven modified screenshot files remain outside this checkpoint.

## 2026-12-10 Codex App Server initialize-only probe and complete local production smoke

- Focused protocol/API tests passed, 6/6: filtered environment, authenticated status route, successful initialize-only handshake, pre-cancel, missing executable, malformed response, timeout, and in-flight cancellation/termination.
- Root suite: passed 278/278, zero failures.
- Web suite: passed 55/55, zero failures.
- Root typecheck, web typecheck, root production build, and web production build passed. Web production dependency audit reported no known vulnerabilities.
- Actual installed CLI probe returned available=true, transport=stdio, inferenceStarted=false. This confirms local protocol readiness only; it did not authenticate a model request or start inference.
- node web/scripts/smoke-cdp.mjs --production passed against the built app and backend. It verified the authenticated Codex connection control, unchanged conversation state, saved math accessibility and hostile math markup rejection, plus the existing lifecycle, task recovery, plugin consent, document parsing, knowledge, history, and desktop/mobile flows. No model inference was used. The smoke updated seven screenshot files; they remain unstaged and uncommitted.
- The web build continues to report the lazy C++ grammar chunk warning at 796.96 KB uncompressed and 55.59 KB gzip.
- Initial ad hoc probe invocation using top-level await in tsx CJS mode failed to compile; the corrected invocation passed. This was a command syntax issue, not an application test failure.
- Verified source checkpoint: 3414757. REQ-052 remains partial because full Codex task execution, streaming events, approval mapping, and durable recovery are still outstanding.

## 2026-12-10 Codex App Server transport hardening

- Focused transport suite `pnpm exec tsx --test test/codex-app-server-client.test.ts`: **5/5 passed**. Coverage includes generated v2 command approval shapes (`command`, `writeStdin`, nullable fields), one-shot/immutable approvals, rejection of session-wide grants, duplicate server request IDs, malformed input, listener failure containment, timeouts, cancellation, local-only rejection, and bounded stdin buffering.
- Full root suite `pnpm test`: **283/283 passed**, zero failures.
- Full web suite `pnpm --dir web test`: **55/55 passed**, zero failures.
- Root `pnpm run typecheck`, web `pnpm --dir web run typecheck`, root `pnpm run build`, and web `pnpm --dir web run build` passed. The web build retains the existing lazy C++ grammar chunk warning (796.96 KB uncompressed, 55.59 KB gzip).
- Actual installed CLI handshake using the reusable client passed with `privacy=cloud-assisted` and a captured project workspace identity. It initialized over stdio and closed without creating a thread/turn or sending task content; no model inference or account access was attempted.
- `git diff --check` passed. Verified source checkpoint: `874fb00` (`fix: harden Codex App Server transport`). The seven unrelated production-smoke screenshot modifications remain uncommitted.
- This milestone is transport evidence only. Codex task execution, durable run/event mapping, live approval behavior, exact-turn cancellation/recovery, and independent ECHA verification remain unimplemented. The actual CLI handshake does not prove a working Codex account or model inference.

## 2026-12-10 Codex Engineering snapshot and task integration (focused verification)

- `pnpm run typecheck`: passed after adding the bounded snapshot, hash checks, patch-target hardening and startup stale-snapshot cleanup.
- `pnpm exec tsx --test test/codex-workspace-snapshot.test.ts test/codex-engine-integration.test.ts`: **6/6 passed**. Coverage confirms safe text copying and SHA-256 manifest, private/ignored/secret-like/binary/oversized/linked file omission, normal cleanup, stale cleanup for an expired snapshot whose owner is gone, explicit-approval patch handoff, rejection of a secret path absent from the snapshot, and rejection when an original file changes after snapshot creation.
- Earlier focused worker/transport run: `pnpm exec tsx --test test/codex-task-worker.test.ts test/codex-engine-integration.test.ts`: **11/11 passed**, including policy payload, approval denial, cancellation, timeout/unknown outcome, and ECHA verification handoff. These use a fake transport and are not real Codex inference.
- The worker sends a Codex `readOnly` policy with explicit `restricted` readable roots and network disabled. The production profile factory remains disabled until the installed Windows sandbox proves both allowed-root access and denial outside the snapshot. The restricted-root boundary probe and profile integration are still being reviewed.
- No Codex account authorization, real thread/turn, model inference, live provider latency, or production Codex task was tested. Full root/web suites, builds and CDP rerun are pending for this worktree.
- Working tree remains uncommitted. Seven previous production-smoke screenshot changes remain excluded from staging.

## 2026-12-10 Codex profile security gate and full application verification

- `pnpm exec tsx --test test/codex-profile.test.ts test/codex-workspace-snapshot.test.ts test/codex-task-worker.test.ts test/codex-engine-integration.test.ts test/codex-engine-api.test.ts test/codex-run-storage.test.ts`: **38/38 passed**. This includes exact `EACCES`/`EPERM` boundary-denial checks, rejection of ambiguous failures, profile tamper/input checks, isolated environment, repeated per-client boundary verification, snapshot cleanup, task proposal/apply/verify handoff, and cancellation/unknown-turn behavior. Fake-transport tests do not establish production inference.
- `pnpm test`: **321/321 passed**, zero failures. This full root suite also built the native workspace filesystem addon.
- `pnpm --dir web test`: initially **59/60** because one assertion expected old disclosure wording; updated the assertion to check the current bounded-snapshot disclosure, then reran **60/60 passed**.
- `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, and `pnpm --dir web build` passed. The web production build retains the existing large lazy C++ grammar chunk warning.
- Actual installed App Server, no inference: `pnpm exec tsx -e "import('./src/codex-profile.ts').then(async m => console.log(JSON.stringify(await m.probeCodexRestrictedReadBoundary())))"` returned `{"verified":false,"reason":"WINDOWS_SANDBOX_NOT_CONFIGURED"}`. It stopped at `windowsSandbox/readiness`; it did not execute `command/exec`, read account metadata/credentials, create a thread, start a turn, or run inference. Production Codex stays unavailable.
- `node web/scripts/smoke-cdp.mjs --production --codex-engine-only` passed against the built application, verifying the authenticated false status, accessible explanation, native default, local-only denial and no inference/task request.
- `node web/scripts/smoke-cdp.mjs --production` passed against the built application. It verified conversation lifecycles, accessible math and code controls, local Codex probe UI, restart recovery without command replay, plans, plugin grants/settings, document parser, knowledge/source preview, history pagination, and desktop/mobile layouts. No production model inference was part of this smoke.
- The initial web assertion failure is fixed. No live Codex inference, account authorization, successful native Windows sandbox denial/read-boundary, live OpenAI Responses inference, or full live-inference edit/regenerate behavior is verified.

## 2026-12-10 Codex tool-event evidence guard (security review follow-up)

- The final security review found that the turn prompt alone could not prove commands had not run, and the old evidence string incorrectly claimed no tests ran. The public App Server stream exposes `item/started`, `item/completed`, and action-specific item notifications; ECHA now rejects command, file-change, MCP, browser, unknown action items, and non-empty turn diffs, interrupting an active turn. `turn/completed.items` is checked again before accepting structured output. No tool-disable field is documented on `turn/start`.
- The worker now accepts documented non-action reasoning text deltas. Codex output is never treated as test or verification evidence; completion evidence says so explicitly and asks ECHA to perform its own verification.
- `pnpm exec tsx --test test/codex-task-worker.test.ts test/codex-engine-integration.test.ts`: **15/15 passed**, covering allowed reasoning events, command item start/completion/delta rejection, file-change delta rejection, non-empty diff rejection, approval decline, exact turn interruption, and the evidence handoff.
- `pnpm test`: **323/323 passed**, zero failures. `pnpm run typecheck` and `pnpm build` passed.
- `node web/scripts/smoke-cdp.mjs --production --codex-engine-only` passed after the backend rebuild. The authenticated UI keeps Codex unavailable and makes no task or inference request.
- The full web suite/build/typecheck and full production direct-CDP flow passed earlier in this work unit before this backend-only correction: web **60/60**, web typecheck/build passed, and complete production smoke passed. Live model inference, account access and Windows sandbox enforcement remain unverified.

## 2026-12-10 Codex action-event verification update

The P2 evidence-integrity correction is committed at `5d6f00f`. Focused worker/integration tests pass 15/15 and the root suite passes 323/323; root typecheck/build and targeted Codex direct-CDP pass. Web 60/60, web typecheck/build and the full production direct-CDP pass earlier in the same work unit. The UIA Phase 9 slice has not started. Seven existing screenshot changes were intentionally excluded from commits.

## 2026-12-10 Windows UI Automation read-only vertical slice

- `cargo fmt --check --manifest-path native/windows-uia/Cargo.toml`, `cargo test --locked --manifest-path native/windows-uia/Cargo.toml` and `cargo build --locked --release --manifest-path native/windows-uia/Cargo.toml` passed. The Windows test run includes one protocol test; the non-Windows-only unsupported-host test is correctly excluded on Windows. Each one-shot worker sets a 128 MiB process-memory limit in a Windows job before UIA calls; live Notepad inspection succeeded with the limit enabled. Memory-exhaustion behavior itself was not force-tested.
- `pnpm exec tsx --test test/windows-uia.test.ts`: **4/4 passed**, covering project-scoped opaque targets, expiry, process identity suppression, malformed/cross-process responses, cancellation and authenticated routes. These deterministic tests are not live Windows evidence.
- `pnpm test`: **327/327 passed**. `pnpm --dir web test`: **60/60 passed**. `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, `pnpm --dir web build` and `node --check web/scripts/smoke-cdp.mjs` passed. The web bundle still emits its existing large C++ grammar chunk warning.
- Direct live Windows worker check after the memory-limit change: enumerated **19** visible windows, selected the test Notepad window without printing its title or native identity, and inspected a tree with **52** nodes. This verified real sidecar/UIA calls on Windows, but did not enter text or save a file.
- `node web/scripts/smoke-cdp.mjs --production --windows-uia-only` passed against the rebuilt production app after the memory-limit change. It checked authenticated API status, the accessible inspector action, window enumeration and inspection through the UI; the native tree rendered one control. No model was called. This smoke did not test Notepad in the integrated browser flow.
- Remaining Windows acceptance: Notepad enter/save/read-back workflow, Explorer and representative native dialogs, UIA action patterns, privileged-window denial matrix, live child-process cancellation, DPI/focus changes and visual capture. Requirements 043–047 remain partial/not started as shown in `TRACEABILITY.md`; this slice is not a completed computer-use feature.

## 2026-12-10 Windows UI Automation read-only checkpoint

- **Checkpoint:** `c68cd55` commits the verified Phase 9 read-only UIA slice and corresponding records; the seven modified production-smoke screenshots remain unstaged.
- **Windows native:** `cargo fmt --check --manifest-path native/windows-uia/Cargo.toml` passed; `cargo test --locked --manifest-path native/windows-uia/Cargo.toml` passed 1/1 on Windows; `cargo build --locked --release --manifest-path native/windows-uia/Cargo.toml` passed.
- **Application suites:** `pnpm exec tsx --test test/windows-uia.test.ts` passed 4/4; `pnpm test` passed 327/327; `pnpm --dir web test` passed 60/60; root/web typechecks and builds passed.
- **Live checks:** sidecar enumerated 19 visible windows and inspected a test Notepad tree with 52 controls; `node web/scripts/smoke-cdp.mjs --production --windows-uia-only` passed authenticated status, accessible window enumeration/selection, and live tree rendering through the production app. No model request, text entry, UIA action, or file save occurred.
- **Limitations:** These results verify read-only inspection, not REQ-044 full native workflows, REQ-046 visual interaction, or REQ-047 emergency stop. Add a typed approval-gated Notepad write/readback flow before claiming those gates.

## 2026-12-10 approval-gated Windows UIA actions and technology alignment

- `pnpm exec tsx --test test/windows-uia.test.ts`: **7/7 passed**, including exact typed action binding, project scope, one-use approval/replay, expiry, revocation, cancellation, uncertain dispatch handling, API authentication, target refresh invalidation, and omission of entered text from persistent audit events.
- `cargo fmt --check --manifest-path native/windows-uia/Cargo.toml`, `cargo test --locked --manifest-path native/windows-uia/Cargo.toml`, and `cargo build --locked --release --manifest-path native/windows-uia/Cargo.toml` passed; the Windows native suite contains **2/2** protocol tests. Direct launch without the private per-request named-pipe authentication channel returned `AUTH_CHANNEL_UNAVAILABLE`.
- `pnpm test`: **330/330 passed**. `pnpm --dir web test`: **60/60 passed**. `pnpm typecheck` and `pnpm --dir web typecheck` passed. `pnpm audit --prod` and `pnpm --dir web audit --prod` reported no known vulnerabilities. Root and web production builds passed; the web build retains the existing lazy C++ grammar chunk-size warning.
- Live Notepad acceptance was performed twice through `WindowsUiaService`: each action had a separate one-use approval; the Document text was set, File/Save menu items were invoked, and an independent PowerShell readback exactly matched the written bytes. No secret text was persisted in audit events.
- `node web/scripts/smoke-cdp.mjs --production --windows-uia-only` passed against the production app: authenticated readiness, live inspection of 46 controls, exact action review and server-confirmed revocation. This CDP smoke made no native action and no model request.
- **Technology evidence boundary:** OpenAI Responses/Codex App Server integrations are supported by deterministic tests and public protocol use; this work did not verify OpenAI live inference or a real Codex turn. The Agents SDK, OpenAI computer-use tool, Realtime voice and Dot API are not integrated. Dot's private stack is not public.
- **Open acceptance:** Explorer and representative native-dialog coverage, screenshot-based visual actions/coordinates, full privileged-target denial, live child-process stop/cancellation, emergency stop, DPI/focus changes, and REQ-046 remain incomplete. Do not mark REQ-043–047 complete.
- **Verified checkpoint:** commit `25c6a2c` contains this action slice and its traceability/evidence updates. Seven pre-existing modified screenshots were excluded from staging and remain unchanged by this commit.

## 2026-12-11 scoped specialist roles

- `pnpm exec tsx --test test/specialists.test.ts test/task-plan.test.ts test/harness.test.ts`: **40/40 passed**. Covers role policy, completion availability, unknown-tool rejection, valid/invalid plan roles, specialist-sensitive reuse, model-visible tool filtering, forged research-role patch rejection, and independent verification state.
- `pnpm test`: **337/337 passed**, exit 0.
- `pnpm --dir web test`: **60/60 passed**, exit 0.
- `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, and `pnpm --dir web build`: passed, exit 0. Vite reports the pre-existing lazy C++ grammar chunk warning (796.96 KB uncompressed, 55.59 KB gzip).
- `pnpm audit --prod` and `pnpm --dir web audit --prod`: no known vulnerabilities.
- `node web/scripts/smoke-cdp.mjs --production` with `ECHA_CDP_EVIDENCE_DIR=.data/specialist-cdp-evidence`: passed, exit 0. Direct CDP selected Research by keyboard in the real plan editor, verified accessible naming, saved the plan and checked the authenticated API returned `specialist: research`. The screenshot visually shows the selected role and scope explanation. No production inference was requested.
- `.data/` and `.env` ignore checks passed; `git diff --check` passed. CDP evidence/logs are ignored under `.data`; the seven pre-existing modified production screenshots were excluded from staging.
- This verifies only the scoped specialist-role slice. It does not verify child-agent delegation, a supervisor, parallel execution, OpenAI Agents SDK execution, live OpenAI inference, or full Phase 11 acceptance.
- **Verified code checkpoint:** `52d362c` (`feat: add scoped task specialist roles`). The documentation checkpoint is separate; the seven user-modified production screenshots are excluded.

## 2026-12-11 Phase 11 specialist assignment verification

- `pnpm test`: **341/341 passed**, zero failures, exit 0. The command rebuilt the native workspace filesystem addon and Windows UIA worker before running the root suite.
- `pnpm --dir web test`: **61/61 passed**, zero failures, exit 0, including authenticated API client assignment routing and idempotency behavior.
- `pnpm typecheck` and `pnpm --dir web typecheck`: passed, exit 0.
- `pnpm build` and `pnpm --dir web build`: passed, exit 0. The Vite production build retains the existing lazy C++ grammar chunk warning (796.96 KB uncompressed, 55.59 KB gzip).
- `node web/scripts/smoke-cdp.mjs --production` with `ECHA_CDP_EVIDENCE_DIR=.data/specialist-assignment-cdp-evidence`: passed, exit 0. Direct CDP verified keyboard disclosure, accessible field names, WCAG AA contrast (5.53:1), authenticated child assignment creation, durable child plan role/budget, and the wider production flows including desktop/mobile. No model inference occurred. Evidence was directed to ignored `.data`; the seven pre-existing production screenshot changes remain unchanged.
- `git diff --cached --check` passed before commit. `.data/echa-backup-195e987.zip`, `.data/freellmapi.key.dpapi` and `.data/omniroute.key.dpapi` were confirmed ignored; none was staged.
- **Verified code checkpoint:** `83eebed` (`feat: add bounded specialist task assignments`), with 23 source/test/web files. The seven modified screenshot files were excluded.
- **Limitations:** REQ-024 remains partial: assignments are explicit and depth one; result/evidence aggregation, conflict review, supervisor recovery and parallel execution are not implemented. This run did not verify OpenAI inference, a real Codex turn or a Dot runtime/API.

## 2026-12-11 Phase 11 typed reports, conflicts and retry verification

- `pnpm exec tsx --test test/agent-assignments.test.ts test/task-contracts.test.ts test/harness.test.ts`: **37/37 passed**. Covers schema 31→32 claim migration, bounded reports and idempotency, same-key disagreements left unresolved, retry clearing stale proof, the OpenAPI retry route and response schema, attempt cap/error mapping, explicit unbound accept/reject, and bound-workspace evidence rejection.
- `pnpm test`: **348/348 passed**, zero failures. The command rebuilt the native workspace filesystem addon and Windows UIA worker.
- `pnpm --dir web test`: **61/61 passed**, zero failures.
- `pnpm run typecheck` and `pnpm --dir web run typecheck`: passed.
- `pnpm run build` and `pnpm --dir web run build`: passed. The web build reports the existing lazy C++ grammar chunk at **796.96 KB** uncompressed / **55.59 KB** gzip.
- `pnpm audit --prod` and `pnpm --dir web audit --prod`: no known vulnerabilities earlier in the same source-only work unit; no dependency or lockfile changes were made by the retry follow-up.
- `node web/scripts/smoke-cdp.mjs --production` with `ECHA_CDP_EVIDENCE_DIR=.data/echa-phase11-retry-ui-20261211`: passed the integrated specialist assignment form, durable plan/budget and surrounding desktop/mobile production paths. Evidence was directed to ignored `.data`; no model inference occurred.
- `git diff --check`: passed. The seven pre-existing modified production screenshots remain outside the checkpoints. The single ignored recovery archive exists and remains unchanged.
- **Verified code checkpoints:** `7f6324c` (`feat: record specialist evidence and conflicts`) and `f3dc29f` (`fix: complete specialist retry contracts`).
- **Acceptance boundary:** assignment result claims and exact-key differences are durable and visible but remain unverified reports; supervisor resolution/synthesis, parallel execution, parent recovery and full Phase 11 acceptance remain open.

## 2026-12-11 Phase 11 durable supervisor verification

- Focused: `pnpm exec tsx --test test/agent-supervisor.test.ts test/models.test.ts` — **26/26 passed**, including local-only capability probing, idempotent start when discovery later degrades, bounded concurrency, cancellation, deadlines, restart quarantine, child scope and review transitions.
- Root: `pnpm test` — **357/357 passed**, zero failures; native workspace filesystem and Windows UIA builds completed as part of the suite.
- Web: `pnpm --dir web test` — **62/62 passed**, zero failures.
- `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, and `pnpm --dir web build` — passed. The web production build retains its lazy C++ grammar warning (796.96 KB uncompressed / 55.59 KB gzip).
- `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` — passed. `git diff --cached --check` passed immediately before the source commit.
- Production direct-CDP: `node web/scripts/smoke-cdp.mjs --production --supervisor-only` — passed the integrated capability-gated start, isolated completion-tool dispatch, durable deadline/status, human review and UI state refresh. The provider was a deterministic test adapter; this is not verified production inference.
- **Verified source checkpoint:** `eb02468` (`feat: add bounded local supervisor runs`), 29 files. Explicit staging excluded all seven modified `web/evidence/production-*.png` files, backup archives, databases and credentials. The ignored recovery backup exists and remains unchanged.
- **Not verified:** no real model inference in this flow; live Ollama/FreeLLMAPI/OmniRoute checks were not repeated; no OpenAI API key, usable Codex Windows sandbox, authorized cloud worker, or public personal-Dot runtime/API was available. Supervisor conflict disposition/synthesis, parent recovery and role evaluation remain open.

## 2026-12-11 Phase 11 conflict disposition verification

- Initial full root run exposed one stale loopback health assertion (`schemaVersion` expected 33 after migration 34); updated the assertion and reran the full suite successfully.
- Root: `pnpm test` — **360/360 passed**, zero failures; native workspace filesystem and Windows UI Automation workers rebuilt successfully.
- Web: `pnpm --dir web test` — **63/63 passed**, zero failures.
- `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, `pnpm --dir web build`, and `node --check web/scripts/smoke-cdp.mjs` — passed. The web build retains the existing C++ grammar chunk warning (796.96 KB uncompressed / 55.59 KB gzip).
- Focused: `pnpm exec tsx --test test/agent-assignments.test.ts test/task-contracts.test.ts test/agent-supervisor.test.ts` — **20/20 passed**.
- Production direct-CDP: `node web/scripts/smoke-cdp.mjs --production --supervisor-conflict-only` — passed two isolated child reports, fingerprint-bound human selection, unverified-claim labeling, independent child task review, and unchanged parent state. Rendered review help contrast was **5.69:1**. This used a deterministic local test adapter; it is not evidence of production inference.
- `git diff --check` passed. The seven pre-existing `web/evidence/production-*.png` user changes were not part of this work. CDP evidence and logs were written under ignored `.data/echa-conflict-review-cdp`.
- **Verified behavior:** conflict reviews are append-only, scoped to the project and parent, idempotent, bound to a fingerprint of the current report snapshot, and invalidated by a changed report. Human selection remains a working choice; the structured claim state remains `reported`.
- **Verified source checkpoint:** `8c66829` (`feat: add human conflict disposition for specialist reports`), 23 source, test and web files. Explicit staging excluded all seven modified production screenshots and ignored backups, databases and credentials.
- **Still open:** failed-child parent recovery/retry, automatic supervisor synthesis, parallel acceptance and full Phase 11 acceptance. No live provider inference was run, and external provider/Codex/cloud blockers remain as recorded above.

## 2026-12-11 safe failed-child retry checkpoint

Environment: Windows 11, Node v24, pnpm, local native workspace and Windows UIA workers.

- Focused: `pnpm exec tsx --test test/agent-supervisor.test.ts test/agent-assignments.test.ts test/task-contracts.test.ts` — **25/25 passed**.
- Root: `pnpm test` — **365/365 passed**, zero failures; native workspace filesystem and Windows UI Automation builds completed as part of the suite.
- Web: `pnpm test` from `web/` — **63/63 passed**, zero failures.
- `pnpm typecheck`, `pnpm build`, `pnpm --dir web run typecheck`, and `pnpm --dir web run build` — passed. Vite retains the existing lazy C++ grammar chunk warning: **796.96 KB** uncompressed / **55.59 KB** gzip.
- `pnpm audit --prod` and `pnpm --dir web audit --prod` — no known vulnerabilities.
- Production direct-CDP: `node web/scripts/smoke-cdp.mjs --production --supervisor-retry-only` — passed the first failed attempt, accessible retry-progress status, fresh run for the selected child only, retained prior-run child snapshot/reports, idempotency replay, no sibling replay, and unchanged parent. Evidence was directed to ignored `.data/echa-supervisor-retry-cdp-20261211`. The provider was a deterministic local test adapter; this is not production inference. Concurrent duplicate requests are asserted by the backend test, not by the browser smoke.
- `node --check web/scripts/smoke-cdp.mjs`, staged `git diff --check`, staged credential-pattern scan (**0 matches**) and backup presence/ignore check passed. `.data/echa-backup-195e987.zip` was left unchanged. Seven pre-existing user-modified production screenshots remain outside the commit.
- **Verified source checkpoint:** `11b17da` (`feat: retry failed supervisor child safely`), 23 source/test/web files. Production screenshot artifacts and ignored local data were excluded.

## 2026-12-11 Phase 11 parent recovery verification

- Focused: `pnpm exec tsx --test test/agent-supervisor.test.ts` — **14/14 passed**.
- Root: `pnpm test` — **366/366 passed**, zero failures; native filesystem and Windows UIA workers rebuilt successfully.
- Web: `pnpm test` — **63/63 passed**, zero failures.
- Root/web typechecks and builds passed. Vite retains the existing lazy C++ grammar chunk warning (**796.96 KB** uncompressed / **55.59 KB** gzip). `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed.
- Production direct-CDP: `pnpm exec node scripts/smoke-cdp.mjs --production --supervisor-retry-only` from `web/` passed the first failed child attempt, isolated retry, independent acceptance of retry and sibling, selection of the original failed source run while the newer retry run was completed, review-checkbox gating and keyboard focus, then a local-only exact-parent recovery request carrying the latest retry report. The parent remained `verifying` for its own independent review. The provider was a deterministic local test adapter; this is not production inference. Screenshot is in ignored `web/.data/retry-recovery-cdp/production-supervisor-retry-cdp.png`.
- Integration tests also verified stale fingerprints before preparation and after approval, durable packet recovery after reopening a file-backed database, cross-parent rejection, one-use replay rejection, and rejection of cloud, Codex, plugin and approval-backed recovery requests before model inference.
- **Verified source checkpoint:** `0cb2135` (`feat: recover parent from supervisor failures`), 22 source/test/web files. Explicit staging excluded seven modified screenshots and the generated evidence image. Credential-pattern scan: **0 matches**. `.data/echa-backup-195e987.zip` was left unchanged.
- **Acceptance boundary:** parent recovery is a verified partial slice only. The adapter was deterministic, not a production model. Automatic specialist synthesis, role evaluation, full parallel acceptance and the full Phase 11 gate remain open.

## 2026-12-11 Phase 11 local supervisor synthesis

- Focused root: `pnpm exec tsx --test test/agent-supervisor.test.ts test/agent-assignments.test.ts test/task-contracts.test.ts` — **29/29 passed**. Includes schema 37 migration, exact-parent handoff, source-report validation, unresolved-conflict preservation, no-tools structured inference, and cross-run conflict isolation.
- Web client: `pnpm --dir web exec tsx --test test/api.test.ts` — **35/35 passed**, including authenticated synthesis GET/POST and the exact local `synthesisPacketId` handoff body.
- Full root: `pnpm test` — **369/369 passed**, zero failures; native workspace and Windows UIA workers rebuilt. The first full run found one stale health-test schema expectation (36 vs. 37); the expectation was corrected and the complete rerun passed.
- Full web: `pnpm --dir web test` — **64/64 passed**, zero failures.
- `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, `pnpm --dir web build`, `node --check web/scripts/smoke-cdp.mjs`, and `git diff --check` — passed. Vite still reports the existing lazy C++ grammar chunk at 796.96 KB uncompressed / 55.59 KB gzip.
- Production direct-CDP: `node web/scripts/smoke-cdp.mjs --production --supervisor-synthesis-only` — passed parallel specialist execution, separate child review, local structured no-tools synthesis, validated source report IDs, preserved conflict, keyboard handoff review, one-use exact-parent local dispatch, and parent `verifying` state. Deterministic local adapter only; **not production inference evidence**. Evidence is under ignored `.data/echa-supervisor-synthesis-20261211`.
- Security review found and the implementation fixed a cross-run evidence leak in conflict observations; the regression test confirms only source-run assignments reach the synthesis packet. UI review reported no blocking defects.
- **Verified source checkpoint:** `62a4879` (`feat: synthesize supervisor reports locally`). Explicit staging excluded all seven user-modified production screenshots and the untracked retry screenshot; ignored `.data` evidence, the recovery archive and credential files were not committed.
- No live OpenAI, Codex, Ollama, FreeLLMAPI or OmniRoute inference was performed in this verification run. Historical infrastructure evidence must be rechecked before claiming current availability.
- **Acceptance boundary:** local synthesis integration is verified as a partial REQ-022/024 slice. Specialist role evaluations, production model inference, broader multi-agent acceptance and the complete ECHA contract remain open.

## 2026-12-11 Phase 11 specialist role evaluation

- Focused: `pnpm exec tsx --test test/specialists.test.ts test/harness.test.ts test/task-plan.test.ts` — **44/44 passed**. The new matrix covers all nine currently supported roles, their distinguishing instructions and exact tool policies. A shared-Harness integration fixture executes each role through one ModelRegistry instance and checks local tool exposure plus the independent-review state.
- `pnpm typecheck` and `pnpm build` — passed; native workspace and Windows UI Automation workers rebuilt.
- Full root: `pnpm test` — **370/370 passed**, zero failures.
- **Verified source checkpoint:** `87398ae` (`test: evaluate specialist role boundaries`); only test and implementation-record files were included.
- The evaluations use a deterministic local test adapter; no production inference is claimed. The web suite was not rerun because no web source changed in this work unit; its latest full result remains 64/64 at source checkpoint `62a4879`.
- **Acceptance boundary:** current nine-role tool and prompt policies are covered. Additional personas from ECHA.md section 23 and capability-specific model/tool routing remain open; no role label enables browser, Windows, terminal or child-agent actions.

## 2026-12-11 Phase 11 expanded specialist role catalog

- **Implemented:** Schema 38 adds all 21 assignment personas while preserving existing rows, child/report relationships, indexes, and foreign-key integrity. The task-plan schema includes 23 roles (the 21 assignable roles plus general and supervisor). Every profile has explicit guidance and tool filters; unavailable Browser, Windows, Voice and Memory integrations remain unavailable. The task plan and specialist assignment UI expose the expanded choices and explain the capability boundary.
- **Verification:** focused assignment/specialist/plan/harness/supervisor tests passed **72/72** before a role-schema parity case was added. The complete root suite then passed **372/372**, and the complete web suite passed **64/64**. Root/web typechecks and builds passed. Production direct-CDP `--production --supervisor-only` passed against the rebuilt app and asserted the accessible 21-role selector and its unavailable-capability notice. Its inference provider was a deterministic local test adapter; this does not verify production inference.
- **Build note:** Vite continues to report the existing C++ grammar chunk warning (796.96 KB uncompressed / 55.59 KB gzip). `node --check web/scripts/smoke-cdp.mjs`, `git diff --check`, and the staged credential-pattern scan passed (0 matches).
- **Verified source checkpoint:** `9870966` (`feat: expand scoped specialist role catalog`). The seven modified production screenshots and the untracked retry screenshot remain outside this commit. The ignored recovery backup remains present and unchanged.
- **Acceptance boundary:** REQ-023 remains partial. Roles share the ModelRegistry and task budgets but do not yet have role-specific model routing or integrated browser/Windows/voice/memory permissions. No production specialist inference was exercised.

## 2026-12-11 Dots-inspired workspace, privacy-safe discovery and specialist routing

- Full root `pnpm test` — **380/380 passed**; full `pnpm --dir web test` — **64/64 passed**.
- Root and web typechecks passed. `pnpm run build` and `pnpm --dir web run build` passed; Vite retains its existing C++ grammar chunk warning (796.96 KB uncompressed / 55.59 KB gzip).
- `pnpm audit --prod` and `pnpm --dir web audit --prod` — no known vulnerabilities.
- Focused `pnpm exec tsx --test test/models.test.ts test/specialist-model-routing.test.ts` — **23/23 passed**, covering local-only model discovery, capability filtering, routing fallback, provider retries/cancellation and role-specific preferences. Focused `pnpm --dir web exec tsx --test test/api.test.ts` — **35/35 passed**, including privacy-scoped model discovery requests.
- `/v1/models` defaults to local providers, rejects invalid privacy modes and contacts configured gateways only when the authenticated request explicitly selects `cloud-assisted`. The UI forwards its current privacy choice; local-only task routing and discovery do not contact gateway catalogs.
- `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` — passed against the production build/API. It created a real project task, observed its persisted event, verified Tasks/Projects, saved and queried memory, loaded the project plugin catalog, checked the unresolved Inbox API, and verified mobile navigation/current-page state with no horizontal overflow. It did not start inference.
- `node web/scripts/smoke-cdp.mjs --production --supervisor-only` — passed the existing supervisor UI/API flow using a deterministic local test adapter; not production inference evidence.
- `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. The direct-CDP screenshots were written to ignored `.data/echa-dots-ui-cdp-20261211` and visually reviewed; user-modified `web/evidence` images were preserved.
- Role routing is configured through validated non-secret `ECHA_SPECIALIST_MODEL_ROUTES` preferences. All code and browser tests used deterministic adapters or no model; this work did not verify live Ollama, FreeLLMAPI, OmniRoute or OpenAI availability.
- **Verified source checkpoint:** `249caa5` (`feat: add activity workspace and role-aware routing`). The seven previously modified screenshots and untracked retry screenshot remain outside the commit.
- **Acceptance boundary:** these results verify partial Phase 11 and Phase 15 slices only. ECHA remains incomplete; persistent agents, schedules, voice, multimodal inputs, full screen-reader acceptance, shell packaging and full DELIVERABLE gates remain open.
- **Exact next action:** build the Dots-inspired activity-centered ECHA UI specified in the user's pasted technical breakdown: implement Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox using current persisted data and real task events; preserve separate Chat and Developer workspaces. Do not seed production screens with static sample cards.
## 2026-12-11 Phase 12 REQ-054 verification

- Focused personal-agent suite: pnpm exec tsx --test test/personal-agents.test.ts — 8/8 passed. Coverage includes authenticated/project-isolated profiles and histories, immutable task snapshots, idempotent task linking, schema 38-to-40 and 39-to-40 migrations, restart persistence, pause/archive gating, stricter current local-only privacy, and a second Harness instance observing pause/archive/privacy downgrade during an abortable model request.
- Full root suite: pnpm test — 388/388 passed, zero failures. It rebuilt the native filesystem and Windows UIA workers.
- Full web suite: pnpm --dir web test — 66/66 passed.
- Typechecks: pnpm typecheck and pnpm --dir web typecheck — passed.
- Builds: pnpm build and pnpm --dir web build — passed. Existing Vite warning remains for the lazily loaded C++ grammar chunk (796.96 KB uncompressed, 55.59 KB gzip).
- Direct CDP: node web/scripts/smoke-cdp.mjs --production --personal-agents-only — passed for two separate profiles, linked task histories, immutable context display, pause/resume, reload persistence, and mobile layout. This smoke does not run inference.
- Real local-model restart test: the built ECHA API created two agents with separate goals and queued tasks in a temporary database, shut down, then restarted against the same database. Both profiles and snapshots restored. ollama-custom qwen2.5:1.5b ran one exact linked task, which reached verifying with ECHA_AGENT_CONTEXT_VERIFIED; the second agent task remained queued. The first broader prompt returned prose with fabricated file evidence and was safely blocked. The successful verifying state still awaits independent review.
- Checkpoint: source commit eaed57f, feat: add persistent personal agent profiles. git diff --cached --check and the changed-addition credential-pattern scan passed. An initial full-file scan matched an unchanged test fixture in test/plugin-configuration.test.ts; the changed line in that file only updates the expected schema version from 38 to 40.
- Acceptance boundary: these results verify a partial REQ-054 slice and its persistent continuation gate, not REQ-054's full scope or the complete ECHA contract. Test adapters are not counted as production inference.

## 2026-12-11 Dots activity live-event verification

- Full root `pnpm test` — **388/388 passed**, zero failures; the command rebuilt the native workspace and Windows UIA workers.
- Full web `pnpm --dir web test` — **69/69 passed**, including event contract allow-listing, safe task summaries, payload privacy, SSE cursor forwarding and connection callback ordering.
- `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, and `pnpm --dir web run build` — passed. Vite retains the existing C++ grammar chunk warning (**796.96 KB** uncompressed / **55.59 KB** gzip).
- `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` — passed against the production UI/API. It verified the connected state, task creation and persisted event, then created a second task through the authenticated API while Activity was open and followed that event's exact-task link into Tasks. Existing memory, project, plugin catalog, unresolved Inbox, mobile navigation and overflow checks also passed. The smoke did not start model inference.
- `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` — passed. A high-risk credential-pattern scan of staged additions found **0 matches**.
- **Verified source checkpoint:** `3fdf0fe` (`feat(ui): stream actionable Dots activity`). Explicit staging excluded all eight modified/untracked production screenshot artifacts and all ignored `.data` files.
- **Not tested:** forced network loss and reconnect recovery; screen-reader acceptance; any model/provider inference. Reconnection behavior is implemented but remains unverified under a network interruption.

## 2026-12-11 REQ-055 live detached-daemon acceptance

- `pnpm test` — **398/398 passed**, zero failures; native workspace and Windows UIA workers rebuilt.
- `pnpm --dir web test` — **74/74 passed**, zero failures.
- `pnpm typecheck`, `pnpm --dir web run typecheck`, `pnpm build`, and `pnpm --dir web run build` — passed. The web build retains the existing C++ grammar chunk warning: 796.96 KB uncompressed / 55.59 KB gzip.
- `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` — passed.
- `node web/scripts/smoke-cdp.mjs --production --personal-agent-daemon-inference-only` with `ECHA_CDP_EVIDENCE_DIR=.data/echa-background-inference-cdp` — passed against the built production UI/API and the installed loopback Ollama service. The flow used actual model `qwen2.5:3b` through ECHA's local ModelRegistry and Harness; it created a user-granted local-only task, enabled the opt-in detached worker, closed the UI and API, restarted the API on the same isolated DB, and confirmed the task reached `verifying` with the unique expected evidence marker.
- The same flow verified persisted `personal-agent.background-started`, `tool.claimed`/`tool.finished` for `task.recordCompletion`, `task.transitioned` to `verifying`, and `personal-agent.background-stopped` events for the exact task. It then revoked the task grant and opted out of the daemon. The task is not marked independently verified or completed.
- **Failure/recovery:** an initial broad objective led to `INVALID_TOOL_INPUT`; a precise exact-argument objective then succeeded. A separate timing attempt reached durable verification just beyond the earlier 90-second smoke timeout; the gate was raised to 180 seconds and the following complete smoke passed. This confirms one successful local tool call, not general provider reliability.
- All inference stayed on the configured loopback Ollama route with only local providers available to the worker. No gateway credentials were read or exposed. Browser evidence is under ignored `.data/echa-background-inference-cdp`; pre-existing and newly generated `web/evidence/*.png` files were not used as smoke output.

## 2026-12-11 REQ-055 security-review fixes and repeat acceptance

- The review found missing OpenAPI entries for the three daemon controls and stale active identifiers after daemon stop/failure. Both issues were fixed. Strict TypeBox contracts now describe daemon status/opt-in and exact task grants; shutdown, failure, and stale-startup cleanup clear active project/task/lease identifiers.
- Focused daemon/profile tests: **19/19 passed**. Full `pnpm test`: **399/399 passed**. Full `pnpm --dir web test`: **74/74 passed**.
- `pnpm typecheck`, `pnpm --dir web run typecheck`, `pnpm build`, and `pnpm --dir web run build` passed. The existing Vite C++ grammar chunk warning remains (**796.96 KB** uncompressed / **55.59 KB** gzip).
- `pnpm audit --prod` and `pnpm --dir web audit --prod`: no known vulnerabilities. `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed.
- Production direct-CDP `--production --personal-agent-daemon-inference-only` passed again with actual loopback Ollama `qwen2.5:3b`; the model called `task.recordCompletion` after the API restart. The new task remained in `verifying`, awaiting independent human review.
- Scope remains partial: this proves one repeat success through the same local path, not crash-recovery guarantees, model-quality or provider-reliability rates, or full REQ-055/056 acceptance.
- Verified source checkpoint: `c4c8d61` (`feat: add authorized local personal-agent daemon`). Production screenshot files and ignored data were excluded; the staged-addition secret-pattern scan had zero matches.

## 2026-12-11 REQ-056 timezone foundation

- `pnpm test` — **411/411 passed**; `pnpm --dir web test` — **77/77 passed**.
- `pnpm typecheck`, `pnpm --dir web run typecheck`, `pnpm build`, `pnpm --dir web run build`, and `git diff --check` — passed. Existing Vite warning: lazy C++ grammar chunk is 796.96 KB uncompressed / 55.59 KB gzip.
- Focused schedule/daemon suite — **31/31 passed**; web API/query/activity tests cover schedule models, calls, cache scope and summaries.
- Production direct-CDP `--production --personal-workspace-only` passed against the built UI/API. It created and disabled a real persisted schedule, verified background permission defaults off, inspected real schedule events and traversed Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox. No agent/model inference started.
- REQ-056 remains partial: recurring/event triggers, notification controls and broad daemon crash/revocation acceptance are not verified.
- A prior `node --check web/scripts/smoke-cdp.mjs` and final production CDP run passed after repairing the smoke assertion. Credential-pattern checks and dependency audits were previously clean; this work did not read provider credentials.

## 2026-12-11 REQ-057 fault-injected side-effect recovery

- Focused `pnpm exec tsx --test test/tools.test.ts test/database-recovery.test.ts test/project-inbox.test.ts test/tasks.test.ts` — **20/20 passed**. The new fixture creates a real SQLite task lease, performs an external file write, injects a failure before `finishToolEffect`, expires the lease, reopens the database and runs recovery.
- Assertions confirm the task becomes `blocked`, the effect becomes `uncertain`, the exact project Inbox review is returned, repeated startup reconciliation is idempotent, both normal queue claim paths refuse the unresolved effect, and same-key tool retry returns `UNCERTAIN_EFFECT` without another file write.
- Full `pnpm test` — **412/412 passed**; web `pnpm --dir web test` — **77/77 passed**; root/web typechecks and production builds passed; `git diff --check` passed.
- The required query fix binds the daemon expiry predicate to its ISO timestamp and explicitly rejects unresolved effects for all task lease claims. No provider inference or external service was involved in this fault-injection run.


## 2026-12-11 REQ-058 trigger, fairness and revocation verification

- Focused trigger/quiet-hours suite — **11/11 passed**. Coverage includes authenticated/project-scoped APIs, strict TypeBox validation, idempotency conflict/replay, local-only unattended grants, invalid IANA zones, future-only cursors, self-loop suppression, 25-project fair polling across five daemon batches, quiet-hour timing, queued revocation, active detached inference cancellation, no replay, and schema 43→45 preservation.
- Root suite — **423/423 passed**, including native workspace/UIA release builds used by the test script.
- Web suite — **79/79 passed**. New tests cover trigger client route encoding/auth/idempotency/no-store and TanStack project/profile isolation with abort signals.
- Root and web typechecks and production builds passed. Root and web production dependency audits both reported no known vulnerabilities. The existing Vite large-chunk warning remains: lazy C++ grammar bundle is 796.96 KB uncompressed / 55.59 KB gzip.
- Script syntax and git diff checks passed.
- Production direct-CDP personal-agent flow passed against built assets: the UI created a future-only task.blocked trigger, an authenticated API task was transitioned to blocked, the daemon produced one linked queued task and persisted the trigger/notification Activity events, then UI revocation cancelled future work. Mobile navigation/layout checks passed. This flow did not start inference.
- The active-abort test uses a deterministic local test provider adapter. It proves authorization revocation reaches a cancellable in-flight local request, not production model quality or provider availability.

## 2026-12-11 resumed REQ-058 and Dots-inspired UI verification

- `pnpm test` — **423/423 passed**.
- `pnpm --dir web test` — **79/79 passed**.
- `pnpm run typecheck`, `pnpm --dir web run typecheck`, `pnpm run build`, `pnpm --dir web run build` — all passed, including native filesystem and Windows UIA worker release builds.
- `pnpm audit --prod`, `pnpm --dir web audit --prod` — both reported no known vulnerabilities.
- `node web/scripts/smoke-cdp.mjs --production --personal-agents-only` — passed against the built application. The flow exercised authenticated project UI/API state and mobile layout; it intentionally started no model inference. The direct-CDP REQ-058 branch also exercised the real persisted task event-trigger flow recorded above.
- Visual inspection of existing desktop Home and mobile Memory screenshots confirmed the requested quiet, task-centered layout and responsive navigation. Existing evidence images remain uncommitted user work.
- `git diff --check` and `node --check web/scripts/smoke-cdp.mjs` — passed.
- Limitation: the web build retains the large C++ grammar chunk warning (796.96 KB uncompressed / 55.59 KB gzip). No live provider/model inference was part of this verification.
- Voice requirement tests have not run yet. The Whisper worker and microphone capture work is separate and must not be included in REQ-058 completion evidence.

## 2026-12-11 Phase 13 local voice transcription slice

- `pnpm test` — **425/425 passed**, including the authenticated local model asset route and CSP/WASM MIME checks; native filesystem and Windows UIA release builds ran as part of the root test command.
- `pnpm --dir web run typecheck` and `pnpm --dir web test` — passed; **94/94** web tests.
- `pnpm run typecheck`, `pnpm run build`, `pnpm --dir web run build` — passed. The build prepares the exact pinned ONNX runtime asset required by the dedicated browser worker. Existing C++ grammar chunk warning remains.
- `pnpm audit --prod` and `pnpm --dir web audit --prod` — no known vulnerabilities.
- `pnpm --dir web exec node scripts/verify-local-stt.mjs --offline` — real cached local CPU Whisper inference passed with remote model loading disabled; expected JFK phrase matched, model load **1,412 ms**, inference **3,773 ms**.
- `node web/scripts/smoke-cdp.mjs --production --local-voice-only` — passed against the production build and real ECHA API: Chrome fake microphone, actual pinned local Whisper browser-worker inference, transcript inserted into unsent draft, no external browser requests, no ECHA audio mutation/upload, visible privacy disclosure, stop and second-recording cancellation/discard. The smoke's microphone is a public test fixture; this is not physical-device validation.
- Diagnostic failures fixed before the passing run: browser-to-Hugging-Face fetch was unavailable, Vite initially omitted the ONNX module, and ECHA's CSP initially blocked WebAssembly compilation. Final app uses authenticated loopback model files, a bundled matching WASM asset and the narrowly scoped `wasm-unsafe-eval` CSP token; general `unsafe-eval` remains disallowed.
- REQ-059–062 remain **partial**. TTS/speech-to-speech, VAD/wake word, noise/echo cancellation, partial/streaming speech, measured latency, real hardware disconnect/barge-in, concurrent voice task delegation and full retention/privacy acceptance remain open.

## 2026-12-11 REQ-059–062 checkpoint re-verification

- `pnpm test` — **425/425 passed**; native workspace and Windows UIA release builds completed inside the root test command.
- `pnpm --dir web test` — **94/94 passed**.
- Root and web typechecks and production builds — passed. The web build emits the local speech worker and matching ONNX WASM asset; the existing large C++ grammar chunk warning remains.
- `pnpm audit --prod` and `pnpm --dir web audit --prod` — no known vulnerabilities.
- `node web/scripts/verify-local-stt.mjs` — cached offline CPU Whisper inference passed with remote model loading disabled; expected public JFK phrase matched (model load **2,221 ms**, inference **1,206 ms** on this run).
- `node web/scripts/smoke-cdp.mjs --production --local-voice-only` — passed on the built application and actual ECHA API. Chrome's fake microphone used the public fixture; the real local browser worker transcribed to the unsent draft, with no external request or ECHA audio mutation; cancellation discarded the second capture. No physical microphone acceptance is implied.
- Verified source commit: `0c3e7fb` (`feat: add local browser speech recognition`). No TTS, physical microphone, wake/VAD, partial transcription, full duplex, barge-in, or concurrent engineering-task voice acceptance has been verified.

## 2026-12-12 UI and local speech-output acceptance

- `pnpm test` — **427/427 passed** (four-test-file concurrency; native workspace filesystem and Windows UIA workers built first).
- `pnpm --dir web test` — **100/100 passed**.
- Root/web TypeScript typechecks — passed.
- Root `pnpm run build` and web production `pnpm --dir web run build` — passed. The web build emits the local Whisper and Kokoro workers and the ONNX WASM binary; known C++ grammar chunk warning remains at 796.96 KB uncompressed / 55.59 KB gzip.
- `pnpm audit --prod` and `pnpm --dir web audit --prod` — no known vulnerabilities found.
- `pnpm --dir web exec node scripts/install-local-tts.mjs --verify-only` — all five pinned TTS assets passed SHA-256/size checks (92,361,116 total bytes).
- `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` — passed on the built UI and actual ECHA API. Verified Home/Activity/task/review data, Tasks, Projects, Memory, Connected Apps, Inbox, persisted event summaries, and five accessible mobile quick targets on one row at 390 px and 320 px with no overlap, >=48 px target height and no horizontal overflow. State creation used a local fixture; no model inference occurred.
- `node web/scripts/smoke-cdp.mjs --production --local-tts-only` — passed real pinned Kokoro inference inside Chrome's worker. The assistant fixture bypassed the LLM; model assets used revisioned authenticated same-origin GETs; a valid 24 kHz mono WAV Blob was decoded with playback paused and autoplay off. No external browser request or ECHA write/audio-upload request occurred; assistant text did not appear in request URL/body; discard and stop-after-synthesis worked. No audible physical speaker output was assessed.
- `pnpm exec tsx --test test/personal-agent-background-daemon.test.ts test/personal-agent-background-daemon-manager.test.ts` — **10/10 passed** before adding the final >3-second monitor-cycle assertion; rerun this focused suite and the root suite after that assertion.
- `git diff --check` and `node --check web/scripts/smoke-cdp.mjs` — passed before the daemon manager change; rerun for checkpoint.

## 2026-12-12 Phase 12 daemon crash recovery

- Focused `pnpm exec tsx --test test/personal-agent-background-daemon-manager.test.ts` — **6/6 passed**, including an actual detached OS child terminated after daemon/task lease acquisition and pending-effect journaling. The parent API store observed the exit, blocked the interrupted task, changed the effect to `uncertain`, rejected same-key re-claim and left no automatically authorized task.
- Focused tests also passed for a missing task-lease row, an expired daemon lease recovered before replacement, persisted-error restart suppression until explicit retry, and lifecycle callbacks containing transient storage errors.
- Full `pnpm test` — **433/433 passed**; this command built the native workspace filesystem addon and Windows UI Automation worker first.
- Full `pnpm --dir web test` — **100/100 passed**.
- `pnpm run typecheck`, `pnpm --dir web run typecheck`, `pnpm run build`, `pnpm --dir web run build`, `git diff --check` and `node --check web/scripts/smoke-cdp.mjs` — passed. The production web build reports the existing C++ grammar bundle at 796.96 KB uncompressed / 55.59 KB gzip.
- Production Dots-screen and local Kokoro CDP checks from this work session remain valid, as do separate actual Ollama task-continuity observations in the existing infrastructure record. The new OS-child test is a local SQLite fixture only; it does not verify model inference, remote execution or third-party effects.
- No provider health/inference probe was run in this work unit. Live OpenAI, Windows Codex sandbox readiness and remote worker hosting blockers are unchanged.
- Verified code checkpoint: `080fa5a` (`feat: add local speech output and daemon crash recovery`). Evidence PNG changes were excluded from the commit.
- Recovery archive validation passed after that checkpoint: exactly one `.data` ZIP; 255 entries; required master specifications and pasted text sources present; `.git`, `.data`, credentials, databases, dependencies and build outputs absent; SHA256 `F8CAE5E7BA7122F807B3EEFEBF475AC9C7EF492E9A559A6087DDFED2AACC3709`.

## 2026-12-12 Phase 12 REQ-056 recurring schedule verification

- `pnpm exec tsx --test test/personal-agent-schedules.test.ts test/schedule-time.test.ts` — **30/30 passed**, including a recurring schedule whose initial matching local minute falls in a DST gap; the gap is durably skipped and its next valid date is returned.
- `pnpm test` — **451/451 passed**; the command rebuilt the native workspace filesystem addon and Windows UI Automation worker before running tests.
- `pnpm --dir web test` — **102/102 passed**.
- `pnpm run typecheck`; `pnpm --dir web run typecheck`; `pnpm run build`; `pnpm --dir web run build`; `git diff --check` — all passed.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` — passed against the production UI and API. It verified the seven Dots-inspired destinations, schedule create/disable, accessible weekly choice and weekday controls, persisted ISO weekdays, schedule Activity summary and mobile navigation. A local UI fixture was used; no model inference was started.
- Storage review checked atomic schedule/task/history/event writes, SQL parameter counts, occurrence key uniqueness, idempotent retries and the initial DST-gap recording. No blocking issue remained. Concurrent Store startup during schema migration and DST detail when a daemon outage spans multiple occurrences remain unverified.
- The web production build retains the known C++ grammar chunk warning at 796.96 KB uncompressed / 55.59 KB gzip. No provider availability/inference check ran in this work unit.
- Verified source checkpoint: `30a23ea` (`feat: add recurring personal-agent schedules`). Modified/untracked evidence PNGs remain outside the commit.

## 2026-12-12 Phase 12 REQ-057 transactional outbox

- `pnpm exec tsx --test test/tools.test.ts test/database-recovery.test.ts` — **13/13 passed**, including atomic outbox rollback, one dispatch owner, successful same-key result, competing-claim race, schema-47 migration, uncertain effect review and restored database recovery.
- `pnpm test` — **455/455 passed**. This builds the native workspace filesystem addon and Windows UI Automation worker before running the root suite.
- `pnpm --dir web test` — **102/102 passed**.
- `pnpm run typecheck`; `pnpm --dir web run typecheck`; `pnpm run build`; `pnpm --dir web run build` — passed. The production web build retains the existing 796.96 KB uncompressed C++ grammar chunk warning (55.59 KB gzip).
- `pnpm audit --prod`; `pnpm --dir web audit --prod` — no known vulnerabilities.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` — passed against built UI/API. The smoke confirmed the Dots-inspired screens, Inbox and task review, event summaries and mobile layout. Evidence images were written to a temporary directory; this flow used a local UI fixture and no model inference.
- `git diff --cached --check`; staged secret-pattern and sensitive-filename scan — passed with zero candidates. Verified source checkpoint: `97d724e`.
- **Outbox review:** independent read-only review found no remaining correctness, migration, UI-contract or payload-privacy issue. The simulated competing storage claim is not a process-level concurrency test. The independent real child termination test separately covers a local file write before acknowledgement and no replay.
- **Actual current provider checks:** Ollama 0.40.22 on `127.0.0.1:11411` discovered `qwen2.5:1.5b`, `qwen2.5:3b` and `nomic-embed-text:latest`; real ECHA-routed completion, SSE streaming, JSON Schema output and generated `lookup_weather({city:"Oslo"})` tool call passed. Cold completion took 79.277 seconds; this is not a performance benchmark. OmniRoute completed real ECHA-routed `auto` inference using its protected local credential. FreeLLMAPI's protected key is present, but port 3001 has no listener, so current discovery/inference is unavailable; no 401 was observed. Live OpenAI inference remains unavailable without a configured key.
- No external tool-side effect or voice-during-engineering workload was exercised in this work unit. The UI fixture is not model evidence; the direct provider checks above are actual inference.

## 2026-12-12 Phase 13 voice while Engineering is busy

- `pnpm --dir web run typecheck` — passed.
- `pnpm --dir web test` — **102/102 passed**.
- `pnpm --dir web run build` — passed. Vite retains the known large chunk warnings, including the 796.96 KB C++ grammar and local speech worker assets.
- `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` — passed.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --voice-during-task-only` — passed against the built UI and authenticated ECHA API. It used actual local Ollama qwen2.5:1.5b inference (HTTP 200, 672 ms) and actual pinned Whisper browser-worker transcription from Chrome's public fake-microphone fixture. While the durable Engineering task stayed running and cancellable, the transcript appeared in the unsent draft and text sending remained disabled. CDP observed no audio upload/ECHA mutation or external browser request/mutation. The task was cancelled before the response-holding test gate was released.
- The gate forwards the real request/response to loopback Ollama and stores only sanitized model/status/timing/tool-name metadata; it is not a mocked provider. Its response hold is test instrumentation. The microphone is a test fixture, not physical-device evidence. The 672 ms result is one warm inference, not a latency benchmark.
- Two early CDP harness checks failed before inference and were corrected: model selection uses a JSON-encoded provider/model value, and audio mutation observation begins after task creation. The final CDP run passed.
- The latest root suite remains **455/455** from the REQ-057 checkpoint; root code was unchanged in this work unit and root tests were not rerun.
- Verified source checkpoint: `0afd671` (`fix: keep local voice available during engineering`). The existing screenshot changes were excluded.

## 2026-12-12 Phase 13 REQ-060 verification

- `pnpm --dir web exec tsx --test test/local-speech.test.ts` — **7/7 passed**, including VAD trimming/segmentation, long-pause separation, short-noise rejection, quiet-signal fallback and malformed input bounds.
- `pnpm --dir web test` — **104/104 passed**.
- `pnpm test` — **455/455 passed**, including the native workspace filesystem addon and Windows UI Automation worker release builds.
- `pnpm run typecheck`; `pnpm --dir web run typecheck`; `pnpm run build`; `pnpm --dir web run build` — all passed. The web build retains the existing >500 KB chunk warning (C++ grammar 796.96 KB uncompressed; local speech worker assets are also large).
- `node --check web/scripts/smoke-cdp.mjs`; `git diff --check`; staged secret-pattern scan; staged sensitive-filename scan — passed with zero findings.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --voice-during-task-only` — passed against the built UI and authenticated local ECHA API. Actual local Ollama `qwen2.5:1.5b` completion returned HTTP 200 in 674 ms; actual pinned Whisper browser-worker inference from the public fake-microphone fixture placed a segment preview before final unsent draft commit. The Engineering task remained busy/cancellable until explicit cancellation. CDP observed no external browser request/mutation or ECHA audio upload; the response gate was released after the cancellation check.
- Two preliminary CDP attempts exposed harness/test issues rather than production inference failures: the initial status observer followed a React node that could be replaced, and the optional favicon 404 was included in speech-resource failures. The harness now observes the live subtree, records bounded visibility diagnostics, and ignores only that optional favicon. The final production flow passed.
- This does not establish physical input/output, hardware denial/disconnect in a real browser, continuous transcript streaming while speaking, wake word, barge-in, audio latency distribution or spoken task delegation. REQ-059–062 and Phase 13 remain partial.
- Verified source checkpoint: `e52424e` (`feat: add bounded local voice activity previews`).

- **Recovery archive:** the existing .data/echa-backup-195e987.zip was refreshed in place and reopened successfully; it contains the current master specifications and pasted sources, excludes runtime secrets/builds/databases, and remains the only ZIP in ECHA .data.

## 2026-12-12 REQ-060 live preview during capture

- `pnpm exec tsx --test test/foundation.test.ts` — **19/19 passed**, including worklet MIME/CSP and same-origin access boundaries.
- `pnpm --dir web exec tsx --test test/local-microphone-capture.test.ts` — **18/18 passed**, including permission, abort, cleanup, bounded capture, flush/discard and queued PCM zeroing.
- `pnpm --dir web exec tsx --test test/local-speech-vad-worklet.test.ts` — **5/5 passed** in a deterministic VM harness, including bounded segmentation, non-finite input sanitization and zeroing.
- `pnpm test` — **455/455 passed**; native filesystem and Windows UI Automation release builds completed as part of the command.
- `pnpm --dir web test` — **117/117 passed**.
- `pnpm run typecheck`; `pnpm --dir web run typecheck`; `pnpm run build`; `pnpm --dir web run build`; `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` — passed. Existing Vite warning remains for a large C++ grammar chunk and speech assets.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --local-voice-only` — passed against the built UI/API with actual pinned local Whisper in the browser, live transcript preview before Stop and reviewed final draft; no ECHA audio mutation/upload or external browser request.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --voice-during-task-only` — passed with actual ECHA-routed loopback Ollama `qwen2.5:1.5b` completion HTTP 200 (5,632 ms, one observation) and actual browser-worker local Whisper. Live preview appeared while the Engineering task stayed running/cancellable; after Stop, full local transcript reached the unsent draft. No ECHA audio mutation/upload or external browser request.
- Fake microphone and one inference duration are test instrumentation and a single observation respectively; neither establishes physical-device behavior or a latency distribution. Checkpoint `089175a`.

## 2026-12-12 REQ-063 image OCR attachment boundary

- `pnpm exec tsx --test test/attachments.test.ts test/documents.test.ts` — **14/14 passed**, including actual generated-PNG local Tesseract extraction; authenticated upload, durable message binding and OCR-only provider context; image source reference and SHA-256; no raw image/base64 provider input; malformed PNG (400), unsupported SVG (415), missing OCR executable (422/no persisted row); existing PDF/image OCR bounds and cancellation.
- `pnpm test` — **457/457 passed**, including native filesystem and Windows UI Automation release builds. `pnpm --dir web test` — **117/117 passed**.
- `pnpm run typecheck`; `pnpm --dir web run typecheck`; `pnpm run build`; `pnpm --dir web run build` — passed. The production web build still warns about chunks above 500 KB (C++ grammar 796.96 KB uncompressed; main JS 610.43 KB).
- `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` — passed.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --image-attachment-only` — passed using real local Tesseract and a deterministic local chat test adapter (not live model inference). It selected a generated PNG, verified OCR-only explanation before sending and in the saved preview, durable message/attachment context, absence of an image-byte probe in the model request, reload, keyboard access and focus restoration.
- Infrastructure check `GET http://127.0.0.1:11411/api/tags` returned only `qwen2.5:1.5b`, `qwen2.5:3b`, `nomic-embed-text:latest`; `GET /api/version` returned `0.40.22`. No installed local vision model was verified. OpenAI vision inference is not available because no key is configured.
- This slice verifies local OCR and honest unsupported behavior, not visual image understanding, model quality, camera/screen/video input or image generation.
- Verified source checkpoint: `fa0873a` (`feat: disclose image OCR boundaries in chat`).

## 2026-12-12 REQ-063 and Dots Activity Center verification

- `pnpm exec tsx --test test/ollama-vision.test.ts test/vision-api.test.ts test/agent-activity.test.ts` — **7/7 passed** before the stream terminal-content regression was added; post-fix `pnpm exec tsx --test test/ollama-vision.test.ts test/vision-api.test.ts` — **5/5 passed**. The full root run below includes the new terminal-content regression.
- `pnpm test` — **464/464 passed**; native workspace filesystem and Windows UI Automation release builds completed first. Root typecheck and `pnpm run build` passed after the stream fix.
- `pnpm --dir web test` — **119/119 passed**; web typecheck and production build passed. Existing Vite warning remains for chunks above 500 KB (local speech worker, ONNX WASM and the ~797 KB C++ grammar chunk).
- `node scripts/verify-ollama-vision.mjs` — passed real `qwen3-vl:2b` inference through authenticated ECHA streaming API. Live `/api/show` vision capability, saved attachment/message binding and no image-byte response were verified; one generated sample produced red-circle/blue-background identification (15,503 ms, one observation).
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --image-vision-only` — passed with actual loopback `qwen3-vl:2b` inference. The UI selected a live-verified model, showed the local-pixel disclosure, uploaded/attached the fixture, streamed red/blue/yellow shape identification, and made no external browser request. A first run exposed only an invalid answer selector in the smoke harness; the assertion was corrected against the rendered latest assistant message and the rerun passed.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` — passed the Dots-inspired views and actual project-scoped specialist activity card, SSE assignment refresh, plan progress, exact child task link and mobile layout. Its specialist assignment was an API fixture in `queued` state; no specialist execution or inference was started.
- `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` — passed. The live image was sent only from ECHA to loopback Ollama; these observations are a narrow generated-image acceptance sample, not a model benchmark.
- Verified source checkpoint: `face528` (`feat: verify local image understanding and activity`). Generated evidence images stay outside the source commit.

## 2026-12-12 REQ-064 Markdown artifact verification

- `pnpm test` — **467/467 passed**; native filesystem and Windows UI Automation release builds completed before tests.
- `pnpm --dir web test` — **122/122 passed**.
- `pnpm run typecheck`; `pnpm --dir web run typecheck`; `pnpm run build`; `pnpm --dir web run build` — passed. Production Vite build reports the existing large-chunk warning (C++ grammar 796.96 KB uncompressed, local speech output worker 1.85 MB, ONNX WASM 26.86 MB).
- `pnpm audit --prod`; `pnpm --dir web audit --prod` — no known vulnerabilities.
- `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` — passed.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --artifact-only` — passed with actual local-only Ollama `qwen2.5:1.5b` inference through ECHA. Verified saved assistant source binding, idempotent replay, keyboard save, safe preview, completed browser download with exact source content, persistence after reload, scoped delete, and real Activity event. The deterministic test provider was not used. Evidence: `web/evidence/production-artifact-preview-cdp.png`.
- The first two direct-CDP attempts exposed an overly strict smoke prompt assertion against a small model that returned variable nonempty text. The assertion now accepts a real persisted answer and validates exact equality between its saved source, preview and download. The model response itself is not scored for quality.
- This evidence verifies one Markdown artifact path only. DOCX/XLSX/PPTX/PDF generation, editable versions, diffs, undo/redo, other output types and their parser/render checks remain unverified; REQ-064/070 stay partial.
- Verified source checkpoint: `d17deeb` (`feat: save chat answers as project artifacts`).

## 2026-12-12 REQ-070 editable Markdown artifact workspace

- `pnpm test` — **469/469 passed**; native filesystem and Windows UI Automation release builds completed before the tests. Coverage includes schema 49→50 backfill, initial revision creation, version integrity, concurrent edit rejection, stable idempotent replay, cross-project isolation, restart persistence and delete cascade.
- `pnpm --dir web test` — **125/125 passed**, including bounded artifact diff and typed authenticated/project-scoped artifact API contracts.
- `pnpm run typecheck`; `pnpm --dir web run typecheck`; `pnpm run build`; `pnpm --dir web run build`; `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` — passed. The production web build retains the existing >500 KB chunk warning (main JS 652.98 KB, C++ grammar 796.96 KB; local speech output worker 1.85 MB and ONNX WASM 26.86 MB).
- `pnpm audit --prod`; `pnpm --dir web audit --prod` — both passed with no known vulnerabilities.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --artifact-only` — passed against the built UI and authenticated API using actual local-only Ollama `qwen2.5:1.5b` inference. It verified the accessible project library, draft undo/redo, external revision refresh without draft loss, rejection of a stale-base save, explicit keep-draft rebase, revision history, restore-as-new-revision, exact authenticated export, reload persistence, focus movement into/out of removal confirmation, scoped delete, and a real Activity event. This is one model-backed workflow, not quality or latency evidence.
- Evidence: `web/evidence/project-artifact-editor-cdp.png` and `web/evidence/project-artifact-preview-cdp.png`.
- Independent reviews found and fixed two edge cases before the passing browser run: idempotent save replay now returns its original immutable revision after later edits; editor saves retain the original version/hash across refetch and async results are scoped to the active artifact/project.
- Limitations: Markdown only. DOCX/XLSX/PPTX/PDF and other generated formats, parsers, structural/visual checks and complete REQ-064/070 acceptance remain open. The 104 requirements, all 19 phases and DELIVERABLE release remain incomplete.
- Verified source checkpoint: `fa0f16e` (`feat: add versioned Markdown artifact workspace`).

## 2026-12-12 Phase 15 REQ-069 dynamic UI slice

- pnpm test - 469/469 passed. Native Windows filesystem and Windows UI Automation release builds completed as part of the test command.
- pnpm --dir web test - 131/131 passed, including the new strict generative-UI contract, schema-bound actions, malicious/unknown payload fallback, semantic checks, bounds and server-rendered accessibility/escaping checks.
- pnpm run typecheck; pnpm --dir web run typecheck; pnpm run build; pnpm --dir web run build - passed. Vite reports existing large assets: C++ grammar 796.96 KB, local speech output worker 1.85 MB, and ONNX WASM 26.86 MB. New generative UI is lazy split at 55.95 KB (16.10 KB gzip); main JS remains 653.70 KB.
- pnpm audit --prod; pnpm --dir web audit --prod - passed, no known vulnerabilities.
- node --check web/scripts/smoke-cdp.mjs; git diff --check - passed.
- Production direct CDP node web/scripts/smoke-cdp.mjs --production --generative-ui-only - passed against the production build. Seeded fixtures checked supported components, malformed and unknown blocks/actions, script/event inertness, calculator keyboard result, blank/divide-by-zero rejection, accessible required-field focus, typed form inputs, unsent draft routing and 390 px horizontal overflow. This path used seeded UI data, not inference.
- Production direct CDP node web/scripts/smoke-cdp.mjs --production --generative-ui-live-only - passed with actual ECHA-routed local-only Ollama qwen2.5:3b. The model produced a schema-valid version-1 calculator component, the production renderer accepted it, and keyboard interaction calculated 17. This is one response, not a quality, speed or reliability benchmark. Evidence: web/evidence/generative-ui-live-cdp.png.
- Other evidence: web/evidence/generative-ui-cdp.png and web/evidence/generative-ui-mobile-cdp.png.
- Limits: sandboxed HTML app rendering, broad model-generated component evaluation, full screen-reader/assistive-tech tests, and the rest of the 104 requirement gates remain unverified. REQ-069 is Partial; ECHA release is not ready.

## 2026-12-12 Phase 15 REQ-070 exact-revision PDF export

- `pnpm exec tsx --test test/artifact-pdf.test.ts test/artifact-pdf-api.test.ts` — **7/7 passed**. Tests parse actual generated PDFs and verify embedded Latin/Latin Extended/Devanagari text, safe rendering of lists/tables/code/quotes, absence of raw HTML/URL annotations, source/token/page bounds, cancellation, authentication, exact immutable revision binding, project isolation, delete behavior, response headers, OpenAPI binary contract and v1/v2 text separation.
- `pnpm test` — **476/476 passed**; native workspace filesystem and Windows UI Automation release builds completed. `pnpm --dir web test` — **135/135 passed**.
- `pnpm run typecheck`; `pnpm --dir web run typecheck`; `pnpm run build`; `pnpm --dir web run build` — passed. Vite retains existing >500 KB warnings (main bundle 657.10 KB, C++ grammar 796.96 KB, local speech output worker 1.85 MB, ONNX WASM 26.86 MB).
- `pnpm audit --prod`; `pnpm --dir web audit --prod` — no known vulnerabilities. `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` — passed.
- Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --artifact-only` — **passed** with actual local-only loopback Ollama `qwen2.5:1.5b` inference. The built editor selected revision 2 while revision 4 was current, exported the exact historical revision, validated filename/signature, parsed the resulting PDF text, confirmed revision-specific content and exclusion of newer content, rasterized a nonblank page, and continued through Markdown export/reload/scoped deletion/live Activity verification. No deterministic test inference adapter was used. Evidence: `web/evidence/project-artifact-pdf-cdp.png`.
- Two initial browser attempts failed and were diagnosed rather than hidden: (1) the smoke clicked stale-draft actions before the save operation re-enabled them; (2) the new PDF check called the wrong PDF.js cleanup method; a third failed because the existing Markdown-export wait reused a completion count now increased by the PDF download. The harness now waits for enabled controls, calls the loading-task cleanup API, and waits for a new download completion. The final complete production run passed.
- A separate read-only security review found that token/depth complexity errors were not included in the bounded 413 response mapping. The route now maps complexity overflow to 413, and the API regression test passes with a byte-bounded artifact containing too many Markdown tokens.
- Verified source checkpoint: `29a54a8` (`feat: export immutable Markdown artifacts as PDF`).
- Limits: this verifies one local model response and one Markdown-to-PDF revision workflow, not broad model quality/latency, PDF/UA accessibility or full artifact acceptance. DOCX/XLSX/PPTX and remaining REQ-070 outputs are still open; REQ-069 and release acceptance remain Partial.

## 2026-12-12 generated HTML mini-app sandbox verification

- **Implementation:** checkpoint `6cd6edd` adds a versioned HTML mini-app component, authenticated bounded API creation, one-use 256-bit capability URLs with two-minute expiry, ephemeral source storage and disposal, explicit launch/cancel/close controls, and a no-host-bridge iframe with only `allow-scripts`. The child response carries a restrictive CSP and no-store/referrer protections. The user warning discloses that generated code is untrusted, receives no ECHA conversation or file data, may navigate its own frame away from ECHA, and should not receive secrets or personal data.
- **API tests:** `test/sandbox-html-app-api.test.ts` covers auth, validation, body/source bounds, safe response headers/CSP, one-use consumption, capacity, expiry, disposal and OpenAPI. Frontend API tests cover auth, abort signal, size bounds and origin/path validation.
- **Production CDP:** `node web/scripts/smoke-cdp.mjs --production --generative-ui-only` passed on the built application. The fixture was seeded through the authenticated message API, so this smoke made no LLM inference. Chromium moved the opaque sandbox to an OOPIF; the smoke attaches directly to its CDP target. Browser evidence confirms real child-script execution, opaque `self.origin`, denied parent DOM/storage, no readable host cookie, CSP-blocked fetch, ignored `postMessage`, unchanged conversation draft, interactive calculator/form and responsive layout. The app remains able to navigate its own frame away; the test records this as a disclosure/limitation, not as prevention.
- **Suite verification:** `pnpm test` **478/478**; `pnpm --dir web test` **138/138**; post-edit focused web API tests **45/45**; `pnpm run typecheck`; `pnpm --dir web run typecheck`; `pnpm build`; `pnpm --dir web run build`; `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` all passed. Root test/build commands rebuilt the native filesystem and Windows UIA release workers. The Vite build still warns about large assets: main JS 657.59 KB, C++ grammar 796.96 KB, local speech output worker 1.85 MB and ONNX WASM 26.86 MB.
- **Debug record:** the initial parent-page frame-tree assertion did not see the sandbox because it is an out-of-process iframe; the smoke now discovers and attaches to that iframe target. The smoke also replaces empty numeric values with the native input setter plus bubbling input/change events because Chromium's `Input.insertText` does not dispatch an empty value. Final production CDP passes.
- **Evidence and limits:** `web/evidence/generative-ui-cdp.png` and `web/evidence/generative-ui-mobile-cdp.png`. A prior separate `--generative-ui-live-only` run verified one actual local-only Ollama qwen2.5:3b generated calculator; the current HTML fixture uses no model. Broad generated-output evaluation and complete screen-reader acceptance remain open, so REQ-069 remains Partial. No provider credentials or external services were checked in this work unit.
- **Security reference:** [CSP Level 3: inherited policy for local schemes](https://www.w3.org/TR/CSP/#security-inherit-csp), [MDN iframe sandbox](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe).

## 2026-12-12 revision-specific DOCX artifact export

- Focused root DOCX renderer/API tests — 4/4 passed. The generated Office package reopens through ECHA’s parser; tests cover visible Markdown structure, strict omission of raw HTML and remote destinations, no external OOXML relationships, source/token/table bounds, preflight and cooperative cancellation, authentication, exact immutable revisions, project isolation, deletion behavior, safe headers and the OpenAPI binary contract.
- Focused web DOCX client tests — 4/4 passed, including exact revision URL/auth, safe filename and MIME checks, streamed length/8 MB limits, ZIP signature and invalid-response handling.
- Full suites: pnpm test 482/482 passed (includes native filesystem and Windows UIA release builds); pnpm --dir web test 142/142 passed. Root/web typechecks and production builds passed. pnpm audit --prod reported no known vulnerabilities. git diff --check and node --check web/scripts/smoke-cdp.mjs passed. Web build retains pre-existing large asset warnings.
- Production direct-CDP node web/scripts/smoke-cdp.mjs --production --artifact-only passed with actual local-only loopback Ollama qwen2.5:1.5b inference. The built UI selected revision 2 while revision 4 was current, downloaded the safe versioned DOCX, checked the ZIP/OOXML package, confirmed revision-specific content and absence of newer content, and continued through PDF export, Markdown export, reload, scoped deletion and live Activity verification. The first run failed to observe a PDF download completion; the identical rerun passed, and the smoke now includes failure diagnostics. Only the rerun is counted as a pass. Evidence: web/evidence/project-artifact-docx-cdp.png.
- Microsoft Word visual check: opened a generated representative DOCX read-only and exported it to a one-page PDF without prompts or macros. ECHA’s PDF parser recovered headings, lists, table and code text; the rendered output was visually inspected. Evidence: web/evidence/project-artifact-docx-word-visual-check.png. This is a representative render check, not a complete accessibility/visual-quality evaluation.
- Source checkpoint: 6266c19 (feat: export artifact revisions as docx). REQ-070 remains Partial: XLSX/PPTX, tagged-PDF accessibility, charts/diagrams and broader document acceptance remain open.

## 2026-12-12 revision-specific XLSX artifact export

- **Focused tests:** root renderer/API `pnpm exec tsx --test test/artifact-xlsx.test.ts test/artifact-xlsx-api.test.ts` — 5/5 passed. The web run includes four XLSX client cases. Root coverage verifies package parts, sheet names/cells, formula-like inline strings, no formulas or external OOXML relationships, Markdown parsing, HTML/destination omission, limits, cancellation, auth, exact historical version, project isolation, headers and OpenAPI.
- **Complete suites:** `pnpm test` — 487/487 passed; `pnpm test` in `web/` — 146/146 passed. Root tests rebuilt the native workspace and Windows UI Automation release workers. Root/web strict typechecks and production builds passed. `pnpm audit --prod` — no known vulnerabilities. `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. Vite retains its existing large-asset warning.
- **Live application:** `node web/scripts/smoke-cdp.mjs --production --artifact-only` passed on the built app, with actual local-only Ollama `qwen2.5:1.5b` inference. Direct CDP selected revision 2 while revision 4 was current, downloaded XLSX, checked the package signature, reopened it through `parseDocument`, verified the selected revision marker and absence of later content, then completed the existing PDF/DOCX/Markdown/reload/delete/Activity flow. The final run passed after a first diagnostic attempt stopped at version selection; only the successful final run counts. Evidence: `web/evidence/project-artifact-xlsx-cdp.png`.
- **Microsoft Excel:** Excel 16 opened a representative generated XLSX read-only with two worksheets. The formula-shaped value `=SUM(1,2)` returned `HasFormula=False`. Excel exported both sheets to PDF; ECHA's parser recovered expected text, and a nonblank raster of the Summary and Table sheet pages was visually inspected. The first print check exposed columns splitting across pages; landscape `fitToWidth=1` page setup was added and the verified output produced a two-page PDF. Evidence: `web/evidence/project-artifact-xlsx-excel-summary-check.png` and `project-artifact-xlsx-excel-table-check.png`. This is a representative render check, not accessibility certification.
- **Dependency audit:** ExcelJS was removed after its trial dependency graph returned three audit findings. The final lockfile has no ExcelJS or the flagged ExcelJS transitive packages, and the final production audit passes. The renderer uses already-pinned `fflate` and writes bounded inline-string OOXML itself.
- **Checkpoint:** verified source checkpoint `3545e3e` (`feat: export immutable artifact revisions as xlsx`). REQ-070 stays Partial while PPTX, charts/diagrams, PDF tagging, broad quality/accessibility and remaining acceptance gates are open.
- **Recovery archive:** `.data/echa-backup-195e987.zip` refreshed and reopened after source commit `3545e3e` and records commit `8fd5b14`; 300 entries, SHA-256 `dc3605a42d214e555aeab545dae6c70040b389ce116948323c1a27bc673a5923`. Required master/pasted specifications and XLSX sources are present; `.data`, credentials and runtime databases are excluded. Two archive files remain because automatic review blocked removal of the older rollback copy.

## 2026-12-13 Dots project summary and PPTX export verification

- **Focused tests:** `pnpm exec tsx --test test/artifact-pptx.test.ts test/artifact-pptx-api.test.ts` — 6/6 passed. Coverage includes generated OOXML and ECHA parser reopening, omission of raw HTML/external destinations, exact immutable revision, auth/project scope, bounds, nested-list order, abort during worker ZIP generation and progress-callback error cleanup. The full web suite covers exact-version PPTX client validation, streamed size/MIME/filename/signature checks and cancellation forwarding.
- **Complete suites:** root `pnpm test` — 493/493 passed, including native filesystem and Windows UI Automation release builds; web `pnpm test` — 156/156 passed. Root/web typechecks and production builds passed. Root/web `pnpm audit --prod` reported no known vulnerabilities. `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed.
- **Production application:** `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` passed for the real Dots-inspired project workspaces; `node web/scripts/smoke-cdp.mjs --production --artifact-only` passed after the built-worker implementation. The artifact run used actual local-only Ollama `qwen2.5:1.5b` inference, selected historical revision 2 while a later revision existed, downloaded PDF/DOCX/XLSX/PPTX, reopened the outputs using ECHA's parser, then verified Markdown export, reload, scoped removal and live Activity. This is one live local workflow, not a model-quality or latency benchmark. CDP evidence: `web/evidence/project-artifact-pptx-cdp.png`.
- **Representative PowerPoint render:** Microsoft PowerPoint opened a two-slide text-only deck read-only and exported slide images/PDF; both slide images were visually inspected. Evidence: `web/evidence/project-artifact-pptx-powerpoint-check.png`. This does not establish comprehensive layout, accessibility or arbitrary-content acceptance.
- **Dots UI evidence:** selected-project counts and accessible workspace navigation are covered by `web/test/projects-workspace.test.ts`; scheduled agent work and owner route are covered by `web/test/tasks-scheduled-work.test.ts`. Production CDP verified the new sections and navigation paths. Evidence: `web/evidence/dots-projects-summary-cdp.png` and `web/evidence/dots-scheduled-tasks-cdp.png`.
- **Checkpoint:** `7806467` (`feat: add project summaries and pptx export`). REQ-070 and REQ-066/072/074/075 remain Partial. Queued-task pause/resume, unified project instructions/files/conversations/agents, charts/diagrams, tagged-PDF accessibility and full visual/accessibility acceptance remain open.

## 2026-12-13 queued-task controls and activity-first Home verification

- **Verified source checkpoint:** `e2c0842` (`feat: add safe queued task controls and activity-first home`).
- **Root verification:** `pnpm test` — 499/499 passed, including native filesystem and Windows UI Automation release builds. Coverage includes revision conflicts, project isolation, cancellation without harness, paused-work foreground/background claim exclusion and resumption, schema 50 -> 51 supervisor snapshot preservation/foreign-key checks, supervisor parent/child pause fencing and paused-parent run rejection. Root typecheck and production build passed.
- **Web verification:** `pnpm --dir web test` — 161/161 passed. Home and Activity tests cover visible project-backed events, active versus pending-review counts, bounded review preview, accessible actions, safe empty state and paused/resumed labels. Web typecheck and production build passed; the build retains the existing large-chunk warning. Both root and web `pnpm audit --prod` reported no known vulnerabilities. `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed.
- **Production direct CDP:** `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` passed on the freshly built UI/API. It verified the Dots-inspired Home/Activity/Tasks/Projects/Memory/Connected Apps/Inbox flow, SSE event delivery, real selected-project summaries, scheduled work ownership, queued pause -> Paused filter -> resume persistence, Activity transition descriptions, Home approval routing, correct active/review counts and a >=44 px mobile review action without horizontal overflow. Local API fixtures were used; no specialist inference or model inference was started.
- **Evidence:** `web/evidence/dots-task-paused-cdp.png`, `web/evidence/dots-home-activity-first-cdp.png`.
- **Recovery archive:** `.data/echa-backup-195e987.zip` was refreshed after source `e2c0842` and records `f9e5bce`, then read back and checked for required master/pasted specifications, implementation records and absence of runtime `.data`, dependencies and secret files. It contains 316 entries; SHA-256 `13b0650a432d91a7bdd43bcd87d86305e4077c0014881006cae0407a2e040766`. The older `.previous` archive remains because automatic review blocked removal.
- **Acceptance status:** REQ-066/072/074/075 remain Partial; project instructions, unified project workspace, broader Inbox reports/questions, OAuth, full assistive-technology/performance gates and all other outstanding requirements remain open. This verifies a slice, not the release contract.

## 2026-12-13 REQ-072 project-instructions verification — source checkpoint 1776acd

- `pnpm test`: **511/511 passed** after adding two Harness cases for one instruction message per planned step and deterministic workspace patch approval enforcement. The workspace-capable case verifies the file remains unchanged and a no-approval apply is rejected; this is not model robustness evidence.
- `pnpm --dir web test`: **171/171 passed**. Focused Projects tests include pending-save navigation guard, beforeunload protection, stale-session cache rejection after disconnect, revision-exhaustion messaging and save-result handling.
- Root/web typechecks and root/web production builds passed. The web build still emits the existing large-chunk advisory. Root and web production dependency audits reported no known vulnerabilities; no dependencies changed.
- `node --check web/scripts/smoke-cdp.mjs` passed. Production direct-CDP `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` **passed** after the smoke was made to wait for the newly selected project ID and its matching editor. It verified the visible revision-0 PUT, save/reload, exact project isolation, dirty navigation/project-switch/disconnect confirmations, a held in-flight PUT while Home and Disconnect remained disabled and `beforeunload` stayed guarded, unchanged storage before release, one-revision persistence after release, stale-write recovery, exactly one mounted editor, keyboard focus, and 320/390/768/1024/1440 px layouts. A separate fixture bug that left `window.confirm` returning false was fixed; both cancel and confirm navigation paths now pass.
- Screenshots were recaptured after two animation frames at stable scroll positions and visually inspected: desktop saved editor `web/evidence/dots-project-instructions-cdp.png`; mobile conflict recovery `web/evidence/dots-project-instructions-mobile-conflict-cdp.png`. The live DOM assertion confirms one editor.
- No model inference was started. Prompt-framing and approval tests use deterministic provider adapters and establish message construction and deterministic authorization behavior only; they do not establish model robustness.
- **Checkpoint:** the verified source slice is committed as `1776acd` (`feat: add revisioned project instructions`). The six implementation records still need their separate consistency checkpoint. Unrelated evidence screenshots remain unstaged.
- **Next:** commit the reconciled records, then implement separately bounded project-instructions framing for the Codex App Server lane and add fake-transport project A/B isolation and sandbox-boundary tests. Keep REQ-072 Partial until that lane and broader unified project-workspace gates are addressed.

## 2026-12-13 Codex project context and personal-agent Inbox review — source checkpoint 8421516

- **Root suite:** `pnpm test` — **520/520 passed**, including the native filesystem and Windows UI Automation release builds. The newly added review tests require an explicit decision, preserve the agent's original report and reviewer note, reject missing report text, keep rejected reports unverified, and fence the manual path away from ordinary, workspace-bound and specialist tasks.
- **Web suite:** `pnpm --dir web test` — **176/176 passed**. Coverage includes safe Activity descriptions and live announcements, project-context disclosure, and accessible report approve/decline actions.
- **Types/builds:** `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, and `pnpm --dir web run build` passed. Root build rebuilt both Rust native addons. The web build still warns that the main/editor and local speech/ONNX bundles exceed the current chunk advisory threshold; performance acceptance remains open.
- **Dependency audit and hygiene:** `pnpm audit --prod` and `pnpm --dir web audit --prod` found no known vulnerabilities. `git diff --check` and `node --check web/scripts/smoke-cdp.mjs` passed. The source checkpoint staged 23 named code/test files only; the staged credential-pattern scan found 0 matches. Runtime data, credentials, databases and modified/untracked evidence images were excluded.
- **Production browser verification:** `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` passed against the rebuilt UI/API. Direct CDP verified the seven Dots-inspired workspaces, project-scoped task/activity data and SSE, Home-to-task review, report text and explicit decision controls, approval persistence retaining report and reviewer note, completed Inbox card, accessible exact-task link, project instructions save/isolation and responsive navigation. The flow used local API fixtures and no model inference or specialist execution. It is not evidence of live Codex inference or autonomous browser task execution.
- **Codex App Server tests:** the root suite includes fake-transport exact-project A/B isolation, bounded JSON framing, hostile instruction handling, fixed read-only/no-network controls, rejection of unsupported tool/write activity, and explicit hash-bound patch review. Live account authorization/inference, Windows read isolation and active-turn recovery remain unverified.
- **Known smoke retries:** early reruns caught order/count assumptions in the smoke fixture after adding report approval. The sequence was corrected, then the final production-CDP run passed. No source runtime failure remains from those attempts.
- **Next acceptance step:** implement an authenticated project-scoped CDP browser task with safe persisted events and Activity SSE, then add its real local-fixture end-to-end gate. Keep REQ-038–042 and the overall release Partial.

## 2026-12-13 Phase 8 local browser read slice

- `pnpm test`: **523/523 passed**, including the native filesystem and Windows UI Automation release builds.
- `pnpm --dir web test`: **178/178 passed**.
- Focused actual-browser integration `pnpm exec tsx --test test/browser-task.test.ts`: **2/2 passed, 0 skipped**. The installed Chrome/Edge process opened an exact loopback fixture through the authenticated project task API and Harness, returned visible text through the local model adapter, blocked a POST and another loopback origin, and left no URL or page text in browser events or durable effect output.
- `pnpm typecheck`, `pnpm --dir web typecheck`, `pnpm build`, and `pnpm --dir web run build` passed. Root build compiled the native Rust addons. The web build completed with large asset warnings: C++ grammar 796.96 KB, speech output worker 1.85 MB and ONNX WASM 26.86 MB; these are performance work, not build failures.
- `pnpm audit --prod` and `pnpm --dir web audit --prod` reported no known vulnerabilities. `git diff --check` passed. `.data` credentials, databases and backup archives are ignored and were not staged.
- This browser test used a deterministic local provider adapter. It verifies the real browser/CDP and authenticated application backend path, not live production inference or the new Tasks UI click flow. The existing Dots workspace production-CDP evidence is separate and does not exercise this browser task feature.
- REQ-038–042 and the overall release remain Partial. The implementation currently allows one exact selected loopback origin and provides read-only page text. User-approved clicks/forms, network-level sandboxing, full error/recovery coverage and production UI acceptance remain open.
- The refreshed `.data/echa-backup-195e987.zip` reopened successfully after source `8d1107c` and records `7db6372`: 328 entries; SHA-256 `05de12121b69661403d6ee492ff1c2ee8094f03c242de03eab7b14932ae554fa`. Required master/pasted specifications were present; `.data`, credentials and database files were excluded. The older `.previous` archive remains due the prior automatic review block.

## 2026-12-13 Phase 8 approved browser form action — checkpoint 6ec0bba

- `pnpm test`: **525/525 passed**; includes native workspace and Windows UI Automation release builds.
- `pnpm --dir web test`: **178/178 passed**.
- `pnpm exec tsx --test test/browser-task.test.ts`: **4/4 actual installed-browser tests passed**. The tests covered the approved single POST, changed/hidden successful values, cross-origin/unapproved writes and a same-origin page-handler request while the reviewed value was being injected. An initial run found that race; the request fence was moved ahead of event dispatch and final reruns passed.
- Root/web typechecks and production builds passed. Production audits `pnpm audit --prod` and `pnpm --dir web audit --prod` found no known vulnerabilities. `git diff --check` and `node --check web/scripts/smoke-cdp.mjs` passed.
- `node web/scripts/smoke-cdp.mjs --production --browser-form-only` passed through the built Tasks UI, authenticated API, Harness, ToolRegistry/outbox, isolated Chrome and Activity. It confirmed exact form approval, one POST, blocked writes, safe activity/effect redaction and task navigation at desktop/mobile sizes. The adapter was deterministic; this was not production inference.
- Production web build retains large asset warnings for the editor/C++ grammar and local speech/ONNX assets; performance acceptance remains open. No external provider or local-model probe was run in this work unit.
- The verified source checkpoint is `6ec0bba`. The implementation-record checkpoint `c50db3f` is committed. Changed/untracked evidence screenshots were excluded from source commit. Two local archives remain; the older `.previous` was not removed. The primary recovery archive was refreshed and independently reopened after source 6ec0bba and records checkpoint dc597d0: 329 entries, SHA-256 11E0E03B57BEFFEDD8B24B432D0DB411B664056CA3D5BA8927077F8D42BB1C35. It contains all four master specs, both user-pasted sources, implementation records and browser source; checks found no disallowed secret/data paths.
- **Remaining browser gates:** cancellation, deadline timeout, redirect and non-2xx behavior, browser process disconnect, effect status after restart, no-replay through retry, other CDP domains, broader navigation and OS-level isolation are unverified. Keep REQ-038–042 Partial.

## 2026-12-13 Phase 8 uncertain browser-effect verification — source 3afe928

| Command | Result |
|---|---|
| pnpm exec tsx --test --test-concurrency=1 test/*.test.ts | 530/530 passed, zero failures/skips; includes native workspace and Windows UIA release-build tests. |
| pnpm --dir web test | 178/178 passed. |
| pnpm exec tsx --test --test-concurrency=1 test/browser-task.test.ts | 8/8 passed with installed Chrome/Edge and loopback fixtures, including cancellation, HTTP 302/500, timeout, real Harness process kill/restart, reconciliation and no-replay. |
| pnpm typecheck; pnpm --dir web typecheck | Passed. |
| pnpm build; pnpm --dir web run build | Passed. Web production output retains existing large speech/ONNX/editor bundle advisories; performance gates remain open. |
| pnpm audit --prod; pnpm --dir web audit --prod | No known vulnerabilities found. |
| node --check web/scripts/smoke-cdp.mjs; git diff --check | Passed. |
| ECHA_CDP_EVIDENCE_DIR=.data/echa-dots-fault-smoke node web/scripts/smoke-cdp.mjs --production --browser-form-only | Passed through built Tasks/API/Activity and real isolated CDP. It used a deterministic local adapter, did not make a production model inference, and verified 302 review, one POST per reviewed action, redaction, no same-task replay and mobile UI. |

The archive .data/echa-backup-195e987.zip predates source 3afe928; refresh it only after implementation records are checkpointed. Modified/untracked evidence screenshots are preserved and excluded from the source commit.

## 2026-12-13 Phase 8 observed DOM and request-provenance checkpoint

| Command | Result |
|---|---|
| `pnpm exec tsx --test --test-concurrency=1 test/*.test.ts` | 546/546 passed, zero failures/skips. Includes the same-ID stale-element recovery and scripted-Fetch approval-consumption regression. |
| `pnpm --dir web test` | 178/178 passed. |
| `pnpm exec tsx --test --test-concurrency=1 test/browser-observation.test.ts test/browser-task.test.ts test/cdp.test.ts` | 26/26 passed using installed Chrome/Edge and loopback fixtures, including cancellation, redirect/non-2xx uncertainty, timeout, process-crash/restart reconciliation, stale replacement/fresh review, and native form request provenance. |
| `pnpm typecheck`; `pnpm --dir web typecheck` | Passed. |
| `pnpm build`; `pnpm --dir web run build` | Passed, including native workspace filesystem and Windows UI Automation release builds. Vite still reports large chunks: main JS about 702 KB, C++ grammar about 797 KB, speech output worker about 1.85 MB, and ONNX WASM about 26.86 MB. Performance acceptance remains open. |
| `pnpm audit --prod`; `pnpm --dir web audit --prod` | No known vulnerabilities found. |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed. |
| `ECHA_CDP_EVIDENCE_DIR=.data/echa-dots-stale-smoke node web/scripts/smoke-cdp.mjs --production --browser-form-only` | Passed in the built Tasks/Activity/Inbox UI through authenticated API, Harness and isolated Chrome. Same-ID replacement made zero POSTs and required fresh review; a matching scripted Fetch could not consume approval; only the exact main-frame native form POST was accepted; redirect/uncertain recovery, redaction, no same-task retry and mobile action sizing passed. The adapter was deterministic test infrastructure, not production inference. |

The UI review against the user's Dots-inspired brief confirmed that Home, Activity, Tasks, Projects, Memory, Connected Apps and Inbox already exist as project-backed screens. Connected Apps currently manages project plugins; OAuth/external-service connectors are not configured. This is a scope review, not a claim that all connector requirements are complete. No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex-account or cloud-worker probe ran in this browser-only work unit.

The primary recovery archive was refreshed and independently reopened after source `8096eaa` and records checkpoint `311c999`: 332 entries, SHA-256 `77c5420c78cdae0b32e1f5b1c62fc5fa13cf792d5af240e44cfc7012618f3225`. Required specifications, both pasted sources and implementation records were present; secret/database/runtime paths were absent. Removal of the older `.previous` archive was blocked by automatic review, so both files remain and no alternate deletion path was used.

## 2026-12-13 Phase 8 reviewed link navigation — source a17cfc6

| Command or workflow | Result |
|---|---|
| pnpm test | **558/558 passed**, zero failures, cancellations, skips or todos. Includes actual installed-browser review/navigation, redirect and download fencing, stale anchor and no-replay behavior, plus the cancellation-before-request regression. |
| pnpm --dir web test | **179/179 passed**, zero failures or skips. |
| Focused stale-result and cancellation regressions | **2/2 passed**; the two new link-result parsing and pre-confirmation cancellation cases passed in browser-observation.test.ts and browser-task.test.ts. |
| pnpm typecheck; pnpm --dir web typecheck | Passed. |
| pnpm build; pnpm --dir web run build | Passed, including native filesystem and Windows UI Automation builds. Web bundler reports large assets: main JS 704.32 KB, C++ grammar 796.96 KB, speech output worker 1.85 MB and ONNX WASM 26.86 MB. Performance acceptance remains open. |
| pnpm audit --prod; pnpm --dir web audit --prod | Both passed with no known vulnerabilities. |
| node --check web/scripts/smoke-cdp.mjs; git diff --check | Passed. |
| Production direct-CDP --browser-link-only | Passed through the rebuilt Tasks and Activity UI, authenticated API, Harness and installed Chrome. Verified exact user-reviewed destination, main-frame request, same-origin page asset, no page click handler, blocked subsequent navigation, denied downloads, redacted task-linked Activity and mobile action sizing. The adapter was deterministic test infrastructure; this was not production model inference. Evidence was written under ignored .data/echa-browser-link-smoke-evidence. |
| Provider/infrastructure checks | None run for this browser work unit. No live Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account or cloud inference claim is made. |

The Phase 8 implementation was committed at a17cfc6 (feat: add reviewed same-origin browser navigation), with screenshots excluded. Review also corrected safe stale/policy result classification and durable uncertain outcome handling before this checkpoint. REQ-038–042 and the overall product remain Partial. The current browser fence is request-level CDP policy and does not provide OS network isolation. The primary recovery ZIP still represents source 8096eaa and records 311c999; two archive files remain because automatic review previously blocked removal of the older .previous copy. No alternate removal or replacement path was used.

## 2026-12-13 Dots-inspired Home background status — source 6d146f8

| Command or workflow | Result |
|---|---|
| `pnpm --dir web test` | **183/183 passed**, zero failures, cancellations or skips. Added real daemon-state, queue-count, stopped-worker, unavailable/retry and adaptive-query coverage. |
| `pnpm --dir web typecheck` | Passed. |
| `pnpm --dir web build` | Passed. Vite continues to warn about large chunks: main JS 706.50 KB, C++ grammar 796.96 KB, speech output worker 1.85 MB and ONNX WASM 26.86 MB. Performance acceptance remains open. |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed. |
| Production direct-CDP `--personal-workspace-only` | Passed against the built UI/API and installed browser. The status card label matched the authenticated daemon API; its Home manage action reached the real Personal Agents controls; Activity/task/review flow and 390 px status-action sizing passed. Local fixtures were used; no model inference or specialist execution was started. |
| Evidence | New screenshot: ignored `web/.data/echa-cdp-dots-background-status/dots-home-activity-first-cdp.png`. Existing changed/untracked `web/evidence/*.png` were excluded from the commit. |
| Provider probes | None in this work unit: do not infer current Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex-account or cloud-worker availability from the local browser smoke. |

Source checkpoint `6d146f8` contains only the seven reviewed source/test files. REQ-055 and REQ-066 remain Partial. Root tests were not rerun because no root implementation changed; their latest verified 558/558 result belongs to checkpoint `a17cfc6`.

## 2026-12-13 Home daemon status correction — source 938e303

| Command or workflow | Result |
|---|---|
| `pnpm --dir web test` | **185/185 passed**, zero failures, cancellations, skips or todos; includes explicit live-idle, active-task and enabled-without-live-worker labels. |
| `pnpm --dir web typecheck` | Passed. |
| `pnpm --dir web build` | Passed. Existing large assets remain: main JS 706.78 KB, C++ grammar 796.96 KB, speech output worker 1.85 MB and ONNX WASM 26.86 MB. |
| `node --check web/scripts/smoke-cdp.mjs`; `git diff --check` | Passed. |
| Production direct-CDP `--personal-workspace-only` | Passed against the installed Edge selected by the smoke script and the rebuilt UI/API. Home status matched the authenticated API; Home navigated to real Personal Agents controls; the full seven-screen workspace, project data, task/schedule interactions, 320/390 px navigation and rendered contrast checks passed. Deterministic fixture only; no inference. |
| Contrast oracle correction | First run failed because the test compared description text with its own transparent computed background. The oracle now compares against the opaque Home card surface. Rerun passed with both normal-text labels at or above 4.5:1. |
| Root tests and providers | Root source was unchanged; latest root evidence remains 558/558 at `a17cfc6`. No model/provider/cloud probe ran in this work unit. |
| Browser evidence | Follow-up captures were written under ignored `web/.data/echa-cdp-dots-home-followup`; modified/untracked `web/evidence/*.png` were excluded from the source checkpoint. |

Source checkpoint `938e303` contains the reviewed Home status semantics, contrast and browser assertions. REQ-055/066 and overall product acceptance remain Partial.

## 2026-12-13 Direct CDP capability negotiation — source 089106f

| Command or workflow | Result |
|---|---|
| `pnpm exec tsx --test --test-concurrency=1 test/cdp.test.ts` | **6/6 passed**, zero failures or skips. Covers accepted Chrome and Edge metadata, profile endpoint matching and canonicalization, invalid/unsupported versions, malformed and duplicate descriptors, missing required capabilities, no-connect-before-negotiation, unnegotiated command rejection, and installed Edge connection. |
| `pnpm test` | **562/562 passed**, zero failures, cancellations, skips or todos; includes existing installed-browser task/form/link recovery and the new capability negotiation tests. |
| `pnpm typecheck`; `pnpm build` | Passed. Native filesystem and Windows UI Automation release targets built. |
| `git diff --check` | Passed. |
| Live provider/service inference | None for this CDP work unit. The browser fixture is local and deterministic. |
| Compatibility policy | Only CDP protocol 1.3 is accepted. Metadata mismatch, malformed descriptors, duplicate capability names, absent required commands/events or an endpoint not matching the dedicated profile fails before WebSocket connection. Every later outgoing CDP command is checked against the descriptor. |

Source checkpoint `089106f` contains `src/cdp.ts` and `test/cdp.test.ts`. REQ-038/039 remain Partial; accessibility, screenshots, uploads/downloads, broader domain coverage and release acceptance are still open. Current web test evidence is 185/185 at source `938e303`.

## 2026-12-13 Phase 8 bounded accessibility read — source 7e22602

| Command or workflow | Result |
|---|---|
| `pnpm exec tsx --test --test-concurrency=3 --test-name-pattern="accessibility tree sanitizer|accessibility inspection fails closed|accessibility inspection forwards cancellation|local-only Harness opens one approved page|CDP negotiates|CDP fails closed|isolated browser navigates" test/browser-task.test.ts test/cdp.test.ts` | **7/7 passed**. Includes live installed Edge, real loopback page, authenticated Harness task route, model-facing tool result, value/ID omission, depth/node/JSON bounds, unsupported optional command refusal and abort propagation. The Harness provider was a deterministic test adapter, not production inference. |
| `pnpm test` | **565/565 passed**, zero failures, cancellations, skips or todos. |
| `pnpm --dir web test` | **185/185 passed**, zero failures, cancellations, skips or todos; includes safe task-linked accessibility-read Activity label/details. |
| `pnpm run typecheck`; `pnpm --dir web typecheck` | Both passed. |
| `pnpm run build`; `pnpm --dir web build` | Both passed; native filesystem and Windows UI Automation release targets built. Web build retains large-asset warnings: main app 707.26 KB, C++ grammar 796.96 KB, speech output worker 1.85 MB, ONNX WASM 26.86 MB. |
| Production direct-CDP `--browser-link-only` | Passed against the built UI/API and an installed browser. Verified the existing Tasks/Activity browser action path and redacted task-linked event. Deterministic fixture only; no inference. |
| Privacy regression | First actual AX-tree run exposed a form value repeated as a child `StaticText` name. Sanitizer now suppresses descendants of value-bearing controls. Rerun confirms control labels remain visible and text/password values, DOM IDs, AX IDs and raw protocol fields are absent from model tool output and effect storage. |
| Actual local inference | Loopback Ollama `127.0.0.1:11411` reported version `0.40.22` and advertised `qwen2.5:3b`. `pnpm run probe:browser-accessibility` sent a local-only ECHA task through the authenticated task API and direct Edge CDP; the actual model called `browser_readAccessibilityTree`, received the bounded summary with fixture heading and no field values/IDs, then called `task_recordCompletion` with evidence quoting the heading. Task reached `verifying`; `browser.accessibility-read` was recorded; the effect result was `{"redacted":true}`. This was one successful inference, not a model quality, latency or reliability benchmark. |
| Initial live-inference failure | The first run made a successful AX read, but the model added an invalid `claims` field to `task_recordCompletion`, so ECHA correctly rejected completion with `INVALID_TOOL_INPUT`. The probe task now requests evidence only and asserts the observed heading; the rerun passed. |
| Other providers | OmniRoute, FreeLLMAPI, OpenAI, Codex account/sandbox and cloud workers were not re-probed during this work unit. Do not infer their current availability from this Ollama result. |

Source checkpoints `7e22602`–`3d92f57` contain the CDP accessibility read tool, sanitizer, Harness and specialist policy, plan acceptance, safe Activity event mapping, tests and repeatable live-local inference probe. REQ-038–042 and REQ-066 remain Partial; screenshots, upload/download, frames/shadow/dialogs, OS-level network isolation, full assistive-technology/performance coverage and the overall release gate remain open.

## 2026-12-13 Dots Activity accuracy and readability — source ed16a2f

| Command or workflow | Result |
|---|---|
| pnpm --dir web exec tsx --test test/activity-center.test.ts | **2/2 passed**. Covers inbox rendering and open-task/open-assignment semantics across queued, running, waiting, verifying, recovering, blocked, paused and terminal states. |
| pnpm --dir web test | **186/186 passed**, zero failures, cancellations, skips or todos. |
| pnpm --dir web run typecheck; pnpm --dir web run build | Both passed. Existing Vite large-asset warnings remain: main bundle about 707.26 KB, C++ grammar 796.96 KB, speech-output worker 1.85 MB and ONNX WASM 26.86 MB. |
| node --check web/scripts/smoke-cdp.mjs; git diff --check | Passed. |
| Production direct-CDP --personal-workspace-only | Passed against the built UI/API, verifying Dots Home/Activity/Tasks/Projects/Memory/Connected Apps/Inbox, persisted activity/task routes, schedules, project scope and 320/390 px mobile navigation. The Activity open-work summary matched the project data. |
| Rendered Activity text contrast | **25** visible secondary text samples passed the 4.5:1 WCAG AA threshold; minimum measured ratio **5.82:1** against their rendered surfaces. |
| Model/provider inference | None during this UI work unit. The CDP flow used local fixtures and did not start specialist execution. |
| Root suite | Not rerun because only web presentation/tests/CDP assertions changed. Latest recorded root result is **565/565** at the accessibility checkpoint. |

ed16a2f contains only the Activity UI, styles, component test and CDP assertion updates. Existing modified/untracked web/evidence/*.png files were not staged.## 2026-12-13 Phase 8 screenshot capture and local vision

| Command or workflow | Result |
|---|---|
| pnpm test | **577/577 passed**, zero failures, cancellations, skips or todos; includes installed Edge/CDP screenshot and local screenshot-Harness cases plus the upload staging helper tests. |
| pnpm --dir web test | **186/186 passed**, zero failures, cancellations, skips or todos. |
| pnpm run typecheck; pnpm --dir web run typecheck | Passed. |
| pnpm run build; pnpm --dir web run build | Passed, including native workspace and Windows UIA builds. Existing large web chunks remain (main JS 710.17 KB; C++ grammar 796.96 KB; speech/ONNX assets are larger). |
| pnpm audit --prod; pnpm --dir web audit --prod | Both report no known vulnerabilities. |
| node --check web/scripts/smoke-cdp.mjs; git diff --check | Passed. |
| node web/scripts/smoke-cdp.mjs --production --browser-screenshot-only | Passed on installed Edge against the built Tasks UI, authenticated API, Harness, isolated browser and actual local Ollama vision inference. Default-off/one-run consent, sensitive-content disclosure, one bounded viewport image, in-memory handling, no cloud fallback, redacted Activity/effect, and human-review state were asserted. A purple-rectangle fixture was described as lower-centered. One workload only; not a quality benchmark. |
| Model adapters | Deterministic test adapters were used by unit tests. The production CDP screenshot run made actual local Ollama vision inference; do not conflate the two. |
| Known performance gap | Vite warns that the 710.17 KB main bundle and 796.96 KB C++ grammar chunk exceed 500 KB; voice/ONNX assets are also large. |

No dependency versions changed in this work unit. The full product remains partial; browser file transfer, broader observe-act-verify, OS isolation and release gates remain open.

## 2026-12-14 Phase 8 upload and Connected Apps verification

| Command or workflow | Result |
|---|---|
| pnpm test | **591/591 passed**, zero failures, cancellations, skips or todos. Includes authenticated browser-runtime status contract, exact CDP upload checks, and two installed Edge upload cases. |
| pnpm --dir web test | **192/192 passed**, zero failures, cancellations, skips or todos. Includes authenticated/cancellable browser status client and existing Tasks upload picker/one-time consent coverage. |
| pnpm run build | Passed; native workspace filesystem and Windows UIA worker plus root TypeScript build completed. |
| pnpm --dir web run build | Passed. Existing large-bundle warnings remain: speech output worker 1.85 MB, ONNX WASM 26.86 MB, C++ grammar 796.96 KB and main bundle 722.16 KB. |
| Production direct CDP --personal-workspace-only | Passed against built UI/API and installed Edge. Verified seven data-backed Dots-inspired screens, actual Connected Apps browser availability, task-only/loopback/session boundaries, a 320px layout and the Open Tasks route. Deterministic local API fixtures were used; no model inference was started. |
| Actual upload transport | Root suite verified exact binary PDF upload once in installed Edge; a page-script same-name/same-size replacement was refused before POST. Model payload and durable activity did not contain the file name or sentinel bytes. A deterministic test adapter asserted model-context exclusion; this is not production inference. |
| git diff --check | Passed. |
| Provider inference | None during this work unit. Ollama, OmniRoute, FreeLLMAPI, OpenAI and Codex status were not re-probed. |

First direct-CDP attempt stopped at the mobile navigation because the test setup had not opened the More panel. The smoke flow now opens the mobile workspace list and returns to Projects after checking the Connected Apps route; the complete rerun passed. ECHA remains partial and does not satisfy the 104 requirements or 19 release phases.## 2026-12-14 Phase 8 bounded browser download

| Command or workflow | Result |
|---|---|
| pnpm test | **602/602 passed**, zero failures, cancellations, skips or todos. Includes installed Chrome/Edge download success, response overrun, declared-length truncation and mid-stream cancellation/no replay. |
| pnpm --dir web test | **195/195 passed**, zero failures, cancellations, skips or todos. |
| pnpm typecheck; pnpm --dir web typecheck | Both passed. |
| pnpm build; pnpm --dir web build | Both passed, including native Windows UI Automation/workspace release targets. Web build warns about main app 733.71 KB, C++ grammar 796.96 KB, speech worker 1.85 MB and ONNX WASM 26.86 MB. |
| pnpm audit --prod; pnpm --dir web audit --prod | Both reported no known vulnerabilities. |
| Focused staging/vault/API tests | pnpm exec tsx --test test/browser-download.test.ts: **7/7 passed**. |
| Focused installed-browser checks | pnpm exec tsx --test --test-name-pattern "installed browser streams one reviewed bounded file|over-limit response at the reviewed byte cap|truncated response whose PDF prefix|cancelling during an installed-browser download stream" test/browser-task.test.ts: **4/4 passed** on installed Edge/Chrome. |
| Browser observation regression | pnpm exec tsx --test test/browser-observation.test.ts: **28/28 passed** after updating the expected sanitized download-name field. |
| Production direct CDP | node web/scripts/smoke-cdp.mjs --production --browser-download-only passed with the built app and installed Chrome: exact link review, one-time approval, task-linked redacted Activity, model-context privacy, mobile control size, authenticated one-use handoff and byte-identical user save. Provider adapter was deterministic test infrastructure; no production inference is claimed. |
| Source and security checks | git diff --check; node --check web/scripts/smoke-cdp.mjs; root and web production audits all passed. .env* and .data/ are ignored and excluded from the source commit. |

The feature uses response streaming from the negotiated Fetch/IO CDP surface documented by [Chrome DevTools Protocol Fetch](https://chromedevtools.github.io/devtools-protocol/tot/Fetch/#method-takeResponseBodyAsStream), [IO.read](https://chromedevtools.github.io/devtools-protocol/tot/IO/#method-read), and [IO.close](https://chromedevtools.github.io/devtools-protocol/tot/IO/#method-close). A deterministic model adapter verifies privacy boundaries only; it does not count as production inference.

Source checkpoint: 1b69e42. All REQ-038–042 remain Partial, and overall acceptance remains incomplete.

## 2026-12-14 Phase 8 Inbox clarification verification

| Check | Result |
|---|---|
| Root full suite | pnpm test: 605/605 passed, zero failures/cancellations/skips/todos. |
| Web full suite | pnpm --dir web test: 197/197 passed, zero failures/cancellations/skips/todos. |
| Focused backend clarification checks | test/task-questions.test.ts: 3/3 passed, including task waiting/answer context, dismiss/replay, and schema 52 to 53 migration. Run after explicit project_id duplicate-lookup hardening. |
| Typecheck/build | Root typecheck and pnpm build passed after final hardening. Web typecheck and production build passed. Vite warns about the 740.68 KB main app chunk and 796.96 KB C++ grammar chunk. |
| Direct CDP | Production built UI/API Inbox clarification flow passed at desktop and 390 px: question persisted, answer saved, task queued without automatic execution, separate Continue resumed only the exact task, answer context reached only that task, and independent review remained required. A deterministic local adapter was used; this is not production model inference. |
| Source checks | node --check web/scripts/smoke-cdp.mjs and git diff --check passed. Credential-pattern scan found zero matches; .env* and .data are ignored. |
| Provider verification | None in this work unit. Do not treat the deterministic adapter as verified production inference. |

## 2026-12-14 REQ-072 project conversation and artifact browsing

| Check | Result |
|---|---|
| Focused web tests | `pnpm --dir web exec tsx --test test/projects-workspace.test.ts test/query.test.ts`: 27/27 passed, zero failures/cancellations/skips/todos. |
| Full web suite | `pnpm --dir web test`: 200/200 passed, zero failures/cancellations/skips/todos. |
| Typecheck and build | `pnpm --dir web run typecheck` passed. `pnpm --dir web run build` passed; Vite reports the existing 746.10 KB main app chunk and 796.96 KB C++ grammar chunk above its 500 KB advisory threshold. |
| Browser smoke syntax and source diff | `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. |
| Built application / direct CDP | `node web/scripts/smoke-cdp.mjs --production --project-contents-only` passed on installed Microsoft Edge with isolated temporary SQLite state. It created two projects and two documents, verified no cross-project metadata/body leakage, opened the older non-first artifact and exact conversation, and checked stacked 390px panels with 54px row targets and no horizontal overflow. No model inference was used. Evidence is under ignored `.data/echa-project-contents-cdp-final/`. |
| Source review and credential scan | Read-only independent review found no remaining data-scope or accessibility issue after the mount-selection repair. The staged eight-file source diff passed `git diff --cached --check`; credential-pattern scan found zero matches. Commit: `e45a659`. Existing evidence PNG changes remain unstaged. |
| Root/provider scope | Root source was unchanged, so the latest root result remains 605/605 at `c612b24`; no root suite rerun is claimed. No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account, cloud or worker probe ran. The project flow used no provider adapter and no inference. |

This verifies only the selected-project conversation/artifact browsing slice of REQ-072. Indexed-source listing, full project files/agents, restart-wide project acceptance, complete accessibility/performance gates and the DELIVERABLE release contract remain open.

## 2026-12-14 REQ-037 / REQ-072 indexed-source browsing

| Check | Result |
|---|---|
| Focused backend tests | `pnpm exec tsx --test test/knowledge.test.ts test/task-contracts-knowledge.test.ts`: **14/14 passed**. Includes authenticated/no-store collection listing, exact metadata fields, project A/B isolation, missing-project behavior, 100-row cap/truncation, drive-relative/control-character path filtering, stale index metadata and exact-hash source rejection. |
| Full root suite | `pnpm test`: **606/606 passed**, zero failures/cancellations/skips/todos. |
| Full web suite | `pnpm --dir web test`: **204/204 passed**, zero failures/cancellations/skips/todos. |
| Typechecks/builds | Root `pnpm run typecheck` and `pnpm run build` passed. Web `pnpm --dir web run typecheck` and `pnpm --dir web run build` passed. Vite retains a 750.24 KB main app chunk, a 796.96 KB C++ grammar chunk, a 1.85 MB speech worker and 26.86 MB ONNX WASM; performance acceptance remains open. |
| Production dependency audits | `pnpm audit --prod` and `pnpm --dir web audit --prod` reported no known vulnerabilities. |
| Direct-CDP application flow | `node web/scripts/smoke-cdp.mjs --production --project-contents-only` passed on installed Microsoft Edge against the built app and isolated local API/SQLite state. It verified project A/B source isolation, metadata-only rows, exact-hash preview, keyboard focus into the preview and stale-source notice, exact artifact navigation, and all three panels stacked at 390px without horizontal overflow. The flow used no model inference. |
| Source checks | `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. No credentials were added; user screenshot evidence remains excluded from the source checkpoint. |
| Provider boundary | No provider, gateway, cloud or worker status probe ran. Direct-CDP used local test data and is not production inference evidence. |

This advances only the indexed-source browsing slice of REQ-037/066/072. Semantic retrieval, source monitoring, full project files/agents, full accessibility/performance acceptance and the DELIVERABLE release contract remain open.


## 2026-12-14 REQ-037 / REQ-072 focus regression follow-up

| Check | Result |
|---|---|
| Initial production browser attempts | Exposed two focus timing failures in the handoff from Projects to source preview/stale-source notice. These were recorded as failures and repaired; neither is counted as a passing run. |
| Web regressions after repair | pnpm --dir web test: 204/204 passed; web typecheck and production build passed. |
| Final installed-browser run | node web/scripts/smoke-cdp.mjs --production --project-contents-only passed on Microsoft Edge, including exact source preview, post-commit focus, close-to-search return, stale-source alert, project A/B isolation, exact artifact navigation, and 390px layout. No inference. |
| Root regressions | pnpm test: 606/606 passed, including actual installed-browser security/recovery tests. Root typecheck/build passed. |
| Dependency audits | Root and web pnpm audit --prod: no known vulnerabilities. |

The focus failure was a UI timing defect, not a provider/inference failure. The final evidence supersedes the earlier failed browser attempts.

## 2026-12-14 Phase 8 / REQ-066, REQ-074 integrated Dots journey

| Check | Result |
|---|---|
| Root suite | `pnpm test`: **612/612 passed**, zero failures, cancellations, skips or todos. Includes the native workspace and Windows UIA builds and installed-browser security/recovery tests. |
| Web suite | `pnpm --dir web test`: **205/205 passed**, zero failures, cancellations, skips or todos. |
| Web typecheck and production build | `pnpm --dir web run typecheck` and `pnpm --dir web build` passed. Existing Vite advisory remains: app 751.50 KB, C++ grammar 796.96 KB, speech output worker 1.85 MB and ONNX WASM 26.86 MB. |
| Production browser journey | `node web/scripts/smoke-cdp.mjs --production --dots-agent-journey-only` passed against built UI/API and isolated SQLite using an installed Chromium browser and direct CDP. It selected the local test model in Chat; created a task through Home; found its persisted task event in Activity; opened the same record in Tasks; ran it from the Tasks control; saved its clarification answer in Inbox; and explicitly continued the exact task to independent review. No browser runtime errors; Inbox fit at 390px. |
| Adapter boundary | The local loopback adapter asserted the requested local test model, non-streaming tool-call request shape, two-turn limit, no pre-answer leakage and exact answer context only on continuation. This is Harness/UI/API integration evidence, not production inference. |
| Source checks | `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. The generated mobile screenshot is under ignored `.data/echa-dots-agent-journey-20261214/`. |
| Checkpoint and preservation | Smoke change committed as `030792b`. Pre-existing modified/untracked `web/evidence/*.png` files were not staged. No provider or credential probe ran. |

The test demonstrates one integrated task journey only. It does not complete REQ-066/074, production model quality, or the DELIVERABLE release scenarios.

## 2026-12-14 Phase 8 / REQ-041 open-shadow observation

| Check | Result |
|---|---|
| Full root regression suite | `pnpm test`: **617/617 passed**, including native workspace/Windows UIA builds and installed-browser coverage. This run preceded the final review-driven stale-handle cleanup. |
| Post-repair focused browser tests | `pnpm exec tsx --test --test-name-pattern="shadow" test/browser-observation.test.ts test/browser-task.test.ts`: **4/4 passed** after the cleanup repair. This includes fake-CDP bounds/selector/action-isolation tests plus actual installed Microsoft Edge nested-root, closed-root, value-redaction, replacement, same-document navigation and stale-handle disposal checks. |
| Harness integration | `local Harness routes open-shadow inspection through two read-only tools with redacted persistence` passed against the built local UI/API path using a deterministic model adapter. Adapter evidence is not production inference. |
| Root typecheck/build | `pnpm run typecheck` and `pnpm run build` passed after the final source repair; native workspace and Windows UIA targets built. |
| Web regression/typecheck/build | `pnpm --dir web test`: **205/205 passed**; `pnpm --dir web run typecheck` and `pnpm --dir web run build` passed. Existing Vite asset-size advisories remain; performance acceptance is open. |
| Diff/secret scope | `git diff --check` and staged `git diff --cached --check` passed. Only explicit browser source, tests and UI activity copy were staged; pre-existing evidence PNGs stayed out of Git. |
| Live providers | No Ollama, OmniRoute, FreeLLMAPI, OpenAI, Codex account or cloud-worker probe ran. The Harness model was a deterministic local test adapter; this work provides no production-inference evidence. |

This completes only a bounded open-shadow observation slice of REQ-041. JavaScript dialogs, browser crash/disconnect recovery, broader observe-act-verify, OS network isolation and the DELIVERABLE release gate remain open.

## 2026-12-14 Phase 8 / REQ-041 dialog recovery verification

| Check | Result |
|---|---|
| Root suite | `pnpm test`: **622/622 passed**, 0 failures/cancellations/skips/todos; includes native workspace and Windows UIA builds plus installed-browser browser-task/CDP coverage. |
| Web suite | `pnpm --dir web test`: **205/205 passed**, 0 failures/cancellations/skips/todos. |
| Focused beforeunload | `pnpm exec tsx --test --test-name-pattern=beforeunload test/cdp.test.ts`: **1/1 passed** on installed Edge; unsafe navigation was canceled and only `beforeunload`/`dismissed` was surfaced. |
| Typechecks | `pnpm run typecheck` and `pnpm --dir web run typecheck`: passed. |
| Builds | `pnpm run build` and `pnpm --dir web run build`: passed, including native workspace and Windows UIA. Vite continues to report large app/grammar/speech/WASM assets; performance acceptance remains open. |
| Dependency checks | `pnpm audit --prod` and `pnpm --dir web audit --prod`: no known vulnerabilities. |
| Browser evidence | Installed Edge tests verify initial-load alert, confirm=false, prompt=null, beforeunload cancellation, async Harness abort/no later read effect, safe unknown-type mapping, failed-dismissal cleanup and nested same-origin frame recovery. Deterministic Harness adapter coverage is not production inference. |
| Providers and source scope | No provider/credential endpoint was probed. `git diff --check` passed. Existing modified/untracked `web/evidence/*.png` files remain outside the source checkpoint. |

This is a verified Phase 8 slice only. It does not complete REQ-038–042 or the DELIVERABLE release gates.

## 2026-12-14 recovered REQ-041 and Developer visit-scope verification

- Root sequential suite: `pnpm exec tsx --test --test-concurrency=1 test/*.test.ts` — **628/628 passed**, 0 failures/cancellations/skips/todos. It includes the new installed-browser transport-loss recovery coverage.
- Web suite: `pnpm --dir web test` — **216/216 passed**. The three project-scope tests verify that A→B→A and disconnect/reconnect invalidate callbacks from an earlier visit, while reselecting the same project preserves valid work.
- Root and web typechecks passed. Root and web production builds passed; the root build produced native workspace and Windows UIA workers. Vite warns about a 775.46 KB main bundle, a 796.96 KB C++ grammar chunk, a 1.85 MB speech worker and 26.86 MB ONNX WASM; target-device performance acceptance remains open.
- `pnpm audit --prod` and `pnpm --dir web audit --prod` both reported no known vulnerabilities. `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed.
- Installed Edge production direct-CDP `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` passed the Dots-inspired workspace journey, persisted Activity pagination, Developer actions, and a real A→B→A regression. A second actual `/terminal/run` response was held after the local API returned it; after switching A→B→A, releasing it did not restore terminal output or the old approval. No model inference ran.
- The first smoke attempt failed because the return-to-A wait accepted a transient controlled-select DOM value before React had rendered the project. The smoke was tightened to wait for the rendered project heading, then the full run passed. Product behavior was not altered in response to this smoke-wait issue.
- No live model/provider, credential, Codex account, or cloud-worker probe ran. Deterministic test adapters and UI integration are not production inference evidence. Existing evidence PNGs remain preserved and excluded from source staging.
- The recovered source checkpoint is `087889c` (`feat: recover browser disconnect and developer workspace`). Two archives remain in `.data`; a prior automatic review blocked removal of `.previous`, and no alternate deletion route was used.

## 2026-12-14 Phase 8 REQ-042 endpoint hardening

- `pnpm exec tsx --test --test-concurrency=1 test/*.test.ts`: **632/632 passed** before adding the final Windows socket-binding assertion. All existing full-suite tests, including the stricter parser/fetch cases, passed.
- `pnpm exec tsx --test test/cdp.test.ts`: **16/16 passed** after the final test addition. This includes strict ActivePort parsing and attachment, malformed and mismatched profile files, invalid WebSocket URLs, redirect and MIME refusal, actual installed Edge CDP launch/navigation, and a Windows `netstat` check proving the live debugging listener is on loopback only.
- `pnpm run build` passed after the CDP implementation. `pnpm --dir web test` passed **216/216**; web production build and typecheck remain passed from the immediately preceding verified checkpoint because this work unit did not change web source.
- Production Edge direct-CDP `--production --personal-workspace-only` passed against the rebuilt backend and built UI, including Activity pagination, Connected Apps runtime status, Developer task flow and the delayed A→B→A response regression. No model inference ran.
- Source checkpoint: `79a32faa06cee1c6b55990f75f86c912c311e1e5` (`fix(cdp): validate isolated browser endpoints strictly`). REQ-042 remains Partial: installed debug transport is verified loopback-only and profile-bound, but broader OS-level browser network egress/profile isolation remains an open security gate. The full root suite was not rerun after the last isolated Windows listener test; focused CDP verification passed after it.

## 2026-12-14 Phase 8 / REQ-066 + REQ-074 — Activity history verification

- `pnpm test`: **624/624 passed**; 0 failures, cancellations, skips or todos. This includes the new authenticated event-history route test for ordering, strict cursor boundaries, `hasMore`/`nextCursor`, project isolation, invalid and duplicate parameters, missing projects and OpenAPI response validation.
- `pnpm --dir web test`: **208/208 passed**; includes URL encoding/auth/cancellation, infinite-query project isolation and malformed scope rejection, and accessible Activity state/order/deduplication tests.
- `pnpm run typecheck` and `pnpm --dir web run typecheck`: passed.
- `pnpm run build` and `pnpm --dir web run build`: passed; root build included native workspace and Windows UIA builds. Vite advisories remain for the 756.94 KB main JS, 796.96 KB C++ grammar, 1.85 MB speech output worker and 26.86 MB ONNX WASM asset.
- `pnpm audit --prod` and `pnpm --dir web audit --prod`: no known vulnerabilities.
- `node --check web/scripts/smoke-cdp.mjs` and `git diff --check`: passed.
- Installed Edge production direct-CDP `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only`: passed the seven-workspace journey and Activity pagination. Against real isolated ECHA storage/API/SSE, it seeded a marker outside the recent 100 events, walked two exclusive cursors, injected and recovered one history 503, confirmed a live task stayed at the top, asserted strict descending unique UI sequence rows, and verified the older-page control at 390px (44px minimum, no overflow). The only synthetic behavior was the test-only injected 503 and local inference adapter; no model inference occurred.
- Two earlier smoke assertions were corrected before the passing run: task-created event identity is `payload.id`; mobile target sizing is checked while an older page remains available. These did not require a production code workaround.
- Security review before the source commit: staged credential-pattern scan **0 candidates**, sensitive-filename scan **0 candidates**, staged diff check passed.
- No live provider or cloud inference was probed. Do not classify the deterministic test adapter as provider evidence.
- Source checkpoint: `468db5084667709e2068df74e080c90c9e58120a` (`feat(activity): page project event history`). Existing evidence screenshots remain outside the commit.

## 2026-12-14 recovered Phase 8 / REQ-041 and Developer workspace verification

- Sequential root regression: `pnpm exec tsx --test --test-concurrency=1 test/*.test.ts` — **628/628 passed**, 0 failures, cancellations, skips or todos. This includes CDP one-shot remote-close notification, exact target/session crash correlation, real installed-browser disconnect, owning-task-only interruption, process cleanup, pre/post-dispatch uncertainty and no-replay checks.
- Concurrency note: the earlier standard `pnpm test` run at concurrency 4 failed two installed-browser timing tests; those tests passed in standalone runs and the full sequential suite passed. Do not hide the parallel-run failure; repeat at a later checkpoint after the next browser changes.
- Web regression: `pnpm --dir web test` — **213/213 passed**, including Developer accessibility/status/activity tests.
- Typechecks: `pnpm run typecheck` and `pnpm --dir web run typecheck` passed.
- Builds: `pnpm run build` and `pnpm --dir web run build` passed. Root build produced the native workspace and Windows UI Automation workers. Vite still warns about large assets, including the 774.54 KB main app bundle, 796.96 KB C++ grammar, 1.85 MB speech output worker and 26.86 MB ONNX WASM; performance acceptance remains open.
- Production browser: `node web/scripts/smoke-cdp.mjs --production --personal-workspace-only` passed in installed Edge through direct CDP. It verified real project Activity history/pagination and the seven Dots-inspired workspace journey, plus Developer task routing, distinct Codex status and no-task probe, real bounded Node version output, one-use Git log approval, and a real project switch. The previous project’s output, approval and task were absent in the new project, and the original API task remained intact. Mobile checks passed at 320px/390px as covered by the smoke. No model inference ran.
- Static checks: `node --check web/scripts/smoke-cdp.mjs` and `git diff --check` passed. Production smoke screenshots were written under ignored `.data/echa-developer-workspace-cdp-20261214`, not into `web/evidence`.
- Production dependency audits: `pnpm audit --prod` and `pnpm --dir web audit --prod` both reported no known vulnerabilities.
- No live provider, credential, Codex account or cloud worker probe ran. UI smoke and adapter checks are not production inference evidence.
- No source checkpoint has been created yet for this recovered work. Existing modified/untracked `web/evidence/*.png` files remain preserved and must remain excluded from staging.
# 2026-12-15 Phase 15 REQ-071 task workspace files

- `pnpm exec tsx --test --test-concurrency=1 test/*.test.ts` passed 634/634 with no skipped tests. Root typecheck and build passed, including the native filesystem and Windows UI Automation workers.
- `pnpm --dir web test` passed 218/218. Web typecheck and production build passed. Both production audits reported no known vulnerabilities after overriding Monaco's transitive DOMPurify to 3.5.1. The web workspace explicitly declines the ONNX download and protobuf version warning install scripts. Frozen install passed on Windows.
- Production installed Edge direct CDP `--developer-files-only` passed task-bound file listing, content search, lazy Monaco editing, exact proposal review, approval and actual file replacement, private file exclusion, root path privacy and 390px layout. This run used a deterministic local test adapter and provides no production inference evidence.
- The production build retains size advisories, including the lazy 2.87 MB Monaco chunk. Target device performance and full REQ-071 acceptance remain open. No production model inference was run in this unit.

## 2026-12-15 REQ-071 comparison — web typecheck, 218/218 web tests, production build and installed Edge direct CDP passed. The smoke checks completed Monaco diff, saved and draft contents, selected mode, return to editing and approved file replacement with a deterministic adapter. An initial browser run caught disposal during worker synchronization. Cleanup now waits for calculation or a bounded timeout. Production inference was not run.

## 2026-12-15 REQ-071 Git comparison — Root typecheck/build and focused workspace API tests 2/2 passed. Web typecheck, 218/218 tests and production build passed. Installed Edge direct CDP compared a real committed Git blob with the saved file, then returned to the draft and approved its replacement. The task used a deterministic local adapter. Tests cover private committed content, untracked files, traversal and project isolation.

## 2026-12-15 REQ-071 editor diagnostics — Web typecheck, build, 218/218 tests and production audit passed. Installed Edge direct CDP verified invalid TypeScript diagnostics, editing, comparison and approved file replacement using a deterministic adapter. Monaco 0.58 produced unknown-service runtime errors, so the editor is pinned to 0.52.2 and the browser check was repeated successfully. The lazy editor remains 2.29 MB before compression. No production inference was run.

## 2026-12-15 REQ-071 source validation — Root sequential 638/638 and web 218/218 passed. Root and web typechecks/builds, production audits and focused validation/specialist 8/8 passed. Installed Edge production CDP checked a real cross-file TypeScript diagnostic and opened its file in Monaco using a deterministic task adapter. The scoped agent tool, authentication, project isolation, private-file filtering and cancellation were checked. An earlier 637-test run exposed a flaky serialized-packet substring assertion; it now checks claim values directly. No production inference was used for this browser run.

## 2026-12-15 REQ-071 live inference — Installed Edge production CDP passed a real local-only Ollama qwen2.5:3b task. Durable tool effects show workspace.readText and workspace.validateSources succeeded, and the actual validation result contained TS2322 for src/check.ts. The task reached independent verification. This verifies one bounded model task, not general coding quality or a full build.

## 2026-12-15 REQ-071 in-memory build — Root sequential 639/639, web 218/218, both typechecks/builds and production audits passed. Focused tests verified emitted output hashes, invalid-source refusal, no workspace writes, API and tool scoping. Installed Edge production CDP verified the build UI against actual saved TypeScript. The browser task used a deterministic adapter.

## 2026-12-15 REQ-071 isolated Node tests — Root sequential 640/640 passed with ECHA_TEST_DOCKER=1, web 218/218 passed, and both typechecks/builds passed. A real Docker integration test ran passing and failing Node tests without host writes or private files. Installed Edge production CDP ran a real isolated test through the UI using a deterministic task adapter. The initial browser run used stale compiled API output, and the Windows build exposed a locked native addon. The build now skips copying an identical addon and passed on retry.
## 2026-12-15 REQ-071 source-bound verification

- Root sequential 641/641 passed with ECHA_TEST_DOCKER=1. Web 218/218 passed. Both typechecks and production builds passed.
- Focused tests exercised actual TypeScript emission and Docker tests, rejected stale source evidence, then completed the task after the exact tested content was restored. Authenticated history reports source changes and added files.
- Installed Edge production direct-CDP verified current and stale evidence in the Developer UI using a deterministic task adapter. This run provides no model-inference evidence.
- Evidence stores bounded metadata and fingerprints only. Verification with explicit build/test evidence rechecks both source snapshots and existing read claims. Other task verification paths retain their existing behavior. General project build scripts, dependency execution and full engineering acceptance remain open.
## 2026-12-15 REQ-071 TypeScript tests and repository context

- The pinned Node container runs JavaScript and TypeScript tests, including transformed TypeScript syntax. Direct Node imports are required. No package scripts or dependency installation run.
- Root sequential 642/642 passed with Docker enabled before the repository-context addition. Web 218/218 passed. Both typechecks and production builds passed. Focused Git context 1/1 passed after the addition.
- Installed Edge production CDP verified mixed JS/TS tests and the real local branch and commit. The task used a deterministic adapter. The first browser run exposed a selector collision in the smoke check after adding the workspace header. The header received its own class and the rebuilt application passed on retry.
- Node's documented TypeScript transformation limitations apply. Full project scripts, external dependencies and full engineering acceptance remain open.
## 2026-12-15 REQ-071 reviewed file checkpoints

- Root sequential 643/643 passed with Docker enabled. Web 218/218 passed. Root and web typechecks and builds passed.
- The authenticated checkpoint API lists applied task patches and creates a new reviewable restoration only if the current file still matches the applied hash. Focused API tests verified authentication, project isolation, conflict rejection, approval before write and exact restoration.
- Installed Edge production CDP verified checkpoint review, approval and restored content. The test used a deterministic task adapter. Browser smoke initially looked for the wrong review panel and raced an existing approval button; both checks were corrected and passed.
- This is a per-file restoration workflow. Whole-workspace checkpoints and generalized execution remain open.

## 2026-12-15 REQ-071 saved previews and follow-ups

- Root sequential 644/644 passed with Docker enabled. Web 218/218, both typechecks and production builds passed.
- Focused API tests covered preview authentication, path restrictions, one-use sandbox policy, follow-up state restrictions, project isolation and idempotency.
- Installed Edge production direct-CDP verified the saved HTML preview has an opaque origin and a follow-up can be queued. The task used a deterministic adapter. No production inference was exercised in this browser run.
- Preview supports bounded self-contained HTML only. General project execution and full engineering acceptance remain open.
## 2026-12-15 REQ-071/076 execution context and follow-up privacy

- Root sequential 646/646 passed with Docker enabled. The host-information test passed separately after the suite started. Focused follow-up privacy and Codex transport tests passed.
- Web 218/218, both typechecks and production builds passed. Installed Edge production direct-CDP verified the local host and exact working directory, relative file listings and the Developer workflow using a deterministic task adapter.
- The first browser check expected the absolute root to remain hidden everywhere. It was updated to check relative file listings separately from the explicitly authorized working-directory display. The rebuilt application passed on retry.
- The local host description does not establish remote execution or the full Phase 16 acceptance gate.
## 2026-12-15 REQ-076 execution timeline

Root sequential 648/648 passed with Docker enabled. Web 219/219 passed. Both typechecks and production builds passed. Focused tests verified persisted execution metadata after reopening SQLite and rejected mismatched workspace identities. Installed Edge production CDP verified the timeline with a deterministic task adapter.
## 2026-12-15 REQ-078 remote text workers

- Root sequential 652/652 passed with Docker enabled, web 219/219 passed, both typechecks and production builds passed.
- Focused remote tests 4/4 passed after final hardening. They include a real loopback HTTP worker, project isolation, credential separation, exclusive leases, expiry, revocation, explicit retry and schema-53 migration with restart recovery.
- Installed Edge production CDP verified worker registration and job queueing in Developer. This is local application evidence. No external host or TLS deployment was exercised.
- The full root run preceded the final input filtering, constant-time lease comparison and active-job limits. Focused tests and root typecheck/build passed after those changes.
## 2026-12-15 REQ-078 capacity and TLS

- Root sequential 656/656 passed with Docker and OpenSSL enabled. Web 219/219, both typechecks and production builds passed.
- Focused 8/8 tests passed after a whitespace correction in the reference summarizer. A real certificate-verified local HTTPS connection ran a worker job and rejected owner routes. Migration and incompatible-worker tests passed.
- Installed Edge production CDP passed for worker registration and queueing. No external host, public certificate or cloud deployment was used.

## 2026-12-15 REQ-079 environment capability selection

Root sequential 658/658 passed with Docker and OpenSSL enabled. Web 219/219, root/web typechecks and builds, and installed Edge production CDP passed. Focused selector and browser API tests passed after a test expectation correction. Browser smoke used a deterministic task adapter.


## 2026-12-15 REQ-102 Windows package

The full Windows release build succeeded with 10,279 inventoried files. Installed the actual package and verified runtime health, built web assets, authentication and SQLite API. Installer fixtures passed install, idempotence, upgrade, status, rollback, tamper and unlisted-file rejection, and incompatible-schema rejection using PowerShell 7 and Windows PowerShell. The original installer was slow and File.Replace required NullString; both were corrected and retested.


## 2026-12-15 packaged database recovery

Installer fixtures passed backup, restore, duplicate destination rejection and schema guard. A rebuilt Windows package installed and passed installed-server smoke and a real SQLite backup/restore round trip. The first fixture used an invalid package.json and left an open test database on failure; corrected both and reran successfully.


## 2026-12-15 release dependency inventories

Built a 10,285-file package with five inventoried SBOMs. Checked server 80, web 220, UIA 23 and workspace filesystem 44 dependency components. Two focused Cargo inventory tests passed. The first build omitted the web inventory because the workspace filter did not match; using the web directory fixed it and the rebuilt package passed inventory checks.


## 2026-12-15 release acceptance inventory

The verifier checked all 10,285 files in the Windows candidate and all five SBOMs. A focused test verified tampering rejection and the incomplete-release decision.


## 2026-12-15 REQ-082 injection boundaries

Root sequential 665/665 passed with Docker and OpenSSL enabled. Focused harness/MCP/injection 39/39 and TypeScript typecheck passed. The first full run found an error classification regression; the specialist check was restored before the advertised-tool check and the full rerun passed.


## 2026-12-15 REQ-083 secret handling

Root sequential 668/668 passed with Docker and OpenSSL enabled. Focused redaction, tool and injection tests passed, and root typecheck passed. Windows installer fixture verified token rotation without exposing values.


## 2026-12-15 REQ-084 project privacy

Root and web typechecks passed. Focused privacy, memory and retention tests passed 13/13. Migration and artifact tests passed in a separate 21/21 focused run. Production web build and direct-CDP privacy save and mobile layout checks passed. The full sequential root run was stopped after repeated installed-browser failures and a hung browser-test child. An isolated CDP test reproduced BROWSER_PROCESS_TERMINATION_FAILED. Full regression remains unverified.


## 2026-12-15 Windows CDP cleanup investigation

The isolated navigation test passed after a Windows process-exit check was added. A broader 16-test CDP run passed 15 and timed out one transport-close test. Locked profile cleanup now retries after matching the exact browser executable and dedicated profile, with a bounded Windows helper. Two installed-browser checks passed in the final focused run. The complete browser and root suites remain unverified under current host load. No user browser sessions were terminated.


## 2026-12-15 REQ-084 cloud disclosure

Session and project cloud enablement show the context disclosure and require explicit confirmation. Web typecheck, disclosure rendering test, production build and Codex availability CDP flow passed. The CDP flow used no model inference. Telemetry opt-in and broader export/deletion acceptance remain open.


## 2026-12-15 privacy, memory and diagnostics checkpoint

Focused privacy, export, correction and diagnostics tests passed 22/22, followed by 7/7 gateway and API diagnostics tests after the final trace wiring. Web tests passed 228/228. Root and web typechecks and builds passed, and production dependency audits reported no known vulnerabilities. Production direct-CDP data-controls and memory-correction checks passed using the local API. Actual Ollama qwen2.5:1.5b inference passed with correlated spans. Full root regression was interrupted after browser crash cleanup failure and a disconnect timeout. A focused rerun of the repaired browser fixtures is in progress.


## 2026-12-15 Responses usage checkpoint

Responses and model diagnostics focused suite passed 21/21 and root typechecking passed. Tests used controlled provider responses; live OpenAI inference remains unverified.


## 2026-12-15 verification, evaluation and performance checkpoint

56/56 focused task, supervisor, inbox, daemon and benchmark metric tests passed; root typecheck passed. Agent evaluation 4/4 passed with controlled inference and a real isolated Harness file read. A real 100-row SQLite benchmark ran. Windows browser recovery focused rerun failed 0/2 with EBUSY profile cleanup and delayed browser-loss wakeup; fixes are under investigation.


## 2026-12-15 recovery, routing and API contracts

Installed Edge crash and disconnect tests passed 2/2 (246.8s). Crash fixture reported a locked profile retained in its owned temp directory. CDP termination and daemon focused tests passed 10/10; circuit/model/vision tests passed 48/48; privacy contract tests passed 11/11. Root typecheck passed. Live Ollama qwen2.5:1.5b evaluation ran two cases and scored 0/2 correct, with one reported completion and one blocked result. This is a quality failure, not a passing gate.


## 2026-12-15 diagnostic statistics and live evaluation

Diagnostics and evaluation focused tests passed 17/17; web diagnostics tests passed 3/3, both typechecks passed. Root build, web build and 228/228 web tests passed. Live qwen2.5:1.5b evaluation still scored 0/2 correct. Safe reasons were answer-mismatch and task-blocked/outcome-mismatch/answer-mismatch.

## 2026-12-15 artifact integrity and authorized review

Root and web typechecks passed. The focused artifact, security review, specialist and task suite passed 29/29. The full web suite passed 232/232 and the production web build passed with the existing large-chunk warning. Review tests use controlled model responses. The running full root suite began before this checkpoint and has reported one installed-browser crash-recovery failure. Its final diagnostics remain pending.

## 2026-12-15 browser timing and evaluation

Web timing tests passed 2/2, web suite passed 234/234, and web typecheck and build passed. Evaluation typecheck and 8/8 focused tests passed. Live local qwen2.5:1.5b scored 1/5 on dataset 1.1.0. The migration-focused rerun passed 74/74. The earlier full root run failed 15/714 including 4 skipped, with 12 stale schema assertions, a mixed-version crash fixture and two browser timeouts. Browser-focused reruns are pending.


## 2026-12-15 desktop and workspace checkpoint

Cargo desktop tests 2/2, fmt and optimized release build passed. An isolated installed release opened the real WebView2 unlock screen and closed its owned processes. Format 2 package inventory verified 10,295 files and six SBOMs. Focused browser crash, form loss and remote close passed. Web typecheck and 240/240 tests passed before the final focus adjustment. Timing comparison CLI 5/5 passed. Full root regression is running in .data/verification-full-root-stable.log.

## 2026-12-15 installed package and research

The real Windows package passed isolated install, runtime health, web assets, authentication, SQLite and uninstall with user data retained. Local research retrieval and conversation-mode API tests passed 6/6 with controlled inference. The full root suite is still running.

## 2026-12-15 stable regression

Full root suite passed 728/732 with 4 skipped and 0 failures. It started before the research change, which passed separately with the other focused tests, 12/12 total. Web suite passed 242/242, web typecheck and production build passed with the large-chunk warning. The real isolated Windows package install, runtime smoke and uninstall passed. Browser interaction smoke is pending.

## 2026-12-15 local streaming benchmark

The actual Ollama qwen2.5:1.5b loopback run used one warmup and three measured requests. Time to first content p50 401.594 ms and p95 405.405 ms, total p95 418.22 ms. The first observed request took 11225.585 ms, which does not establish a cold start. Client CPU and RSS only were measured. The focused benchmark suite passed 3/3 with simulated streams.

## 2026-12-15 integrated workspace and voice controls

Production Edge direct-CDP checks passed for command search, keyboard focus, Activity filters, local timing-file comparison without uploads, conversation scroll preservation and mobile width. A separate 121-message search fixture verified exact-result focus and a stable internal viewport. Both scripts exited successfully after slow Windows profile cleanup. No inference was used for these checks.

Web typecheck and 252/252 tests passed. Microphone selection and playback interruption tests use controlled devices and player doubles. Physical capture, continuous voice and hardware latency remain unverified.

The phase runner passed phase 0 with 3 tests, phase 10 with 10 passed and 3 skipped, and phase 13 with 9 passed. These selected runs do not establish phase acceptance. The full root regression previously passed 728 with 4 skipped before the latest changes. A focused Git commit test initially failed under concurrent Windows load; metadata scanning was optimized and the focused Git suite subsequently passed 7/7.

The production Edge voice smoke exited 0 after verifying microphone denial, the accessible alert, unchanged draft and a visible running fixture task. No audio or inference was captured. Windows reported a locked isolated browser profile during cleanup. The 11-test combined Git, independent-review and phase-runner suite passed, as did the root build. A full root regression is running against checkpoint d791963.

## 2026-12-15 connected apps, native capture and local evaluation

- Production Edge plugin directory smoke passed search, filters, permission review, enable, disable, update, revoke, uninstall and audit. Its isolated profile was retained after a Windows lock warning.
- Web typecheck, 263/263 web tests and production build passed. The build reports large chunks. Root typecheck and optimized Windows native build passed. The 27/27 focused root tests cover GitHub, Windows UIA, remote-worker privacy and quality evaluation. GitHub requests used a controlled transport.
- `pnpm exec tsx scripts/probe-windows-capture.ts --run-owned-window` passed against an ECHA-owned Windows window at 96 DPI, 695 × 449 pixels, with 198,099 nonuniform pixels. No image was saved or transmitted. Other window types and DPI configurations remain unverified.
- The live local Ollama quality report is stored in `evidence/model-quality-qwen2.5-1.5b-2026-12-15.json`. Four synthetic model cases passed and two synthetic retrieval cases scored 1.0. The earlier agent evaluation had different cases and scored 1/5. Both results remain relevant.
- Full `pnpm test` at d791963 ended with 743 passed, 4 skipped and 1 failed out of 748. The failure was `BROWSER_PROFILE_CLEANUP_FAILED` in the scripted POST fixture. The fixture was updated to claim dispatch ownership. Focused installed-browser verification and cleanup diagnosis are pending.

The corrected installed-browser provenance fixture passed 1/1 on its focused rerun. The full run also left its owned browser test process alive after printing results, so cleanup remains under investigation. The combined GitHub, Calendar, native capture, remote-worker and quality tests passed 30/30, with both typechecks passing. Calendar tests used a controlled transport and did not access a live account.

The production web build and root build passed after Calendar integration. The full web suite passed 265/265. The web build retains its large-chunk warning.

## 2026-12-15 context projection and browser cleanup

The context projection and existing Harness tests passed 33/33 with root typecheck. The projection preserves mandatory constraints or fails closed, retains the original evidence transcript and compacts complete historical blocks. The budget is measured in UTF-8 bytes. The focused installed Edge provenance test passed after bounded profile cleanup and unconditional fixture-server closure were added. A fresh full root run is in progress in `.data/verification-root-0139d27.log`.
# 2026-12-15 architecture, inference and prompt boundaries

- `pnpm check:architecture` passed for 13 selected domain modules. The focused architecture and provider replacement tests passed 3/3 with controlled transports. `pnpm check:technologies` verified 48 installed direct JavaScript package records.
- Scoped skill and associated Harness tests passed within a 106/106 focused run. The Windows emergency-stop test and production Edge UI smoke passed with a controlled native transport. The browser retained a locked temporary profile after bounded cleanup. No native desktop action was performed in that smoke.
- The full root run in `.data/verification-root-0139d27.log` finished with 764 passed, 4 skipped and 2 failed out of 770. One stream cancellation race and one Windows capture test fixture failed. Both passed subsequent focused regression runs after correction. The full run overlapped source changes and does not establish a clean checkpoint pass.
- `pnpm exec tsx scripts/probe-native-ollama.ts` passed live local chat, streaming, structured output and tool calling using loopback Ollama and qwen2.5:1.5b. CPU fallback and hardware profiling remain unverified. The inference and daemon focused suite passed 25/25 and root typecheck passed.
- The prompt composition, chat context, citation, attachment and vision regression suite passed 31/31 using controlled transports. The full web suite passed 267/267 and web typecheck passed. Production catalog browser verification is recorded separately when completed.

## 2026-12-15 inference integration verification

- Full root regression completed with 802 passed and 4 skipped out of 806. The working tree changed during the run, so this is not a clean checkpoint result. Log: .data/verification-root-f73b2e3.log.
- Root typecheck and 35/35 focused inference, context, fallback and daemon tests passed. A subsequent 13/13 focused coordination and cross-capability run passed after adding immediate owned-lease cleanup on close. Real SQLite and child processes were used with controlled provider responses.
- The live loopback native Ollama probe passed chat, stream, structured output and tool calling. No CPU fallback, hardware profiling or broad quality claim follows from this probe.

## 2026-12-15 catalog, skill authoring and semantic knowledge

- Root and web typechecks passed. The focused model, native skill, embedding and semantic API suites passed 36/36. The migration and knowledge suite passed 33/33 after updating legacy schema fixtures to remove the new tables.
- Windows native workspace Rust tests passed 16/16 and the native release build passed. Native skill creation uses fixed handle-relative directories and no-replace publication. Cancelled creation may leave empty directories.
- Installed Edge production smoke passed skill editing, review, conflict, reload and cancel. A separate Edge smoke passed semantic index build, meaning search, source validation and project isolation with actual local Ollama embeddings. The embedding probe returned two 768-dimensional vectors. The web suite passed 271/271 and production build passed with a large-chunk warning.
- Model catalog history and deterministic semantic tests use controlled providers. The full root regression is running in .data/verification-root-5bdcaba-plus.log while subsequent work continues.

- The overlapping full root run finished with 841 passed, 4 skipped and 1 failed out of 846. Its skill-authoring fixture submitted the pre-fingerprint request shape. The corrected native skill and inventory suite passed 12/12. The model catalog production Edge smoke passed with controlled discovery, and the full web suite passed 274/274. Log: .data/verification-root-5bdcaba-plus.log.
- The 50-row subsystem inventory checker and its 3/3 tests passed. Root and web typechecks passed. Full release gates remain open.

## 2026-12-18 semantic memory and research verification

- Live local Ollama nomic-embed-text:latest produced 768-dimensional vectors. Isolated build, search, correction invalidation and deletion purge passed. Production Edge verified explicit build, search, stale rejection and project isolation using actual local embeddings.
- The opt-in local profiler completed four real qwen2.5:1.5b requests in 4.398 s. Client CPU, RSS and event-loop delay were measured. GPU/VRAM and thermal readings remain unavailable.
- Remote source tests use controlled DNS and HTTP. API tests cover consent, scoped previews, citation receipts and exclusion from local-only chat. No live external fetch is claimed.
- Web typecheck, 281/281 web tests and production build passed. Vite reported existing large chunks. A prior overlapping root run had 851 passed, 4 failed and 4 skipped. Schema assertions and the acceptance fixture were repaired, and focused reruns passed. A fresh root run is recorded separately.

- A live public HTTPS fetch of the Node.js HTTPS documentation passed through the pinned transport. The extracted snapshot was 24,240 characters. This verifies one public host only. No search provider or paywall bypass was used.

- Production Edge remote research UI smoke passed with controlled ingestion, real SQLite save/list/delete and privacy isolation.
- Live synthetic memory evaluation used 18 memories and 18 queries with nomic-embed-text:latest. At rank 4 lexical recall/MRR/nDCG were 0.7778/0.6852/0.7090 and semantic scores were 1/1/1. Index build took 61.9 s. This small set does not establish production quality.
- REQ-002 personal-agent and skill journey passed with SQLite restart and controlled inference. Focused final regression passed 40/40.

- Corrected full root run passed 869/873 with 4 environment-dependent skips and no failures. The run overlapped addition of separate evaluation scripts, which passed 4/4 focused tests and typecheck. Root build, architecture, inventory, technology checks and production audits passed.

## SearXNG search verification

Five focused tests passed using a controlled fetch and a real loopback HTTP fixture. TypeScript passed. No SearXNG origin is configured and Docker server is unavailable. Live search remains unverified.

- Production Edge search UI smoke passed with a loopback SearXNG fixture and real ECHA API. It verified consent, cancellation, result review without fetching and project isolation. Web typecheck, 283/283 tests and production build passed.
- Evidence-quality assessment tests passed 3/3 with controlled sources. The prompt includes transparent observations, date provenance and limited numeric disagreement signals. It does not establish source truth.

- Comparison: 7 focused backend tests and 3 focused web tests passed. Web typecheck and production build passed. Edge CDP passed with seeded snapshots and no external fetch. Full root run passed 880/884 with four skips; concurrent worker changes require their own verification.

- Remote worker execution and existing worker tests passed 11/11, with real SQLite/API renewal and revocation. Root typecheck and build passed. The full root run passed 880/884 with four skips and overlapped worker edits.

## 2026-12-18 recovery, terminal and workspace verification

- Full root regression passed 891/895 with four environment-dependent skips. The run overlapped separate web and release-verification work. Focused integrated terminal and remote-review tests passed 11/11. Root build, TypeScript, Rust formatting, architecture, subsystem inventory and technology inventory checks passed. Both production dependency audits reported no known vulnerabilities.
- Web regression passed 296/296, typechecking and production build passed before the subsequent workspace-search changes. Vite reports existing large chunks.
- Real Windows ConPTY tests covered input, resize, cancellation, restricted environment and Unicode. Real Git SHA-1 and SHA-256 batch checks passed. Edge production smoke verified xterm, plain text, a real Git result and one successful resize request. Input remained restricted to object IDs.
- Edge production smokes verified remote review decisions with real SQLite/API and isolated data, source-preview keyboard focus with seeded snapshots, and theme persistence and representative dark/light surfaces. The source-preview smoke retained a locked isolated browser profile after bounded cleanup. Comprehensive theme contrast and assistive-technology audits remain open.
- After adding scoped workspace search and its hash/range-bound file preview, web typechecking, 301/301 web tests and the production build passed. The search is bounded to active project messages and indexed files. Browser acceptance is recorded separately when verified.

## 2026-12-18 conversation workspace and OAuth continuation

- Full root suite passed 899/903 with four environment-dependent skips. An earlier run exposed two legacy migration fixture failures caused by the new search-index triggers. Both fixtures were repaired and the full run passed. Root typecheck and build passed.
- Web suite passed 305/305, with web typecheck and production build passing. Vite reported large chunks, including the lazily loaded Monaco editor. Web production dependency audit found no known vulnerabilities.
- Production Edge direct-CDP smoke passed for the saved artifact/task panel, keyboard resizing, narrow layout, focus restoration, project isolation, workspace search and hash-bound file preview. `pnpm exec tsx scripts/smoke-chat-workspace-panel.ts` reproduces the check.
- Production Edge direct-CDP smoke passed with 2,200 seeded messages, bounded mounted rows, older/newer paging, exact search focus, return to latest and live append/follow behavior. Run `pnpm exec tsx scripts/smoke-virtual-conversation.ts` after the web build. The smoke uses real SQLite and API events without live model inference.
- Focused Google Calendar OAuth tests passed with controlled HTTP responses. The Windows DPAPI writer passed an isolated real write/read round trip. Live Google consent and revocation were not performed.
- Windows release format 3 built and verified 10,332 files and seven SBOMs. An isolated install served the UI and enforced API authentication, with the bundled ConPTY helper present. This package used schema 62 and predates the current schema 63 changes. Signing, clean-machine and full release acceptance remain open.
- A subsequent full run overlapped a temporary edit to the research evidence module and failed to import its existing exports. The original module was restored, and root typechecking and focused evidence tests passed. A clean full rerun is required after the overlapping work is isolated.

## 2026-12-18 schema 64, retrieval and worker continuation

- Schema 64 stores publisher-declared publication dates with their basis. Legacy snapshots remain unknown, and duplicate source versions retain their original metadata. Focused publication, replay, overlap and API tests passed 9/9. An initial full run passed 878, failed 37 and skipped 4 because older-schema fixtures retained the newer columns. The migration now checks the complete constraint definition before accepting a retained column pair. The affected regression passed 179/179.
- Cross-host repeated sentences link to exact hash-bound source lines. They are review cues for copying or syndication. Independent publisher verification and broad claim support remain unverified.
- Web regression passed 309/309 with typechecking and production build. Production Edge verified 2,200-message bounded history, navigation and follow behavior. The workspace panel smoke passed twice after its resize wait was synchronized to the settled styles.
- The live local retrieval evaluation completed 22/22 queries with no timeouts. Hybrid recall/MRR/nDCG at 4 were 0.9545/0.8977/0.9055 on 16 reviewed source files. Earlier runs had 2 and 13 timeouts. See project retrieval evaluation for scope and latency. Explicit index builds now warm the local model with synthetic text.
- Worker processor tests used controlled responses. A separate live isolated Ollama worker completed an actual HTTP/SQLite job with qwen2.5:1.5b and cloud features disabled. The first probe failed without diagnostic detail and the second passed. The worker still trusts the configured loopback service. External hosting remains unverified.
- Real ConPTY cleanup tests passed twice after bounded Windows directory-removal retries. The final full root regression is recorded separately when complete.

- Final full root regression passed 930/934 with four environment-dependent skips and zero failures. Log .data/root-final64.log. The run preceded the final web-only comparison and announcement adjustments.
- Web regression passed 313/313 after the comparison guards and announcement adjustments, with web typechecking. Production build verification follows.

## 2026-12-18 worker container and gateway verification

- Docker Desktop 29.8.1 built `echa-text-worker:local` using the new Dockerfile. The image ran Node 24.24.0 as user `node` with networking disabled and a read-only filesystem for the runtime probe.
- `pnpm exec tsx scripts/smoke-worker-container.ts` passed against the actual image, an isolated in-memory store and a verified ephemeral TLS gateway. Claim, completion and revocation were checked. Docker Desktop required a temporary worker-only listener on an ephemeral host port. No production credentials were used.
- Worker and gateway focused configuration tests passed. The native TLS gateway has a live test. nginx configuration received static checks only. External hosting and firewall enforcement remain unverified.

## 2026-12-18 engineering and interface verification

- Full root regression passed 940/945, five skipped and zero failed in `.data/root-review-selected-cloud.log`. Terminal reliability changes followed that run and passed six focused tests and root typechecking.
- Four live Docker runner tests passed with `ECHA_TEST_DOCKER=1`, including a selected passing test alongside a failing full suite. No selected run can supply complete verification evidence.
- Web regression passed 315/315, web typechecking and production build passed. Production Edge direct-CDP smoke scripts verified lazy workspace loading and Developer review, input validation and project isolation. The browser smoke did not execute selected tests because its isolated environment reported the runner unavailable.
- Root build passed. The actual native TLS worker gateway and packaged worker passed a synthetic job and revocation smoke. nginx runtime verification is tracked separately.

## 2026-12-18 execution cleanup and deployment verification

Container cleanup verifies ownership and removes by immutable ID. If cleanup cannot be confirmed, the API returns a specific error and records the validated container reference in project Activity. Focused tests covered foreign containers, failed removal, interrupted creation and project isolation. Real Docker tests passed.

The nginx configuration passed a live isolated smoke using nginx 1.28, real TLS and a native worker gateway. Worker claim, heartbeat and completion passed. Owner routes were denied and an untrusted upstream certificate returned 502. External deployment remains unverified.

An isolated Windows release snapshot contained 10,351 files and passed inventory, installation, status, runtime health, authentication, SQLite and uninstall checks. Its manifest SHA-256 was 367e1827ad772c6a8313672fac23f18e124132a08ea63ce23b54dc9c6e3eb6bc. The snapshot predates the latest cleanup changes. Signing and clean-machine acceptance remain open.

- Full root regression passed 950/955 with five skips after the execution cleanup and image-transform API work. Log `.data/root-image-final.log`. The image comparison API was added afterward and passed three focused tests.
- Web regression passed 321/321, typechecking and production build. Production Edge voice smoke verified opt-in, fallback and synthetic track cleanup. No inference or physical microphone was used.

## 2026-12-18 local image conversion and comparison

- Six focused root tests and six focused web tests passed. Root and web typechecks passed.
- The web suite passed 324/324. The production build passed with the existing large-chunk warning.
- Production Edge direct-CDP smoke passed PNG-to-JPEG conversion, download and discard, and comparison with a decoded difference image and a dimension-mismatch rejection. The inputs were synthetic. No image was persisted by the API.

## 2026-12-18 optional local image generation

- Eleven focused adapter/API tests and one authenticated integration test passed. The integration used a real loopback HTTP fixture returning a synthetic PNG. Seven focused web tests passed.
- Root and web typechecks and builds passed. The web suite passed 331/331. The preceding root regression passed 960/965 with five skips and zero failures in .data/root-image-tools-final.log. The generation integration was added afterward and tested separately.
- No live diffusion model was available for verification. Configuration status indicates an operator-supplied origin, and does not establish service health or model readiness.

- Production Edge direct-CDP passed the generation UI with an isolated loopback HTTP fixture, including explicit consent, decoded 256×256 PNG preview, download link, discard and cancellation. No live diffusion model or GPU was exercised.

## 2026-12-18 local image editing

- Full root regression passed 978/983 with five skips and zero failures in .data/root-edit-final.log. Web regression passed 338/338. Both typechecks and production builds passed.
- Focused tests cover source snapshots, bounded uploads and responses, metadata removal, cancellation, project isolation and error sanitization. A timing-dependent cancellation test was repaired using reader acquisition synchronization.
- Production Edge direct-CDP passed real file selection, explicit consent, preview, download, discard and cancellation against an isolated loopback img2img HTTP fixture. No live diffusion model or GPU was exercised.

## 2026-12-18 chart and diagram verification

- Root regression passed 992/997 with five skips and zero failures in .data/root-diagram-final.log. The run preceded the final SVG text-fitting and reciprocal-edge changes. All 16 focused renderer/API/integration tests passed after those changes.
- Web regression passed 350/350 before diagram integration. Focused chart and diagram client and validation tests passed, as did both typechecks and production builds. Both production dependency audits reported no known vulnerabilities.
- Production Edge direct-CDP verified chart and diagram entry, invalid draft rejection, authenticated export, decoded SVG previews, download and discard. Both smoke tests passed after the renderer changes. Dense graph layouts can still contain crossing edges.

## 2026-12-18 multimodal input verification

- Root regression passed 1001/1007 with six skips and zero failures in .data/root-video-final.log. The real FFmpeg test was separately enabled and passed 1/1 using a project-local verification binary and synthetic MP4.
- The web suite passed 358/358 after correcting CSS imports for Node test compatibility. Both typechecks and production builds passed.
- Production Edge smoke used four synthetic camera/screen streams and verified consent, track cleanup, scope switching and zero uploads. An initial unlock timeout was resolved by waiting for the reloaded document. Three consecutive runs passed.
- Production Edge video smoke used real FFmpeg on synthetic MP4, verified HTTP 200, a 320×180 PNG, explicit consent, draft staging without upload and project-switch cleanup. Physical devices and OS permission dialogs remain unverified.

## 2026-12-18 dataset profiling

- Root regression passed 1008/1014 with six skips and zero failures in .data/dataset-root-tests.log. Web regression passed 364/364 in .data/dataset-web-tests.log.
- Seven focused root tests and six focused web tests passed. Both typechecks and production builds passed. Vite reports large chunks.
- pnpm exec tsx scripts/smoke-dataset-profile-ui.ts passed against production Edge, the authenticated API and isolated SQLite using synthetic CSV. It verified consent, invalid-file rejection, statistics, clearing and project switching. No external model was used.

## 2026-12-18 paused verification

- Both typechecks and production builds passed. Web regression passed 373/373 before a final audio scope adjustment; web typecheck and build passed after that adjustment. Edge voice and audio import smokes passed against production assets with deterministic speech and provider fixtures.
- Root regression initially passed 1009/1016 with 6 skips and one flaky HWND privacy assertion. The assertion was corrected to inspect audit payload keys, and 17 focused root tests passed. The full root retry was interrupted when the goal was paused and must be rerun.
- Live restricted voice task probe passed with qwen2.5:1.5b, reaching verifying. A qwen2.5:3b attempt blocked without a completion tool call.

## 2026-12-18 recovered vertical slices

- Root regression .data/root-handoff-final.log finished with 1,026 passed, 6 skipped and 1 failed out of 1,033. The failure occurred during scoped Windows browser crash-fixture cleanup. Edge launcher handoff handling was repaired and the installed-browser screenshot test passed independently.
- Web regression passed 382/382. Root and web typechecks and production builds passed. Vite reported large chunks. Production dependency audits, architecture and subsystem inventory checks passed.
- Production Edge direct-CDP smokes passed for reviewed voice tasks, local WAV import, wake phrase, chart and diagram PNG download, and saved artifact secret scanning. Voice and wake use synthetic audio and deterministic speech workers. PNG download dimensions and scan authentication and nondisclosure were verified.
- Focused root tests passed 28/28 before the telemetry guard. Guard, redaction and diagnostics tests passed 16/16. A compiled production PNG worker generated a valid 960×540 image.
- Technology inventory initially reported drift for the installed TanStack Virtual dependency. Regeneration and the subsequent check passed. Acceptance structure check passed. Release check failed with releaseReady=false.

## 2026-12-18 verified recovery and accessibility

- Root regression passed 1,027/1,033 with six skips and zero failures in .data/root-recovery-verified.log. Windows browser cleanup can still emit retained-profile warnings. The real crash-recovery test passed.
- Web regression passed 385/385. Both production builds and typechecks passed after integrating accessible chart data and diagram relationships. Focused PDF tests inspected actual PDF.js structure trees and balanced marked content over page breaks. PDF/UA certification remains unverified.
- The isolated production API startup benchmark passed configured budgets with two starts and 100 synthetic messages. Fresh/existing DB startup p95 was 4094/4121 ms. Health/messages/events p95 was 0.980/1.354/2.231 ms. This excludes UI rendering and OS cold cache.

## 2026-12-18 workspace, performance and release verification

- Root regression passed 1,038/1,044 with six skips and zero failures in .data/root-workspace-export.log. It preceded the remote-result guard and final release-verifier adjustments, which received focused tests.
- Web regression passed 385/385 before the added workspace client test. The updated API test file passed 55/55. Root and web typechecks and production builds passed. Vite reported large chunks.
- Production Edge direct-CDP data controls smoke passed with authenticated project and selected workspace downloads. The UI requires an explicit selection.
- The production Edge UI benchmark passed 10 measured iterations after two warmups. Login/Home navigation took 531.96 ms. Home, Activity, Projects and Tasks p95 were 55.521, 86.236, 56.418 and 59.716 ms. Conversation opening and scrolling p95 were 97.974 and 134.584 ms. Results and budgets are in evidence/ui-benchmark-2026-12-18.json. The workload uses synthetic messages and CDP timing, with 1,000 messages loaded through the UI before scrolling.
- Focused workspace, visual, local-media contract and benchmark tests passed. The isolated Windows installer fixture passed install, upgrade, rollback, token rotation, backup/restore and tampering rejection before the final legacy-format compatibility adjustment. Release verification tests and C# compilation passed after the adjustment.

The schema 64 Windows format 3 package built and verified 10,378 files and seven SBOMs. Manifest SHA-256 is 25c3def1e51e0f0eddedbe57e99172396bfab8fb24df15fa62ebcdfddf4f4f4e. The isolated runtime smoke passed on retry. The smoke now uses a minimal child environment and a 60-second startup deadline. The first run timed out under load. Full release acceptance remains false.

## 2026-12-18 project decisions, routing and API contracts

- Production Edge direct-CDP checks passed for project agents and tasks, project model preference save, isolation, reload and reset, and pending decisions with review and project isolation. Preference and decision smokes used deterministic provider fixtures.
- Web regression passed 399/399 before the final CSS spacing adjustment. Root and web typechecks and production builds passed. Vite reports large chunks.
- Actual loopback Ollama qwen2.5:1.5b passed chat, streaming, structured output and tool calls. Actual nomic-embed-text:latest produced two 768-dimensional vectors. These are bounded probes, not general quality benchmarks.
- The first full root run exposed legacy fixture catalogs without declared tool capabilities. Fixture declarations were corrected. The running first pass cannot verify those corrections; the full regression must be repeated after the browser fixture run.

## 2026-12-19 project controls and research verification

- Installed-browser root tests passed 45/45 in .data/root-schema67-isolated.log. The same run had two cancellation timeouts and a stale OpenAPI count assertion in the remaining suite. After fixing the deadlines and assertion, the remaining suite passed 1,044/1,050 with six skips in .data/root-schema67-remaining-final.log. Combined evidence covers 1,089 passes and six skips across the two runs.
- Web regression passed 411/411 before the final command-palette navigation repair. Focused search and research UI tests passed 8/8 after the repair. Root research tests passed 4/4 and the memory evaluation passed 4/4. Root and web typechecks and production builds passed.
- Production Edge verified Home local task start, cancellation and project execution limits through the real API and SQLite using a controlled model transport. These smokes do not establish live model inference or cancellation. The search smoke used the real API and SQLite with no inference and verified task navigation, exact memory focus and project isolation.
- The first cancellation smoke assumed response completion order; the corrected smoke verifies the exact request set and persisted cancelled state. Search smoke retries identified missing palette close wiring and a project-loading race, both repaired.
- Literal citation matching verifies attribution to a saved source version and line range. It does not verify claim truth.


- Schema 67 Windows package inventory verified 10,389 files and seven SBOMs. Manifest SHA-256 7d559221c95a1835627ff786be6007ea0fc3a45e1376563a5d9b0d46db12393b. Installed runtime health, assets, authentication and SQLite passed. The package predates the final memory collection contract and quote whitespace validation.
- Authenticated memory collection OpenAPI contract test passed 1/1 and root typecheck passed.


## 2026-12-19 workspace reopening

Five focused root workspace export/reopening tests passed, including restart and cross-project knowledge isolation. Web regression passed 411/411 in .data/web-workspace-export-final.log. Root TypeScript build and web production build passed with the existing large-chunk warning. Production Edge data-controls smoke passed authenticated project and selected workspace metadata downloads using real SQLite. No model inference was exercised.


## 2026-12-19 project repository binding

Ten focused root repository/workspace tests passed, including schema 67 migration, real Git roots, restart, cancellation, authorization, and controlled task execution. Web regression passed 414/414. Both typechecks and builds passed. Production Edge verified connection, explicit task request, persisted execution binding, project isolation and disconnect. The browser model transport was controlled. The initial browser smoke selected an empty project ID and then lacked a selected fixture model; the corrected smoke passed. Full root regression is running in .data/root-schema68-final.log.


## 2026-12-19 project conversation files

Schema 68 full root regression passed 1,051/1,057 with six skips in .data/root-schema68-final.log before attachment listing changes. Attachment storage/list and workspace export focused tests passed, web 416/416 passed, both typechecks and builds passed. Production Edge verified the file list and exact message navigation without inference. The first browser run exposed a navigation cancellation race, repaired before the passing run.


## 2026-12-19 archived file navigation

Seven focused root tests and 416/416 web tests passed. Both typechecks and production builds passed. Production Edge verified active and archived exact-message navigation and project isolation without inference. Export cap and redaction verified with 501 attachment records. A stale cached file list caused the initial archived smoke failure; refetch on mount repaired it.


## 2026-12-19 portable project export

Focused export/privacy tests and root typecheck passed before the final history filter and credential escaping refinement. Production Edge verified the downloaded JSON with seeded agent and artifact data. Web regression passed 418/418 and the production web build passed with the existing large-chunk warning. Full root regression is running in .data/root-export-voice-final.log. Voice browser verification is in progress.


## 2026-12-19 project provenance and automation export

Nine focused export/privacy tests passed in .data/export-provenance-focused.log. The automation test exercised actual schedule promotion and trigger processing. The provenance test checked branch, citation, feedback and attachment isolation. The earlier production Edge download verified the previous export slice. The full root run in .data/root-export-voice-final.log had one installed-browser timeout under concurrent load and 6 skips. All 1,054 remaining tests passed, and the isolated CDP retry passed 16/16. The full run preceded the latest export additions.


## 2026-12-19 voice and workspace navigation

Web regression passed 421/421. Both production builds passed with the existing large-chunk warning. Production Edge verified Activity search, mobile layout, task filter recovery and focus, and the Home-to-Inbox journey using a controlled model adapter. Production Edge also verified the expanded project JSON download with real SQLite schedules, triggers, branch links and feedback. The voice smoke passed with actual local Ollama qwen2.5:1.5b inference and browser Whisper on a WAV fixture, including the input meter and a simulated permission denial while the task remained cancellable. Physical microphones and full continuous voice remain unverified. The schema 68 package runtime smoke passed restart and workspace metadata checks. Its package predates these changes.


## 2026-12-19 skill API contracts

Four focused skill contract and authoring tests passed in .data/skill-contract-final.log. The tests validate actual source, saved revision, catalog and workspace responses, authentication, project isolation and invalid requests. Root typechecking passed during the implementation.


## 2026-12-19 workspace navigation and provider resilience

The web suite passed 429/429 and web typecheck and production build passed with the existing large-chunk warning. Production Edge CDP passed Connected Apps section focus and 320px layout and the saved-memory and Inbox filter reset workflows. The longer personal-workspace smoke encountered unrelated intermittent project navigation and panel overflow assertions and was not classified as passed. MCP contract and transport tests passed 6/6. Provider routing tests passed 26/26 and root typechecking passed. Live Ollama chat, streaming, structured output and tool calls passed. Live FreeLLMAPI direct and registry inference returned the expected marker. OmniRoute discovery succeeded but the latest completion requests returned HTTP 429. No credentials or raw provider responses were recorded.


## 2026-12-19 memory CRUD and task cancellation

13 focused memory tests and root typecheck passed. Fourteen focused task tests and web typecheck passed. A production Edge CDP smoke verified cancellation focus, dismissal and persisted cancellation. The root build and web build passed. Projects CSS was checked with 15 focused tests and isolated Edge HTML at 320px with long content. The full-app initial Projects layout passed at 320px. The longer conflict journey still needs a fresh production run.


## 2026-12-19 contracts and release verification

Architecture check passed for 14 modules after correcting the memory-schema dependency. Three focused boundary/memory tests, six focused CLI/plugin tests, and 26 focused research tests passed. The Windows package .data/release-workspace-20261219 verified 10,399 files and its isolated runtime passed health, authentication, SQLite restart and workspace metadata checks. It predates current CLI and retrieval changes. Full root regression is running in .data/root-current-regression.log. The long workspace browser smoke found a stale terminal outcome assertion and a mobile Home touch target; the smoke assertion was updated and the touch target fix is being rebuilt and verified.


## 2026-12-19 CLI and workspace verification

Seven CLI tests and root typecheck passed. A live isolated CLI smoke used actual local Ollama inference and verified streaming and SQLite persistence. Production Edge passed the full personal-workspace journey after fixing the mobile touch target and smoke scrolling and terminal-label assumptions. No model inference ran in that browser journey. The root regression passed 45/45 isolated browser tests and 1,069/1,075 remaining tests with six skips. It preceded the final CLI changes. Web build passed with the existing large-chunk warning.

## 2026-12-19 release lifecycle, citation evidence and worker recovery

The isolated Windows installer lifecycle suite passed, including real mutex contention and format 4 missing-file rejection. Release format 4 inventory verified 10,402 files in .data/release-format4-20261219. Manifest SHA-256 is 85668af98fbd59c1398095c1d4bdef8336dbbce50bd6085bebc7a74ecebd7d30. The installed runtime, CLI, authentication, web assets and SQLite restart smoke passed. The package predates subsequent source changes. Both production dependency audits reported no known vulnerabilities.

Nine focused research tests, 11 focused web research tests and 25 focused remote-worker/Ollama tests passed with controlled transports and real SQLite where applicable. Root and web typechecks passed for the relevant slices. One focused release verification test passed. Full regression is recorded separately when finished.

## 2026-12-19 full regression and repository guidance

Root regression passed 45 isolated browser tests and 1,081 of 1,087 remaining tests, with six skips and zero failures. Web regression passed 433 of 433. Both typechecks passed. The run began before the latest repository-guidance and draft changes. The guidance slice separately passed 14 focused tests, including the compiled Windows native addon, and root typechecking. Architecture and full regression require a fresh run after integration.

## 2026-12-19 conversation drafts and citation audit UI

Production Edge CDP passed conversation draft isolation across saved chats and projects, restoration of blank and saved chat drafts, disconnect clearing, and absence of message or inference requests. A separate production CDP run verified real authenticated citation audit results for literal and contradictory claims and cross-project denial using seeded source snapshots. Browser runtime errors were absent. Two focused draft tests, two command palette tests and web typecheck passed. Production build passed with the existing large-chunk warning. The latest command palette entry was typechecked after the browser run.

## 2026-12-19 context, Git and voice focused verification

Seven context budgeting tests passed, including a 40,000-message history and a 512-byte provenance-only budget. The first long-history test exposed a metadata-budget failure, repaired by grouping adjacent compacted exchanges. Nine focused Git tests passed using real temporary repositories and staged gitlinks. Thirty microphone tests and web typecheck passed with injected browser-platform failures. Physical hot-plug remains unverified. Root typecheck passed.

## 2026-12-19 workspace evidence stability

`pnpm exec tsx --test test/workspace-evidence-verification.test.ts` passed 3/3, including a real Windows native filesystem edit. Root typecheck and git diff --check passed. The specialist also ran 9 focused tests with one Docker-dependent skip. Snapshot traversal is not atomic.

## 2026-12-19 copy, review and API contracts

The full root run passed 45/45 isolated browser tests and 1,088/1,094 other tests with six skips. Architecture passed for 14 modules. Web passed 442/442 and both builds passed with the existing large-chunk warning. These runs preceded the final copy and review changes.

Thirteen focused Codex/model contract and independent-review tests passed, including real temporary workspace source defects. Two clipboard tests passed. Root and web typechecks and git diff --check passed. Production direct-CDP verified actual clipboard contents, denied-access manual selection and keyboard focus restoration. Microphone recovery used controlled browser errors; physical device recovery remains unverified. Codex probe tests used an injected probe and do not establish live inference.

## 2026-12-19 runtime status and review freshness

Twelve focused system status, browser, Windows contract and independent review tests passed. Real workspace tests injected source edits, test edits and cancellation during post-analysis capture. Root typecheck, architecture check and git diff --check passed. Traversal remains non-atomic and edits after capture are possible.

## 2026-12-19 navigation, daemon and security review

Eleven daemon-related tests and 12 focused security review tests passed. Root and web typechecks and architecture checks passed. Production direct-CDP verified skip-link keyboard focus on desktop and mobile and Research navigation to the source heading. The production build passed with the existing large-chunk warning. The lazy-loaded voice and media controls reduced the main JavaScript chunk from approximately 843 kB to 785 kB uncompressed. Browser regression for the final lazy-loading change is in progress. A fresh Windows package is being built and checked separately.


## 2026-12-19 workspace contracts and activity focus

Workspace browser and execution focused suite passed 18/19 with one Docker-dependent skip. Git and project event integration passed 14/14. Real native TypeScript builds, authenticated workspace responses, Git commit/replay and scoped event pages were exercised. Web suite passed 443/443. Root and web typechecks, architecture and inventory checks passed. Production Edge checks passed for research, skip navigation, voice recovery, message copy, media controls and filter focus.

Windows package inventory verified 10,421 files and seven SBOMs, manifest SHA256 4572cdfd333158d0a28c35e3d8ce34dca572d20f49438437881c6b78ddb1b0f4. Installed runtime smoke passed. Package predates current API and UI changes. Full root regression is running in .data/root-workspace-contracts-final.log.


## 2026-12-19 API and Activity recovery

Artifact and event integration passed 4/4 after registration. Patch lifecycle and related contracts passed 6/6. Follow-up contract tests passed 2/2 after correcting multiline validation and OpenAPI registration. Root typechecking passed. Production CDP verified a controlled 403 stops automatic reconnect and an explicit keyboard retry reconnects to the real authenticated stream once. Web tests passed 443/443 before the final stream recovery change, whose six focused tests and build passed. The full root run encountered a browser-disconnect failure and is still running.

## 2026-12-19 recovery and schema 69

Focused API/SSE tests passed 14/14, including 126 project events interleaved with another project. Planning tests passed 40/40 plus 2 integrity tests. Independent review tests passed 10/10. Web regression passed 453/453 before final event validation and milestone UI changes. Root and web typechecks, architecture and inventory passed. Production Edge verified real SSE reconnect and exact Inbox question focus with a deterministic question adapter. The production build passed with the existing chunk-size warning.

The first full root rerun passed 45/45 browser tests and 1078/1128 other tests with 44 failures and 6 skips. A schema migration was modified during the run and duplicate columns caused cascading failures. Migration now rejects partial column pairs and preserves complete schema. The stable-source full rerun is in .data/root-schema69-final.log.


## 2026-12-19 integrated milestone verification

Stable-source root regression passed 45/45 isolated browser tests and 1125/1131 remaining tests with 6 skipped in .data/root-schema69-final.log. A final root regression including serial claim integration is running in .data/root-final-milestones.log. Focused Harness, selector and claim tests passed 36/36 after fixture timing repairs.

Web regression passed 457/457 in .data/web-motion-verified.log. Root and web builds and typechecks, architecture and inventory checks, technology inventory and web production audit passed. The web build retains a large-chunk warning.

Production direct-CDP checks passed for milestone selection, Projects question focus and Home event reconnect and Inbox focus. Question generation used a deterministic adapter. These checks do not establish production model inference.


The final full root run encountered one browser POST-arrival timeout during concurrent packaging. Its isolated retest passed. The fixture now allows 45 seconds and fails promptly if the task ends before the POST. The remaining root suite is running. The Windows package has 10,431 files and seven verified SBOMs, manifest SHA256 d6977f05b277c7b31e3e3367d3e29e5e3287578bdff7cb2224bd3dd2f270da41. Installed runtime and CLI smoke passed. It predates the last lazy Home animation change.

Live local Ollama passed chat, streaming, structured output and tool calling. FreeLLMAPI passed an actual inference request. OmniRoute authenticated discovery returned HTTP 200, but the registry probe reported unavailable, so the latest inference was not run. The first direct Node packaging attempt lacked pnpm's environment and failed safely; the pnpm invocation succeeded.


## 2026-12-19 step state and activity history

The isolated installed-browser suite passed 45/45 after one timeout in the concurrent full run. The remaining root tests in that run passed 1133 with 6 skipped. Focused per-step Harness and planning integration passed 50/50 after a timing-fixture adjustment. Provider catalog deadline tests passed with routing tests and root typechecking.

Web tests passed 460/460 before the final history merge. Four focused pagination/accessibility tests, web typechecking and build passed after the merge. Production direct-CDP passed the history keyboard-focus flow after the initial smoke exposed a cached-event pagination issue.

The Windows package at .data/release-lazy-20261219 passed inventory and isolated runtime/CLI/SQLite smoke, with 10,432 files and seven SBOMs. Manifest SHA256 53928e6a7713d19ff4991e78f0a7ed7127b05bfd066817b8c9e9f0973cebb9a0. It predates the latest step and history changes.

Live Ollama passed chat, streaming, structured output and tool calls. FreeLLMAPI passed a live inference and failed a later one. OmniRoute discovery succeeded after increasing its per-provider deadline, and its latest inference returned HTTP 429. Final root and web regressions are running in .data/root-step-provider-final.log and .data/web-activity-pages-final.log.

Final web regression passed 462/462. Production direct-CDP passed the repaired activity-history focus flow.

## Step isolation, provider discovery and activity controls

The focused Harness, step signal and catalog tests passed 38/38. Web regression passed 464/464, and both production CDP activity-history and task-filter keyboard focus checks passed. Root and web typechecks and builds passed. The semantic retrieval integration passed 9/9 tests, including duplicate-heavy project-scoped search.

The full root run in `.data/root-step-provider-final.log` passed 45/45 browser tests and 1,136 other tests, with six skips and two Windows temporary-directory cleanup failures. Terminal execution now waits for Windows tree termination within the existing watchdog and test fixture cleanup retries transient filesystem locks. The focused terminal, step and semantic retest passed 21/21. A fresh full root run is recorded in `.data/root-cleanup-retest.log` and its outcome must be checked before release.

## 2026-12-19 verification follow-up

The full root cleanup retest passed 45/45 browser tests and 1,142 other tests with six skips. It preceded the final parallel integration. Focused planning, Harness, admission and coordinator tests passed 66/66 before the last follow-up cases. The web suite passed 468/468. Both typechecks and builds passed. Production direct-CDP verified keyboard selection and persisted plan options. A live model plan probe is tracked separately from scripted integration tests.

Live Ollama completed the local read-only plan probe with both steps recorded as complete and the task awaiting independent verification. The probe used the default serialized inference lane. An earlier probe hit the default queue timeout, so the application now uses a bounded 120-second admission wait for its local lane. The scripted Harness test separately verified simultaneous dispatch with a two-request lane, mixed serial handoff, and rejection of a forged write. Final focused contracts passed 36/36 and final integration cases passed 3/3.

## 2026-12-19 recovery verification

- `pnpm run test` passed 45/45 isolated browser tests and 1,167/1,173 other tests with six skips. Log `.data/root-recovery-retest.log`. The earlier failed run is retained in `.data/root-parallel-checkpoint.log`.
- Focused recovery, migration, research and coordinator tests passed 83/83. Additional changes bounded the file reread. Root typecheck and build passed before that final bound change.
- `pnpm --dir web test` passed 470/470 before the final Home announcement. Focused Home and capture tests passed 8/8 after the change. Web typecheck and production build passed.
- Production Edge personal-workspace smoke passed with real API state and deterministic inference where used. No ECHA smoke browser roots remained. The first attempt exposed a time-of-day-sensitive greeting assertion, which was repaired.
- Architecture, subsystem inventory and technology inventory checks passed. Physical camera, screen capture and assistive technology acceptance remain open.

## 2026-12-19 Windows package verification

The Windows package .data/release-recovery-448427c built successfully. Inventory verification passed for 10,436 files and seven SBOMs, with manifest SHA256 d345fadbfc6a0e05a1a76b13a11d3dc795e8bf6562484d9abd24ed39765c4694. Installed runtime, CLI, health, web assets, authentication, SQLite restart and workspace metadata smoke passed. Clean-machine installation, signing and full release acceptance remain open.

## 2026-12-19 recovery and diagnostics verification

- Root regression passed 45/45 installed-browser tests and 1,184/1,190 other tests with six skips in `.data/root-contract-retest.log`. The earlier run caught a missing OpenAPI route; the published contract and route inventory retest passed.
- Web regression passed 478/478 in `.data/web-final-recovery.log`. Root and web typechecks and builds passed. Architecture, subsystem inventory and technology checks passed.
- Production Edge direct-CDP passed diagnostics trace collection, authorized export, clear and disable, and Inbox filter recovery with keyboard focus. The model adapter was deterministic. Focused event and diagnostic client tests passed 63/63 after strict UTF-8 decoding.
- The Windows package `.data/release-recovery-diagnostics-verified` passed inventory verification for 10,439 files and seven SBOMs. Manifest SHA256 `7d4481929acbf2cce524f0390cf0bf8c4e01e9f60f3438861b5b6f125bd65fa8`. Installed runtime, CLI, health, web assets, authentication, SQLite restart and workspace metadata smoke passed. The package predates the subsequent workspace evidence membership change.
- An initial direct release invocation lacked pnpm's execution path. Retrying through `pnpm exec` succeeded. The failed output directory remains incomplete and ignored.

## 2026-12-19 recovery and interaction verification

- Root regression passed 45 installed-browser tests and 1,191 of 1,197 other tests, with six skipped, at eb00213. An earlier run caught the schema check while the schema was being edited. Focused recovery tests passed after the source stabilized.
- Web passed 481/481 tests. Both builds and typechecks passed. Production Edge verified project instruction conflict recovery, including preserving the draft, reviewing the latest revision, explicit save and discard. The workspace journey used a deterministic adapter.
- The isolated production UI benchmark used 1,000 synthetic messages, 10 measured iterations and 2 warmups. Navigation took 346.21 ms, conversation opening p95 was 85.821 ms and scrolling p95 was 83.353 ms. All configured budgets passed. Evidence is in evidence/ui-benchmark-2026-12-19.json. Physical devices and screen readers remain unverified.
- Windows package .data/release-recovery-eb00213 passed inventory verification for 10,443 files and seven SBOMs. Manifest SHA256 09f3a65aa5f677400fb5640b45da25a63b43c3ad8667ed31947a4932f1d17ae7. Installed runtime, CLI, health, authentication, SQLite restart and workspace metadata smoke passed. The package predates d223459.
- Focused citation audit and authenticated contract tests passed 8/8 after d223459. Root typecheck passed. The full root regression for this source is running in .data/root-citation-final.log.

The full root regression passed at d223459 with 45 browser tests and 1,192 other tests, six skipped. The task-review draft web work passed 484 tests and the production build. The production CDP retest is in progress after correcting the test to remain in Tasks.

The root regression passed 45 browser and 1,192 other tests, with six skipped, at d223459. Web passed 484 tests. Production Edge verified task-review draft retention across task selection at f052ff3. The initial test attempted navigation away from Tasks, which unmounts the in-memory draft. The corrected test passed.

The corrected Windows release command built a 10,443-file package with seven SBOMs. Inventory and installed-runtime smoke passed. The semantic freshness fix landed during that build, so a new package is being built from 1b96fd1. The 18 focused semantic, API and retrieval tests and root typecheck passed for that fix.

## 2026-12-19 encrypted review recovery

- Web passed 493/493 tests and the production build and typecheck. Production Edge verified opt-in, encrypted tab storage, authenticated reload, draft restoration and clearing. The workspace uses a deterministic model adapter.
- The vault uses WebCrypto AES-GCM and a nonextractable HKDF-derived key. The API token is not stored. A script running in the same origin or a party with the token can access the data. Browser tab storage may be copied to an opener. Recovery is explicitly opt-in and disconnect clears it.
- The release-1b96fd1 package passed inventory and installed smoke. It predates the quiet-hours and review recovery changes. The root quiet-hours regression is running.

## 2026-12-19 regression and release gate

- The full root run at 847c48e passed 45 browser tests and 1,195 other tests, with six skipped. The earlier run failed because the retrieval benchmark fixture mistook the new index warm-up for a query. The fixture was corrected and 27 focused tests passed.
- Web passed 496/496. Production Edge verified citation review and Inbox failure-focus restoration with a deterministic model adapter. The three focused acceptance-gate tests passed after the full root run.
- Release gating now requires scoped, hash-bound successful receipts for any requirement marked verified. A receipt alone cannot establish that its command covers the full acceptance contract.

## 2026-12-19 report, recovery and quality verification

- Root full regression: 45 installed-browser tests and 1,201 other tests passed, six skipped, zero failed in .data/root-report-quality.log. Later focused notification tests passed 14/14 and quality tests passed 6/6. Root typecheck passed.
- Web regression passed 504/504 in .data/web-final-memory-report.log. Web typecheck and production build passed with the existing large-chunk warning. Production Edge passed --home-task-recovery-only, --research-report-only, --memory-correction-only and --research-preview-only. Report source data and Home failure were controlled fixtures.
- A live quality attempt initially failed because the evaluation transport blocked /api/show. The corrected restricted transport passed actual loopback Ollama inference for all four qwen2.5:1.5b cases and all four qwen2.5:3b cases. The comparison passed for that run. Evidence is in evidence/model-quality-local-2026-12-19.json. A further live run after extracting the guard passed 4/4.
- Windows release .data/release-b0f67d5 passed inventory verification for 10,445 files and seven SBOMs and installed runtime/CLI/health/authentication/SQLite-restart smoke. Manifest SHA256 c58c877ae7a02a0191e2d69b16ab736ff0eb4084adb0d1bb4338b89c2eaf80b3. The package predates the latest notification and UI repairs.

## 2026-12-19 durable research and Git review

- Full root run in .data/root-durable-integrated.log passed 45 installed-browser tests and 1,213 other tests with 6 skipped and zero failures. The run predates the final Git review change.
- Web regression passed 509/509 in .data/web-durable-integrated.log. Root and web production builds and typechecks passed. The web build reports existing large chunks.
- Production direct-CDP durable report smoke passed with real gateway and SQLite, seeded sources, a deliberately dropped create response and same-key retry, revision conflict recovery, final download and deletion. No production inference is implied.
- Git review focused regression passed 7/7 and root typecheck passed at 94a1be9. The test uses real isolated Git repositories.
- The identity-bound quality comparison in evidence/model-quality-identity-2026-12-19.json passed all four cases per live local model but flagged a cold latency regression. Hardware load and GPU identity were not measured.

## 2026-12-19 worker, voice and installation checks

- Worker and static focused tests passed 40/40; static suite separately passed 19/19. Root build and typecheck passed.
- Production Edge reviewed voice-task smoke passed in .data/voice-reviewed-cdp-retry7.log using actual local Whisper and Ollama qwen2.5:1.5b with a fake microphone fixture. A chat message persisted during the held task and cancellation was verified. No external audio upload was observed.
- Windows package .data/release-94a1be9 passed inventory verification for 10,450 files and seven SBOMs, manifest SHA256 ad64be2e17e9bdfb4196c847378c610e31f3833d0d41aec8a8ced798bd07eec4. Installed runtime, CLI, SQLite restart and managed install/reinstall/uninstall/data-preservation smoke passed. It predates schema 73 and the theme route fix.
- The first managed smoke encountered a PowerShell module autoload problem. The runner now uses pwsh, consistent with the existing installer tests, and passed. The first isolated test installation was cleaned up through the managed uninstaller.

## 2026-12-19 integrated workspace verification

- Root full regression .data/root-review-knowledge.log passed 45 installed-browser tests and 1,222 other tests, with 6 skipped and zero failures. The final rationale hardening was separately verified by 53 focused passes, 1 Docker-gated skip, and 2 gate tests.
- Web regression .data/web-review-final.log passed 517/517. Root and web typechecks and production web build passed. Large web chunk warnings remain.
- Knowledge refresh production Edge smoke passed using an isolated database and synthetic local workspace, including a real 60-second scheduled scan, keyboard approval and disable. The initial smoke needed navigation and foreground-tab fixes.
- Production Edge personal-workspace smoke passed with persisted Activity decisions and exact task navigation. The task fixture does not establish live model inference.
- Production Edge spoken-turn smoke passed with real local Whisper and a fake microphone fixture. Report confirmation smoke passed with seeded sources. Neither establishes physical audio or factual truth.
- Architecture, inventory, technology and acceptance checks passed their structural checks. The acceptance report still shows 104 partial requirements and 19 unverified phases, with releaseReady false.

## 2026-12-19 research and distributed recovery

- Root full regression .data/root-context-final.log passed 45 installed-browser tests and 1,231 other tests, with 6 skipped. It predates c3e546d. The post-change focused run .data/remote-provider-final-focused.log passed 21/21, and root and web typechecks passed.
- The source-context and holdout focused run .data/research-context-focused.log passed 18/18. The report browser journey passed with seeded sources and verified context. The standalone claim-review browser smoke passed using a real native workspace and seeded task claims.
- The synthetic lexical holdout evaluated 14 memories across two projects and 12 queries at k=4. Recall 1.0000, MRR 0.9167 and nDCG 0.9385. No semantic provider was used.
- Live Ollama qwen2.5:1.5b passed chat, SSE, structured JSON and tools. FreeLLMAPI auto passed chat and SSE, with structured and tool requests each timing out at 45 seconds. OmniRoute catalog returned 200 and chat returned 429. Credentials and response content were not logged.
- Production Windows candidate .data/release-6e4dd96 passed inventory verification for 10,456 files and seven SBOMs, installed runtime/CLI/SQLite restart, and managed install/reinstall/uninstall/data preservation on this host. Manifest SHA256 b6c2f193b423a48953bc1d14677f7ce0667a254b99523a4d7c0e55898f996dbc. It predates schema 75 and later UI changes.
- Root and web production dependency audits reported no known vulnerabilities. Web production builds continue to warn about large chunks.

## 2026-12-19 wake follow-up

Web regression passed 523/523 in .data/web-wake-final.log. Focused voice tests, web typecheck and production build passed. The production CDP smoke verified keyboard consent, microphone start, cancellation and no external requests or automatic send. The synthetic Windows voice did not trigger the wake phrase, so browser follow-up transcription remains unverified.

## 2026-12-19 terminal, notification and engineering checks

- Focused terminal, Notepad transport, notification and staged scan checks passed. The final notification suite passed 7/7, including real Windows ACL checks, safe staging recovery, cleanup and project deletion recovery.
- Remote worker and staged scan run passed 36 tests with one skipped. Isolated Node protocol subprocess tests passed. The three Docker integration tests were skipped by default and an explicit run failed because the Docker engine pipe was unavailable.
- Web regression passed 526/526 in .data/web-schema77-final.log. Root and web typechecks passed. Production CDP verified quick-task committed-response loss and idempotent retry. Notification save passed production CDP before the cleanup extension.
- The real Windows Notepad probe launched the installed package but could not establish exact-child window identity. The full edit/save workflow remains unverified.

The full root suite passed 45 browser tests and 1,259 other tests, with six skips. The run began before bdadc18 and 113d81a. Focused provider deadline and Git metadata tests passed after those changes. The provider tests use controlled transports, and the Git tests use real isolated repositories.

## 2026-12-19 live semantic evaluation and Windows package

- Live Ollama `nomic-embed-text:latest` evaluated 14 synthetic queries across two isolated projects. Semantic recall@4, MRR and nDCG@4 were 1.0000, compared with lexical 0.6429, 0.5952 and 0.6071. The model digest and dataset hash are recorded in evidence/semantic-memory-holdout-2026-12-19.json. This small synthetic holdout is not a general quality guarantee.
- Production CDP passed notification save, cancel removal and confirmed cleanup with durable status. Codex snapshot cancellation and semantic evaluation focused tests passed 4/4.
- Windows .data/release-113d81a inventory passed with 10,462 files and seven SBOMs. Manifest SHA256 b2f1f9d915d27784e64191d2adfc1da501968101cd354e2906bb74518332b279. Installed runtime and managed install, repeat, uninstall and data preservation passed on this host. The package predates abe44c9 and later source changes. Clean-machine signing remains open.

## 2026-12-19 chat, research, voice and Home follow-up

- Root typecheck and seven focused chat tests passed. The full root regression is running in .data/root-chat-provenance.log.
- Eight remote source and five web research tests passed using controlled transports. Root and web typechecks passed.
- Forty-four focused voice tests passed. Synthetic 9 kHz output RMS was approximately 0.000043 for input RMS 0.354. Physical capture and recognition remain unverified.
- Home draft, composer, workspace and voice focused run passed 32 tests. Gateway state test and web typecheck passed. Browser lifecycle verification remains in progress.

## 2026-12-19 Activity and engineering follow-up

- Full root regression .data/root-chat-provenance.log passed 45 browser tests and 1,272 other tests with six skipped. It predates the later Git and nested guidance changes, which passed focused real Git 3/3 and workspace instruction 5/5 tests.
- Full web regression .data/web-home-drafts.log passed 538/538 before the Activity follow-up. Production CDP Home drafts passed with real task creation, held response, navigation, project switching and disconnect. Production Activity CDP passed real task states, bounded summary, keyboard navigation, Inbox counts and scoped presence using a controlled clarification adapter. A singular label fix is being rechecked.
- Architecture, inventory, technology and structural acceptance checks passed. Acceptance still reports releaseReady false.

## 2026-12-19 research, voice and worker follow-up

- Focused Home and Activity tests passed 17/17. Focused voice tests passed 12/12. Distributed worker tests passed 16/16 for transport cancellation and 18/18 for legacy job quarantine. Research planning tests passed 3/3 and web research tests passed 7/7. Both typechecks passed.
- The isolated Windows candidate passed inventory verification for 10,463 files and seven SBOMs. Managed WebView2 startup and authenticated Developer navigation passed with the debug native shell. Release-shell verification is in progress. Source changed during packaging, so the candidate is not a byte-for-byte checkpoint build.
- Full root and web regression logs are .data/root-research-followup.log and .data/web-research-followup.log. These are in progress.

## 2026-12-19 incremental knowledge and runtime follow-up

- Full root regression passed 45 browser tests and 1,282 other tests, with six skipped. Full web regression passed 556/556. The run predates c5636bb and later changes. Logs are .data/root-research-followup.log and .data/web-research-followup.log.
- Real local Ollama incremental knowledge probe passed with two initial chunks and one changed chunk embedded on rebuild, plus a readiness probe per build. Thirteen focused semantic tests and root typechecking passed.
- Production CDP local research planning passed with zero requests to the isolated search fixture and no inference. The actual Windows release executable passed managed startup and authenticated Developer navigation. The package was built while other files changed.
- Ten focused knowledge-event and speech tests passed, and web typechecking passed. Production CDP background index invalidation verification is in progress.

## 2026-12-19 privacy and MCP verification

- Root focused privacy, remote worker and Git boundary tests passed 11/11. Root typecheck passed.
- MCP content and existing transport tests passed 9/9, using real subprocess and loopback HTTP fixtures. Web MCP, semantic memory and list coordinator tests passed 11/11. Root and web typechecks passed after correcting an unused parameter.
- Clean source 96f4a11 produced .data/release-clean-96f4a11. Inventory verification passed for 10,464 files and seven SBOMs. Manifest SHA-256 is 9f6b39ad8d47fc2655861956ca6a3a9c4b0979b6c20465d6e74b428dfb232f99. Isolated managed native startup, WebView2, DPAPI unlock and Developer navigation passed. The package covers that source revision only.

## 2026-12-19 MCP and memory follow-up

- Six focused backend memory tests and five web request tests passed. Root and web typechecks passed.
- Twenty-two MCP and worker tests passed, including actual loopback cancellation during a privacy change, real subprocess pagination and HTTP fixtures. Three OpenAPI coverage checks passed.
- Production web build and both direct-CDP smoke scenarios passed. The MCP server and embedding service were isolated local fixtures. Build reports large JavaScript chunks.

## 2026-12-19 latest follow-up evidence

- Full web suite passed 575 tests before subsequent video changes. Video and voice focused tests and web typechecks passed. Production browser checks for speech lifecycle, camera review and video preview passed with the limits described in PROGRESS.md.
- Full root run .data/root-recovery-followup.log had 1,314 passed, 7 skipped and 3 migration-version failures while schema 78 was under development. The focused schema-78 memory, terminal and tools suites subsequently passed 21/21. A fresh full root run is in .data/root-schema78.log.
- Focused knowledge/engineering checks passed 10 with 5 skipped. The skipped checks require Docker. Real ConPTY shutdown and remote privacy recovery tests passed after repair.
- Live provider probe passed all four capabilities for Ollama and FreeLLMAPI. OmniRoute returned HTTP 429 on inference; its catalog was available. No credential values were recorded.

## 2026-12-19 schema 78 follow-up

- .data/root-schema78.log passed 1,320 tests with seven skipped and one failure. The failing cross-capability test expected unrelated memory fallback. The corrected focused test passed at bf8ed4c.
- .data/root-final-followup.log is the next full root run. The run began before the latest remote audit changes.
- Production Edge FTS recall passed with a local fixture provider. It does not establish live model quality.

## 2026-12-19 subsequent verification

- .data/web-gateway-final.log passed 584/584 web tests before the final voice fetch and smoke selector changes.
- .data/root-final-followup.log passed 1,321 with seven skipped and one route-publication failure. The focused route and source recheck tests passed after repair.
- .data/root-gateway-followup.log ran during API edits and failed with 12 tests against an intermediate voice route state. The stable focused voice/terminal tests passed 12/12, and the affected knowledge and image suites passed separately. A new full run is required.
- Real local Whisper and Kokoro production CDP passed with pinned asset digest enforcement and test audio. Physical microphone and speakers remain unverified. All 12 installed model assets passed the SHA-256 verifier.
- A clean 2a4a2a5 Windows release contained 13,332 verified files and seven SBOMs. Managed install, status, runtime, CLI, uninstall and data preservation passed on this host. Publisher signing and clean-machine testing remain open.

## 2026-12-19 real container verification

- Docker Desktop was started and the pinned local image identity verified. The first opt-in run exposed an orphan-recovery race in the test fixture. After 99678ba, .data/docker-engineering-retry-20261219.log passed 18/18 with no skips, including real TSX success/failure and stale-source checks.
- The full .data/root-checkpoint-389f960.log passed 1,356 non-browser tests with eight default skips. The isolated browser suite passed 44/45 and failed one frame-tree test with BROWSER_CHILD_FRAME_TREE_INVALID. Investigation and repeat verification are pending.

## 2026-12-19 recovery and resilience

- .data/root-checkpoint-9285e6e.log passed the installed-browser suite 45/45. Remaining root tests were still running when this record was written. This run began before the latest worker and quiet-hour edits.
- .data/web-checkpoint-e86235a.log passed 590/590. Speech section production CDP passed with real local Kokoro synthesis. The first smoke cleanup encountered a Windows file lock, then bounded retry and owned-process shutdown produced exit 0.
- Quiet-hour and worker recovery focused tests passed 3/3 after moving the new tests into independent files. The agent also ran 22 quiet-hour and 17 worker focused tests. Root typecheck passed.
- .data/release-verified-99678ba.json verified 13,343 files and seven SBOMs. .data/release-smoke-99678ba.log passed managed install, runtime, CLI, uninstall and separate data preservation. This host-only package predates the latest changes.

## 2026-12-19 independent review and recovery follow-up

- .data/root-checkpoint-9285e6e.log passed 45 browser and 1363 other tests with nine skips. It began before the quiet-hours and distributed-worker changes, which passed focused tests.
- .data/root-checkpoint-8009cee.log passed 45 browser and 1367 other tests with nine skips and one failure in the coordination serialization test. The isolated rerun passed. The test relied on short wall-clock leases and did not drain pending promises on failure. 6776499 and 8aad409 add a deterministic barrier and cleanup. Five repeated agent runs passed 60 tests, and the final split test files passed 6/6.
- Independent review passed 15 focused tests with root typecheck. Distributed Ollama cancellation passed 14 focused tests. Research diversity passed 10 and source metadata passed 11 backend tests. Voice passed 36 focused tests, production build and local Whisper CDP with synthetic input.
- .data/release-verified-4690400.json verified 13345 files and seven SBOMs. .data/release-smoke-4690400.log passed managed install, runtime, CLI, uninstall and data preservation on this host. Later changes are outside this package.

## 2026-12-20 workspace and dataset verification

- f286d79 passed 2 focused gateway declaration tests and root typecheck using controlled discovery responses. Live capability verification remains separate.
- 93bdee9 passed 3 focused preview tests and a real production Edge CDP local profiling consent smoke. No file upload occurred before consent.
- e8f174f passed 19 focused Home/navigation/preview tests, both typechecks, production web build and real Edge CDP navigation smoke. The initial Home count test failed after review tasks were included in active counts; the count was restored to its prior meaning and rerun passed.
- .data/web-checkpoint-e8f174f.log passed 597/597 web tests. Production build reports existing large chunk warnings. Full root regression .data/root-checkpoint-ad25fc3-rerun.log is in progress and began before f286d79.

## 2026-12-20 regression and follow-up

- .data/root-checkpoint-ad25fc3-rerun.log exited 0 with 45/45 browser tests and 1385/1394 other tests, with 9 skipped. The run began before f286d79 and 542c1a7; those later routing changes passed 24 focused regression tests and root typecheck.
- 9117b26 passed 14 focused Home tests and web typecheck before the final test-fixture label adjustment. The earlier full web run passed 597/597 at e8f174f, before 9117b26.


## 2026-12-20 provenance and recovery checkpoint

8e16460 passed 53 focused root tests and 11 focused web tests, both typechecks and production web build. The first full web run failed two assertions due to the new nullable field. b6ef1bd restored compatibility and 55 API tests passed. The full 606-test web rerun passed before b6ef1bd. 4a83da1 passed focused worker recovery checks; the agent reported 25/25 related tests. 410b051 passed 14 focused voice tests with controlled capture. A fresh web regression and isolated root regression are running. Live provider checks recorded in .data/provider-capabilities-20261220.json and .data/gateway-inference-20261220.json show variable gateway availability.


## 2026-12-20 worker and voice recovery

Full root at 8e16460 passed 45 browser and 1409 other tests, skipped 9, and failed 2 daemon fixture assertions. 5b83298 repaired the fixtures and all 6 daemon tests passed. A fresh isolated root run is in progress. The 410b051 web run passed 608/608 and the production build. A later type error was fixed in 0235c8c and web typecheck passed. The current web run initially failed one MCP error assertion, now corrected. Production build with the current UI passed. Wake microphone selection passed Edge CDP with synthetic devices. 4a83da1 and bbf48d7 covered worker cancellation and real loopback model transport. Clean 0235c8c Windows packaging is in progress.

## 2026-12-20 gateway, privacy, voice and mobile search

- .data/root-c7844ba.log exited 0 with 45/45 browser tests and 1,439/1,448 other tests passed, nine skipped. Later source changes are not covered by that full run.
- .data/focused-contracts.log passed 8/8. The final credential fixture and gateway contracts passed 4/4. MCP cancellation passed focused subprocess and loopback HTTP tests. Root typecheck passed.
- Workspace and knowledge filtering passed 32 focused tests before fixture adjustment and a final focused integration test. Historical retrieval privacy passed 2/2 after fixture adjustment. The stored historical index is unchanged.
- .data/web-test-voice-timing.log passed 619/619. Web typecheck and production builds passed with existing large-chunk warnings. .data/smoke-speaker-routing.log, .data/smoke-audio-preview-ownership.log and .data/smoke-mobile-search.log passed production Edge checks. Audio hardware and acoustic output were not exercised.
- Staged credential scans passed for each source checkpoint after generated credential-shaped test fixtures replaced static synthetic values. Benchmark comparison under concurrent load exceeded startup budgets, while the earlier idle benchmark passed.

## 2026-12-20 research, release and accessibility

- Research origin diversity passed five backend and three web focused tests, plus both typechecks. Saved-source ranking passed five focused tests including existing regressions, and root typecheck.
- Real Git status privacy passed 12 focused Git/terminal tests. Native developer filename privacy passed seven focused tests with no skips. Both root typechecks passed.
- Dark theme generation check and two focus tests passed. Production Edge verified dark and light persistence and computed focus styling with a forced pseudo-state. The production web suite passed 622/622 before the final task focus and search status changes.
- Production Edge mobile workspace smoke passed at 320px and 390px. Exact task search focus passed with a seeded task. Search status passed five focused tests and web typecheck.
- .data/release-verified-1fc3fde.json verified 13,353 files and seven SBOMs, manifest SHA-256 7f331a2079010757cba29aabc8965f0c2e6a22ef51775eaaa99c739fd33584fa. Managed install/runtime/CLI/uninstall and data preservation passed on this host. The later installer integrity checks passed the real PowerShell installer fixture.
- .data/root-1fc3fde.log is running. Clean-machine signing, physical audio and external deployment remain unverified.

## 2026-12-20 activity, scheduling, recovery and voice checkpoint

- 1fc3fde full root regression passed 45 browser and 1,444 other tests, with 9 skipped. The e1e262f full root run is in .data/root-e1e262f.log.
- Production Edge search failure/retry smoke passed with controlled 503 responses. The web regression at 851d811 passed 627/627; both typechecks passed.
- Terminal Git policy and terminal API tests passed, including real repository filter/include rejection. The schedule and memory slices passed 25 and 13 focused tests respectively. Activity stream replay/admission passed 5/5; web retry checks passed 3/3.
- Research provenance passed 10 focused tests. Voice passed 39 focused tests using controlled capture. Remote worker recovery passed 80 tests including real TLS. Installer schema validation passed focused tests and the PowerShell fixture suite.
- Clean release verification from 851d811 is running. All source checkpoints passed staged secret scanning.

## 2026-12-20 engineering recovery and release evidence

- e1e262f full root passed 45 browser and 1454 other tests with 9 skipped. The 269239f run had two failures. The focused repair run passed 23/23.
- Web typecheck, production build and 631/631 web tests passed. Production Edge navigation, Markdown math and code controls passed. Real Edge patch rejection and interrupted recovery smokes passed with isolated native workspace fixtures. One Edge run reported a retained isolated browser profile.
- Native workspace recovery passed 9/9 including a real cross-process SQLite claim and recovery. The runtime release policy passed 4 focused tests and the Windows installer fixture.
- Clean 851d811 Windows release verified 13356 files and seven SBOMs. Managed lifecycle and data preservation passed on this host. Full release acceptance remains false.
- .data/root-7deb5a0.log is running. Acceptance reports 104 partial requirements and 19 unverified phases.

## 2026-12-20 task review and research checkpoint

- 7deb5a0 full root passed 45 browser and 1471 other tests, with 9 skipped.
- 29f38ed web typecheck and 633/633 tests passed. Production build and Edge task pagination smoke passed. The smoke used 120 native proposals and no model inference.
- 0bb52c8 passed 21 focused research tests and typechecking.
- 29f38ed clean Windows release build is running.

## 2026-12-20 follow-up and release verification

- Clean 29f38ed Windows inventory verified 13,367 files and seven SBOMs, manifest SHA-256 `3c334e0bef6557af749171865e47c5948de68d44ef92c55de054f2b7d59d0add`. Managed install, idempotence, status, runtime/CLI, uninstall confirmation and separate data preservation passed. This package predates the PE validation change.
- Microphone cancellation 34/34 focused tests and web typecheck passed. Physical audio remains unverified.
- PE validation 6/6 focused tests, root typecheck and Windows installer fixture passed. Actual 29f38ed binary headers passed standalone inspection. Publisher signing remains unverified.
- Follow-up eligibility 20+5 root and 3 web focused tests passed. Research selection 6 root and 13 web focused tests passed. Web regression at e124c11 passed 642/642. Root regression at 9ccfd89 is running.
- Synthetic live Ollama and FreeLLMAPI chat, stream, structured and tool probes passed. OmniRoute discovery passed and chat returned HTTP 429, opening the circuit. No project content or credentials were logged.
# 2026-12-20 integrated workspace verification

- `881b829` web regression passed 653/653, root and web typechecks passed, and the production web build passed with existing large-chunk warnings.
- Production Edge/CDP passed semantic search with a synthetic loopback embedding endpoint, plan file-evidence editing, Developer panel keyboard/pointer resizing and persistence, and exact Activity artifact navigation. These checks do not establish production model inference.
- Rust UIA tests passed 3/3 and the release sidecar built. The live owned WinForms probe verified checkbox toggle, radio selection and stale-state rejection.
- Focused plan tests passed 28/28 and Windows UIA/API tests passed 16/16. The Windows installer fixture passed byte-identical reinstall, upgrade, rollback, pin and corruption checks.
- The earlier `238265d` root run had two stale workspace-identity test expectations. These were corrected and 8/8 focused tests passed. The full updated root run is in `.data/root-current-slices.log`.
- The `5f11e99` Windows package inventory passed, but managed smoke found repeated-install byte instability. The fix is in `881b829`; the fresh build and smoke logs are `.data/build-release-881b829.log`, `.data/verify-release-881b829.log` and `.data/smoke-release-881b829.log`.
