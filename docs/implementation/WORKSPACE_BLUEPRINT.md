# Personal workspace design

The supplied ChatGPT, Codex and Dots breakdown informs one shared ECHA workspace. The recommendations describe product behavior and public implementation approaches. They do not establish the private technology stack of those products. The master specifications and DELIVERABLE.md remain the acceptance contract.

## Workspace navigation

| Destination | Current behavior |
|---|---|
| Home | Create a project task and see current work, recent activity, reviews and actual background-worker status. |
| Activity | Inspect persisted events and live updates, filter loaded history by task or category, and open the linked task. Older pages can be loaded explicitly. |
| Tasks | Create, inspect, pause or resume eligible tasks and review saved evidence. Scheduled work links to personal-agent controls. |
| Projects | Select a project and inspect its conversations, instructions, indexed sources and artifacts. |
| Memory | Inspect and manage project-scoped memories and capture settings. |
| Connected Apps | Inspect available integrations and their grants, including the bounded local browser capability. |
| Inbox | Review approvals and answer saved questions. Continuing a task is a separate action. |
| Personal agents | Manage durable agents, schedules and the authorized local background worker. |
| Chat and Developer | Open conversation and engineering workspaces with their associated tools and evidence. |
| Settings | Inspect privacy, local diagnostics and other session controls. |

The workspace action search opens with Control+K or Command+K and from the sidebar. Escape restores focus. Selecting a destination moves focus to the workspace, and creating a task focuses its objective field. The conversation viewport follows new output while the reader is near the end and offers a jump control when the reader scrolls away. Loading earlier messages preserves the reading position.

## Implementation and boundaries

React, TypeScript, Tailwind, Radix-style controls, Lucide and TanStack Query support the current Vite application. Hono hosts authenticated APIs, TypeBox validates contracts, and feature-specific ElysiaJS handlers use the existing request boundary. SQLite stores project state and event history. The Windows Tauri shell launches the managed local runtime. Direct CDP controls isolated browsers. The interface shows actual persisted state and explicitly distinguishes pending review from completion.

The current implementation still needs broader assistive-technology testing, complete engineering and connected-app acceptance, external research verification, voice and computer-use acceptance, and release validation on a clean machine. See [TRACEABILITY.md](TRACEABILITY.md) and [QUEUE.md](QUEUE.md) for evidence and remaining work.

The action search uses the native modal dialog, which supplies modal focus containment and Escape handling. Its search field and result buttons also support arrow navigation. The [W3C dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) describes focus restoration and keyboard behavior. The [MDN dialog reference](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/dialog) documents the platform element.

Message search opens the exact matching message through bounded, cancellable history pagination. The production Edge check verified focus and scrolling with 121 messages. Desktop grid rows constrain the conversation viewport to the window. Local voice input offers microphone selection, and local speech playback can be interrupted before capture starts. Hardware and continuous voice acceptance remain open.

Connected Apps provides a searchable plugin directory with capability categories, explicit permission review, lifecycle actions and project activity history. The GitHub card offers separately consented read-only repository metadata when cloud-assisted privacy and a local credential are configured. Windows capture requires an additional one-use approval and displays the bounded preview locally. Its live owned-window check passed at 96 DPI. Full account, hardware and accessibility acceptance remains open.
