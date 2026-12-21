# Development roadmap

ECHA is under active development. The [traceability matrix](implementation/TRACEABILITY.md) and [persistent queue](implementation/QUEUE.md) contain requirement-level status and verification evidence.

## Current focus

- Strengthen autonomous engineering, including reviewed file changes, isolated testing and repository workflows.
- Improve model routing, real provider evaluation and recovery under failure.
- Expand personal agents, scheduling, memory, research and accessible workspace interactions.
- Validate voice, multimodal and Windows desktop features on supported hardware.
- Complete distributed execution, independent installation testing and signed release packaging.

## Release gates

Run the root and web suites, typechecks, builds and relevant live integration checks. Review security and privacy boundaries, installation and recovery evidence, and every applicable acceptance requirement before declaring a release complete. GitHub releases should identify the exact source revision, verified artifacts and known limitations.
