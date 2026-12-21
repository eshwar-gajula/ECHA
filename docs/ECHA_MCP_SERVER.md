# ECHA read-only MCP server

The ECHA MCP server exposes a selected set of read-only tools for one project. It uses the official [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and supports stdio and local Streamable HTTP. It opens the existing ECHA SQLite database read-only and requires the current database schema version. Start the ECHA application once to migrate a database before connecting an older database.

## Start over stdio

Build ECHA with `pnpm build`. Configure the client to launch Node with the following arguments, replacing the example values with your own absolute database path and project ID.

```powershell
node dist/echa-mcp-main.js --database 'C:\ECHA\data\echa.sqlite' --project PROJECT_ID --allow echa_project_get,echa_tasks_list
```

The process reads MCP frames from stdin and writes frames to stdout. Do not attach a terminal or use stdout for logging. A client should launch the server directly with an argument array. The database path must refer to an existing regular file. Configure only the tools the client should be able to use.

## Start over Streamable HTTP

Generate a dedicated random token with at least 32 characters from the base64url alphabet and supply it to the server process through `ECHA_MCP_SERVER_TOKEN`. The token is required for every request. Configure the client with the same token in its `Authorization: Bearer` header. Do not put the token in the URL, command arguments, logs or source control.

```powershell
node dist/echa-mcp-main.js --database 'C:\ECHA\data\echa.sqlite' --project PROJECT_ID --allow echa_project_get --transport http --port 8788
```

Connect to `http://127.0.0.1:8788/mcp`. The server binds only to IPv4 loopback, checks the Host header, rejects requests with an Origin header, and supports authenticated stateless POST requests. This endpoint is intended for local MCP clients. Browser-based clients and remote access are unsupported. Keep the token in the operating system's protected configuration and rotate it if exposed.

## Available tools

| Tool | Result |
| --- | --- |
| `echa_project_get` | Project ID, name and creation time. |
| `echa_tasks_list` | Recent task IDs, objectives, states and update times. `limit` defaults to 20 and ranges from 1 to 50. |
| `echa_memory_search` | Active memories for the project. `query` is a literal substring of at most 200 characters. `limit` defaults to 20 and ranges from 1 to 50. |

The explicit `--allow` list is mandatory. Each process has one fixed project and no tool accepts a project override, filesystem path or command. The server does not expose mutation tools. Memory and task text can contain sensitive project information, so approve access only for trusted clients. Common credential patterns are redacted, but arbitrary sensitive content may remain. Stop the server to revoke access and restart with a narrower allowlist if needed.

## Optional resources and prompts

Resources and prompts are disabled by default. Enable them explicitly with `--resources` and `--prompts`. Each selection also requires the corresponding tool in `--allow`.

```powershell
node dist/echa-mcp-main.js --database 'C:\ECHA\data\echa.sqlite' --project PROJECT_ID --allow echa_project_get,echa_tasks_list,echa_memory_search --resources project,tasks,memories --prompts project_brief,task_triage
```

The available resource names are `project`, `tasks` and `memories`. Their URIs have the form `echa://project/PROJECT_ID/NAME`. Task and memory resources return up to 20 recent entries, with the same filtering and redaction as the corresponding tools. The available prompts are `project_brief` and `task_triage`. They return a short instruction and scoped, redacted project data. Unknown names, duplicates and selections without the corresponding tool permission are rejected at startup. Resource URIs cannot select another project.

## Verification

Run `node --import tsx --test test/echa-mcp-server.test.ts` to exercise the official SDK client over stdio and HTTP against an isolated temporary database. The tests cover tool, resource and prompt allowlisting, project isolation, authentication, input bounds and redaction.
