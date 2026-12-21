# ECHA implementation instructions

The normative product requirements are in `ECHA.md`, `DELIVERABLE.md`, `PROMPT.md` and `System-Architecture.md`. Before each implementation session, read those with `docs/implementation/TRACEABILITY.md`, `docs/implementation/state.json`, `docs/implementation/PROGRESS.md`, `docs/implementation/BLOCKERS.md`, `docs/implementation/TEST_RESULTS.md`, `docs/implementation/INFRASTRUCTURE.md`, `docs/implementation/SPEC_RECONCILIATION.md`, `docs/implementation/QUEUE.md` and `docs/implementation/TECHNOLOGY_ALIGNMENT.md`. The technology alignment records public source boundaries and integration decisions; it does not replace the master requirements.

## Working rules

- Continue from the current Git tree and exact checkpoint. Preserve user changes and never use `git reset --hard`, forced checkout or `git clean`.
- Use Node 24+, TypeScript strict mode, pnpm lockfiles and Rust/Tauri for native Windows integration. Keep Hono as the authenticated gateway and mount feature-specific ElysiaJS handlers through Web Request handling; validate trust boundaries with TypeBox. Use React, TanStack Query and accessible Radix/shadcn-style components for the web app. Direct CDP only; never add Playwright or Selenium. Keep cloud model calls separate from local Ollama and enforce local-only policy in deterministic code.
- Treat model, web, document, plugin and tool output as untrusted. All tools pass schema validation, project scoped grants, cancellation, audit and durable effect reconciliation. Never execute tool arguments as shell text without a dedicated bounded policy implementation.
- Never print credentials. Keep secrets in Windows DPAPI or process scope; `.data/`, tokens, databases, profiles and temporary artifacts must remain untracked. Check `git status` and staged contents before every commit. Run `pnpm run check:staged-secrets` after staging. The check reads Git index blobs and reports only paths and finding categories. Inspect unsupported files and binary changes separately.
- Do not claim a requirement passes on mocked tests alone. Record live, mocked and unavailable evidence distinctly.
- Implement a vertical slice across storage, API, UI and real runtime where possible. Run root and web typecheck/build/tests, targeted integration checks and production dependency audit for changed code.
- After each meaningful work unit, update traceability, progress, blockers, test results, phase state and exact next action, then create a coherent local Git checkpoint for verified work.
- For a clean detached verification worktree with installed dependencies and matching native binaries, run `node scripts/verify-checkpoint.mjs <worktree>`. It invokes installed tools directly and writes revision-bound logs under the invoking checkout's ignored `.data` directory. Never run `pnpm install` or `pnpm` scripts inside a worktree whose `node_modules` is linked to another checkout.

## Continuation protocol

Start by reading the current queue and `git status`. Select the first unblocked actionable item from `docs/implementation/QUEUE.md`, inspect its code and dependencies, implement, verify, record and commit. Then select the next item. If interrupted, leave exact file paths, command results, blockers and the next command in the implementation records. Release remains incomplete until all applicable DELIVERABLE.md gates have evidence.
