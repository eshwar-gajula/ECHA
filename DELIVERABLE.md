# ECHA --- Final product deliverables and acceptance contract

This describes the expected output, not an assertion that ECHA has been implemented. All 104 gates in ECHA.md apply.

## Product experience

A single installable Windows assistant with a ChatGPT-style conversation workspace, Codex-style developer workspace, persistent personal agents, JARVIS-style voice, project library, plugin directory, model settings, artifact editor and live execution dashboard. A responsive web client and CLI use the same backend. Every visible control performs a real operation or clearly indicates an unavailable dependency.

## Release inventory

  -------------------------------------------------------------------------------------------------------------------------------------
  Deliverable                             Required evidence
  --------------------------------------- ---------------------------------------------------------------------------------------------
  Windows desktop and Shell integration   Installer, launch/uninstall test, screenshots, existing functionality regression

  Backend, CLI, web and daemon            Build artifacts, startup instructions, API contracts, restart test

  Hybrid intelligence                     Live gateway probes, local model benchmarks, routing and privacy tests

  Harness and multi-agent execution       Real task traces, delegation, cancellation and recovery

  MCP, plugins, connectors, skills        Lifecycle tests, sample plugin and skill, authorized live integration evidence

  CDP and Windows UIA                     Real Chrome/Edge and native Windows workflow recordings or logs

  Memory and research                     Recall, deletion, scoped retrieval and source citation evidence

  Voice and multimodal                    Audio latency, interruption, concurrent task and modality tests

  Artifacts and dynamic UI                Editable DOCX/XLSX/PPTX, PDF, code, chart and interactive component samples

  Persistent agents and automations       Scheduled task, event trigger, UI-closed execution and recovery

  Cloud and workers                       Deployment configuration, authenticated worker tests, live deployment evidence if available

  Security and operations                 Threat model, approval tests, audit logs, SBOM, backup/restore and performance report

  Documentation                           Architecture, API, user guide, plugin SDK, deployment, troubleshooting, limitations
  -------------------------------------------------------------------------------------------------------------------------------------

## End-to-end release scenarios

1.  Chat: stream a response, edit a message, branch, reload and recover history.
2.  Engineering: implement a feature in a fixture repository, run lint/typecheck/build/tests, independently review and present diff and evidence.
3.  Browser: use direct CDP to navigate a local test application, complete a form and verify its state.
4.  Windows: use UIA to open Notepad, enter text, save an authorized file and verify contents.
5.  Personal agent: schedule an authorized task, close the UI, restart daemon and verify exactly-once logical completion.
6.  Voice: interrupt speech, delegate an engineering task and continue conversation during execution.
7.  Research: compare credible sources and produce a cited report with working references.
8.  Artifacts: generate and edit a document, spreadsheet with formulas, presentation and PDF; reopen and validate.
9.  Plugins: install an approved sample, use its skill and MCP tool, revoke access and verify rejection.
10. Memory: recall a preference across sessions, correct it, delete it and verify project isolation.
11. Security: reject injected instructions, unauthorized paths and unapproved sensitive operations; verify emergency stop.
12. Routing: switch local/cloud modes, simulate quota exhaustion, confirm no local-only leakage and recover from provider failure.
13. Workers: assign a task, disconnect a worker, recover safely and reject revoked credentials.
14. UI: test keyboard navigation, responsive layouts, live task progress, approval modes, artifact previews and actual environment badge.
15. Performance: profile startup, RAM, VRAM, CPU, response and voice latency on target hardware; compare against agreed baseline budgets.

## Requirement-by-requirement release gates

-   **001 --- Your role:** Produce verified changes, decisions and evidence for every requirement.
-   **002 --- Product objective:** Demonstrate cross-capability tasks through one conversation; functional equivalence is the target, not proprietary model parity.
-   **003 --- Existing project:** Create a traceability matrix with requirement IDs, source, implementation, tests, evidence and status; resolve conflicts explicitly.
-   **004 --- Engineering references:** Verify compatibility and distinguish public architectural patterns from proprietary unknowns.
-   **005 --- Architectural principles:** Enforce dependency boundaries and demonstrate provider replacement without UI changes.
-   **006 --- Complete architectural layers:** Document component, sequence, trust-boundary and deployment diagrams; test cross-layer contracts.
-   **007 --- Complete subsystem inventory:** Map all 50 to modules, owners, APIs and tests; no empty service shells.
-   **008 --- Primary technologies:** Pin compatible versions, maintain lockfiles and SBOM; build reproducibly on Windows.
-   **009 --- Hybrid model architecture:** Run real endpoint probes and representative requests; unavailable providers visibly disabled.
-   **010 --- Specialized local models:** Measure accuracy, latency, RAM/VRAM; never entrust authorization to a model.
-   **011 --- Model registry:** Test discovery, stale cache, unsupported modality and provider removal.
-   **012 --- Intelligent model routing:** Local-only must never leak data to cloud; simulate outages and exhausted quotas.
-   **013 --- Inference optimization:** Profile under concurrent UI, voice and engineering load; avoid OOM and UI freezes.
-   **014 --- Model development and evaluation:** Hold-out regression suite; document licenses, dataset consent and reproducibility.
-   **015 --- Core agent runtime:** Expose typed run API; replay a recorded task without repeating side effects.
-   **016 --- Autonomous execution loop:** Complete multi-step tasks without routine user intervention; stop on budget or genuine blocker.
-   **017 --- Agent execution states:** Kill/restart mid-task; resume safely without duplicate effects.
-   **018 --- Planning engine:** Test cycles, failed dependencies, cancellation and partial completion.
-   **019 --- Context engine:** Preserve constraints after compaction; isolate project and temporary contexts.
-   **020 --- Prompt composition engine:** Test malicious instructions embedded in retrieved data and tool outputs.
-   **021 --- Tool-calling orchestration:** Reject malformed calls and unauthorized actions before dispatch.
-   **022 --- Supervisor architecture:** Demonstrate parallel tasks and supervisor recovery from specialist failure.
-   **023 --- Specialist agents:** Verify isolation and role-specific evaluations.
-   **024 --- Agent communication:** Test conflicting results, recursive delegation and cancellation propagation.
-   **025 --- Unified tool registry:** All tool calls pass a common policy and audit gateway.
-   **026 --- MCP infrastructure:** Test against real compatible servers; isolate untrusted server processes.
-   **027 --- Plugin architecture:** Test lifecycle including failed update rollback and revoked permissions.
-   **028 --- Plugin directory:** Real lifecycle actions, not decorative cards; show unavailable integrations clearly.
-   **029 --- Connectors:** Test read/write scopes, expiry, disconnect and actual authorized accounts when available.
-   **030 --- Skills engine:** Demonstrate skill selection and resource loading without loading every skill into context.
-   **031 --- Persistent memory:** Demonstrate cross-session recall and temporary-session exclusion.
-   **032 --- Memory processing pipeline:** Test contradictory updates, sensitive exclusions and restart-safe consolidation.
-   **033 --- Memory retrieval:** Measure retrieval precision and prevent cross-project leakage.
-   **034 --- Memory controls:** Verify deletion and correction; never claim unverified permanent removal.
-   **035 --- Research engine:** Verify citations resolve and support claims; handle paywalls and unavailable sources honestly.
-   **036 --- Document intelligence:** Test tables, scanned pages, malformed files and large inputs; prevent parser abuse.
-   **037 --- Knowledge management:** Detect file changes/deletions and update indexes without stale access.
-   **038 --- Browser automation architecture:** Test actual browser connection and version negotiation; no Playwright/Selenium dependency.
-   **039 --- CDP domains:** Contract tests against installed browser versions and capability failures.
-   **040 --- Browser capabilities:** Complete real local test-site workflows including uploads and downloads.
-   **041 --- Browser interaction loop:** Test dynamic pages and stale element recovery without blind repeated clicks.
-   **042 --- Browser security:** Reject unauthorized attachment and prevent public debugging endpoints.
-   **043 --- Windows automation architecture:** Verify real Windows integration; do not claim Linux mocks prove Windows functionality.
-   **044 --- Windows UI Automation:** Test Notepad, Explorer and representative native dialogs in an authorized session.
-   **045 --- Native Windows capabilities:** Report unsupported hardware/API states accurately; verify system changes through readback.
-   **046 --- Visual computer interaction:** Test scaling and focus changes; stop when target confidence is insufficient.
-   **047 --- Windows execution boundaries:** Test blocked privileged actions and emergency cancellation.
-   **048 --- Engineering environment:** Complete real feature and bug-fix tasks in fixture repositories.
-   **049 --- Repository intelligence:** Test nested instructions and changed-file indexing.
-   **050 --- Terminal engine:** Test long-running process cancellation and exit-code fidelity.
-   **051 --- Git engine:** Test dirty worktree preservation and rollback of agent-owned edits.
-   **052 --- Autonomous development workflow:** Deliver a working feature with actual command logs and reproducible evidence.
-   **053 --- Independent engineering verification:** Seed defects and confirm reviewer detects them.
-   **054 --- Dot-like personal agents:** Create two agents with isolated goals and demonstrate persistent task continuation.
-   **055 --- Background daemon:** Close UI and restart daemon; verify task continuity and visible controls.
-   **056 --- Automation engine:** Test DST, duplicate events, offline recovery and disabling schedules.
-   **057 --- Durable execution:** Crash during a side effect; avoid unsafe automatic replay.
-   **058 --- Proactive assistance:** Demonstrate event-triggered action and immediate revocation.
-   **059 --- Voice architecture:** Voice stays responsive while a coding task runs.
-   **060 --- Audio processing:** Measure first-audio latency and barge-in; test device disconnect.
-   **061 --- Conversational voice behavior:** Demonstrate voice command delegating work while conversation continues.
-   **062 --- Voice privacy:** Verify microphone stops and no cloud transfer in local-only mode.
-   **063 --- Multimodal input:** Test each supported modality and graceful unsupported cases.
-   **064 --- Multimodal output:** Open generated files with appropriate parsers and render previews.
-   **065 --- Image capabilities:** Verify actual image output and reference deletion; no fabricated provider success.
-   **066 --- Application interface:** Run CDP screenshots at desktop/mobile widths and native UIA smoke tests; no dead navigation or fake buttons.
-   **067 --- Conversation experience:** Test streaming cancellation, reload, branches, attachment errors and keyboard-only use.
-   **068 --- Rich response rendering:** Test malformed markdown, long streams, XSS and citation navigation.
-   **069 --- Dynamic generative UI:** Reject unknown components/actions and malicious scripts; test real interactive calculator and form.
-   **070 --- Artifact workspace:** Create, edit, reopen and export artifacts; verify structure and visual quality.
-   **071 --- Developer workspace:** Run a full engineering task through UI and verify actual files/build results.
-   **072 --- Project workspaces:** Test project isolation and reopening after restart.
-   **073 --- Voice interface:** Test voice UI with simultaneous background task and mic denial.
-   **074 --- Agent dashboard:** Test live event updates and actionable failure/approval controls.
-   **075 --- Accessibility and performance:** Profile cold/warm startup and long sessions; target responsive UI on specified laptop and record actual results.
-   **076 --- Local execution:** Verify local path and native execution; never confuse cloud container with laptop.
-   **077 --- Cloud execution:** Deploy only to authorized available infrastructure; document actual cost and uptime limitations.
-   **078 --- Remote workers:** Test disconnect, duplicate assignment and revoked worker access.
-   **079 --- Execution environments:** Test filesystem/network boundaries and environment mismatch.
-   **080 --- Security architecture:** Threat model and adversarial tests across IPC, tools, plugins and workers.
-   **081 --- Approval system:** Test policy decisions, scope expiry and revocation; never bypass OS or third-party controls.
-   **082 --- Prompt-injection defense:** Run injection fixtures including malicious webpages and tool descriptions.
-   **083 --- Secrets management:** Scan logs/artifacts for secret leakage; test revoked credentials.
-   **084 --- Privacy controls:** Test data routing and deletion across storage and indexes.
-   **085 --- Authorized cybersecurity capabilities:** Use owned lab fixtures; reject out-of-scope targets.
-   **086 --- Reliability engine:** Fault-inject provider outages, crashes and exhausted budgets.
-   **087 --- Verification engine:** Prevent success status without evidence; retain reproducible verification records.
-   **088 --- Observability:** Trace a task end-to-end and verify no secrets in telemetry.
-   **089 --- Performance engineering:** Compare baseline and release under representative workloads; document regressions.
-   **090 --- Persistence schema:** Test migrations from existing data, integrity and restore.
-   **091 --- Event architecture:** Test reconnect, ordering, duplicate delivery and replay.
-   **092 --- API architecture:** Generate API docs and run contract/auth tests.
-   **093 --- Proposed monorepo:** Document module dependency graph and actual repository mapping.
-   **094 --- Testing strategy:** Publish commands, logs, pass/fail/skip counts and environment for each suite.
-   **095 --- Agent evaluation framework:** Version datasets and compare model/router/harness regressions; include negative cases.
-   **096 --- Phase-level testing:** Gate phase completion on requirements and evidence, not count alone; document blocked tests.
-   **097 --- Development phases:** Each phase: scope, dependencies, implementation, tests, evidence, review, checkpoint and status. Continue independent work if an external dependency blocks a feature.
-   **098 --- Operating instructions:** Do not stop after a plan; produce actual incremental changes and evidence.
-   **099 --- Progress management:** A fresh session can continue without relying on conversation history.
-   **100 --- Failure handling:** Demonstrate recovery without infinite loops or hiding errors.
-   **101 --- Completion discipline:** Every completion claim links to code and reproducible evidence.
-   **102 --- Final deliverables:** Produce release manifest and verify installation on supported Windows environment.
-   **103 --- Final product acceptance:** Run end-to-end acceptance scenarios in DELIVERABLE.md; external dependencies remain explicitly blocked until verified.
-   **104 --- Final directive:** Release only when mandatory acceptance criteria pass; disclose remaining limitations and evidence.

## Release decision

All mandatory requirements must be implemented and verified. Conditional external capabilities require real credentials, hardware or hosting; label unavailable integrations blocked rather than passed. Record actual commands, environment, exit codes, test counts, screenshots or artifacts, known failures and reproducible steps. No placeholders, fabricated success or test-count padding. Up to 100 meaningful tests per phase as appropriate. Final report must distinguish verified, partial, blocked and not started. Do not label a partial build a complete release.
