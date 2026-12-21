# Architecture overview

ECHA runs a local API and a React workspace. The API owns project state, provider selection, permissions and task execution. Native Windows services supply bounded filesystem and desktop capabilities. External integrations require explicit configuration and project-scoped consent.

```mermaid
flowchart TD
  UI[React workspace] --> API[Authenticated Hono gateway]
  API --> DB[(SQLite and event journal)]
  API --> Parser[Elysia document parser]
  API --> Agent[Task harness and orchestration]
  Agent --> Models[Capability-aware model registry]
  Models --> Local[Local Ollama]
  Models --> Cloud[Configured cloud and gateway providers]
  Agent --> Tools[Scoped tool registry and MCP]
  Tools --> Native[Windows Rust filesystem and UI services]
  Tools --> Browser[Direct CDP browser service]
  API --> Knowledge[Project memory and knowledge]
  Knowledge --> DB
```

The web application uses TypeScript, React, TanStack Query and Radix-based controls. The server uses Hono, Elysia and TypeBox contracts. Rust provides Windows-native capabilities. See `src/`, `web/src/`, `native/`, `scripts/` and `test/` for implementation and verification.

The gateway authenticates API requests. Tool calls are validated and scoped to projects and tasks. Writes require review and exact content checks. Local-only routing excludes providers that can forward data to cloud services. Browser, connector and model output is treated as untrusted. Windows filesystem access rejects redirected paths and private files. Consult [as-built architecture](implementation/AS_BUILT_ARCHITECTURE.md) and [privacy and retention](PRIVACY_AND_RETENTION.md) for details and limitations.
