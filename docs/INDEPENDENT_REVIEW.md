# Independent workspace review

The independent review worker analyzes a bounded snapshot of authorized workspace sources. It reports file paths, line numbers, rule identifiers and severity. Source text and compiler diagnostic messages are excluded from findings.

The TypeScript module review includes diagnostic 2367 under `local-type-mismatch`. This catches comparisons between types that TypeScript considers disjoint, such as checking for `paused` inside a branch already narrowed to `running`. The same rule also covers selected assignment and argument type mismatches. A finding is a prompt for review of the reported location.

The compiler uses captured sources with a fixed set of options and no standard library declarations. External packages, project-specific compiler settings, dynamic values and uncaptured files can affect results. The worker does not execute code or prove runtime reachability, and a clean report cannot establish the absence of defects. Validate findings with the project's own compiler and tests.

Explicit relative source imports and exports that cannot be resolved in the captured tree produce an `unresolved-relative-module` review finding. The target may be generated or excluded from the snapshot. Reviewers can record that explanation for the exact current tree. Bare package imports and paths outside the workspace are excluded from this check.

The bounded compiler also enables `noImplicitReturns` and reports `incomplete-return-path` findings for functions with inconsistent or missing returns. Review the reported function against the intended behavior and the project's compiler settings.

It checks unreachable statements and switch fallthrough with `allowUnreachableCode` disabled and `noFallthroughCasesInSwitch` enabled. Intentional fallthrough requires a review rationale for the current snapshot.

Strict null checking also reports `nullable-access` for unsafe property access and calls on values that may be null or undefined. TypeScript narrowing in the captured source is respected.

## Local agent and isolated tests

An explicitly authorized native local-only task can run all captured Node tests or select exact test paths for diagnosis. Selected runs never satisfy the full-suite completion gate. Test failure details returned to the agent are bounded and filtered, and their text is excluded from the tool-effect journal. The test container has no network or host mounts. Workspace execution also respects the project terminal policy.

To exercise the native agent with actual local Ollama inference and the pinned Docker image, set `ECHA_PROBE_ENGINEERING_URL` to a literal loopback URL and `ECHA_PROBE_ENGINEERING_MODEL` to a locally installed model, then run `pnpm probe:isolated-agent`. The probe creates an authored temporary workspace and checks a real full-suite receipt. The result covers this restricted fixture and tool surface.
