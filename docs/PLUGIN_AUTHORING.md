# ECHA declarative plugins

Connected Apps supports project-owned declarative plugin manifests. A manifest can supply skill instructions and name MCP read tools already configured by the operator. ECHA validates the manifest, shows its requested access and computes a SHA-256 hash before installation. Installation and updates leave access disabled until the project owner reviews and grants permissions.

## Create and review a manifest

Open **Connected Apps → Import a plugin → Download example manifest**. Edit the JSON, choose a unique `echa.user.` identifier and set a semantic version. The example below is also accepted by the importer.

```json
{
  "id": "echa.user.project-review",
  "name": "Project review",
  "version": "1.0.0",
  "publisher": "Project owner",
  "description": "Review project evidence and identify open questions.",
  "permissions": ["skills.read"],
  "mcpTools": [],
  "configurationSchema": [],
  "skills": [{
    "id": "review",
    "description": "Review project evidence",
    "instructions": "Review the available project evidence. Identify supported findings, uncertainties, and next steps."
  }],
  "executionMode": "declarative"
}
```

Paste the JSON or select the file, then choose **Review manifest**. Check the identifier, publisher, instructions, requested access and hash. Confirm installation, then use the plugin directory to review access and enable the plugin. To update an installed plugin, retain its identifier and increase its version. Updating clears grants and requires another review. Exporting a user plugin downloads its manifest without project configuration, grants or status.

## Manifest contract

- `id` begins with `echa.user.` followed by lowercase letters, digits or hyphens. The full identifier is limited to 96 characters.
- `version` is a semantic version. Prerelease identifiers are supported.
- `permissions` accepts `skills.read` and `mcp.read`. Skills require the first permission and declared MCP tools require the second.
- `skills` contains at most eight entries with unique `id`, `description` and `instructions`. Instructions are treated as guidance within the agent's existing policy.
- `mcpTools` contains at most sixteen unique tool names. A tool must also be allowed by the configured MCP server and its agent-readable subset. The plugin cannot install a server or grant tool access by itself.
- `configurationSchema` supports up to sixteen string, boolean or integer fields with defaults and bounds. Values are project scoped. Do not put secrets in manifests or settings.
- `executionMode` is `declarative`. The importer rejects additional fields and executable code fields. The serialized manifest is limited to 64 KiB.

The authoritative runtime schemas are in `src/plugins.ts` and `src/plugin-import.ts`. Runtime validation also checks version semantics, permission consistency and likely credential content.

## Authenticated API

Use the local gateway's bearer token through the authenticated client. Keep the token out of manifests, logs and version control.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/v1/projects/{projectId}/plugins/import/preview` | Send `{ "manifest": ... }` and receive `{ "manifest": ..., "sha256": ... }`. |
| POST | `/v1/projects/{projectId}/plugins/import` | Send the reviewed manifest and hash with `action` set to `install` or `update`. |
| GET | `/v1/projects/{projectId}/plugins/{pluginId}/export` | Export the portable manifest and hash for a user plugin in that project. |
| POST | `/v1/projects/{projectId}/plugins/{pluginId}/enable` | Enable with an explicit `{ "permissions": [...] }` grant. |
| POST | `/v1/projects/{projectId}/plugins/{pluginId}/revoke` | Permanently revoke access for that installation. |

The gateway rejects a changed manifest when its hash differs from the reviewed value. Project installations are isolated. The hash binds content to review and does not establish publisher identity. Executable third-party plugins and signed publisher distribution remain outside this declarative interface.

## Verification

Run `pnpm exec tsx --test test/plugin-import.test.ts test/plugin-export.test.ts` for API and isolation tests. Run `pnpm --dir web exec tsx --test test/plugin-import-panel.test.ts` for interface contracts. After building the web client, `pnpm exec tsx scripts/smoke-plugin-import.ts` exercises the workflow in an installed Edge or Chrome browser against a temporary local database.
