# Remote workers

The Developer workspace can register a project-scoped worker, queue an explicit text summary, inspect results, revoke access and review an interrupted lease. The registration response reveals the credential once. The database retains its SHA-256 digest. Worker credentials expire after one hour when issued through the UI.

The included worker defaults to an extractive summary on its own host. An optional processor can use a separately configured, trusted local Ollama server. A second capability computes numeric statistics over a bounded JSON array. No processor has ECHA filesystem, terminal or tool grants. A remote result is untrusted output. Expired, cancelled or revoked leases enter review and are never automatically reassigned. Retrying requires an explicit owner action.

Project privacy is enforced at registration, queueing, claim, heartbeat, completion and reviewed retry. Switching a project to local-only revokes its worker credentials and places queued and leased work in review. Switching back requires a new credential and an explicit reviewed retry. A privacy change cannot recall text already delivered to a worker or stop computation on its host.

## Run a worker

Build the application with `pnpm build`. On the worker host, set `ECHA_WORKER_ENDPOINT` to the HTTPS origin of the authorized ECHA service and `ECHA_WORKER_TOKEN` to the credential shown at registration. Run `node dist/remote-worker-main.js`. Keep the credential in the host's secret manager or process environment. Never put it in source control, command history or logs.

The endpoint must use HTTPS. Literal loopback addresses may use HTTP for local verification. The main ECHA server listens on loopback by default. Use trusted certificates and network access controls. No cloud host, uptime or deployment is provisioned by this feature.

## Optional TLS worker gateway

Set `ECHA_WORKER_GATEWAY_ENABLED=1`, `ECHA_WORKER_TLS_CERT` and `ECHA_WORKER_TLS_KEY` on the ECHA server. The certificate and private-key values are paths to PEM files. The listener defaults to `127.0.0.1:8767`. Set `ECHA_WORKER_GATEWAY_HOST` and `ECHA_WORKER_GATEWAY_PORT` explicitly for an authorized network deployment. Only the worker claim, heartbeat and completion POST routes are exposed. The owner API remains on its separate loopback listener.

Use a certificate valid for the gateway hostname and configure the worker host's trusted certificate authorities. Restrict network access to authorized workers and apply deployment-level rate limits. Never commit the private key. The registered worker input capacity is measured in Unicode code points and incompatible jobs remain queued.

The gateway also applies bounded in-process token buckets before authentication, using the socket peer address and an aggregate limit. It returns HTTP 429 with a retry hint when admission is exhausted. Forwarded address headers are ignored. Behind a proxy, clients share the proxy's peer bucket. Configure network-level connection and TLS limits for public deployments.

The worker claims one job at a time. The API also provides a heartbeat for longer compatible workers. A failed or interrupted worker leaves the lease for review after expiry. Register a worker for either `text-summary` or `numeric-stats`. Only matching jobs within its input capacity are assigned. Existing workers and jobs migrate to `text-summary`.

For numeric statistics, select **Numeric statistics** when registering the worker and when queueing a job in Developer. On the worker host set `ECHA_WORKER_CAPABILITY=numeric-stats` before starting the CLI. The default is `text-summary`. Numeric input is a JSON array of 1–1,000 finite numbers with absolute value at most 1e12, within the worker's character limit. Output contains count, minimum, maximum, mean and population variance. The server independently recomputes the deterministic result before accepting it. Numeric workers cannot use the Ollama processor.

The reference client renews a lease every eight seconds while processing.
Heartbeat failure cancels processing and prevents result submission. A bounded
processor may be supplied through the client API and must honor its abort
signal. The default execution deadline is 60 seconds. After a transport failure,
the client retries the identical completion acknowledgment once without
rerunning the processor. The server accepts an exact retry only for the same
authenticated worker, project, job, lease and result, using a durable receipt.
Revocation and privacy restrictions still apply. An unresolved acknowledgment is
reported as `WORKER_COMPLETION_UNCERTAIN`. Inspect the owner’s job status before
taking action. Older completed jobs without receipts cannot be replayed.
Cancellation cannot forcibly terminate an uncooperative processor or undo
work already performed on a worker host.

## Optional local Ollama processor

On the worker host, set `ECHA_WORKER_PROCESSOR=ollama`,
`ECHA_WORKER_OLLAMA_ORIGIN=http://127.0.0.1:11434` and
`ECHA_WORKER_OLLAMA_MODEL=qwen2.5:1.5b` before starting the worker.
Use the exact installed model name returned by `/api/tags`. The origin must
use a literal IPv4 or IPv6 loopback address. The default `extractive` mode
does not contact Ollama. An unknown mode or incomplete configuration fails
at startup.

Run the trusted Ollama server with `OLLAMA_NO_CLOUD=1` and restart it after
changing that setting. The worker requires `/api/status` to report cloud
disabled, checks the installed manifest and completion capability through
`/api/tags` and `/api/show`, and checks the model digest again after
inference. Servers without the experimental status endpoint are rejected.
The worker sends job text only to the configured loopback server, with
redirects and credentials disabled. It requests a bounded JSON summary,
supplies no tools, rejects remote-model metadata and malformed or
secret-like output, and propagates cancellation. The operation has a
55-second deadline within the worker's default 60-second execution deadline.

The loopback server and its administrator are trusted. A malicious local
service could misrepresent its status or model metadata. Use host-level
network isolation when a stronger guarantee is required. Model output can
be inaccurate and must be reviewed. Cloud-assisted project policy is still
required to transfer the job to a remote worker, even when that worker uses
local inference.

## Opt-in live verification

The Windows smoke uses a fresh SQLite database, a loopback ECHA API and an
owned Ollama process on an ephemeral loopback port. It uses an already
installed model and performs real inference. It does not download models,
change the existing Ollama service or print job contents or credentials.
From the project root, supply the installed Ollama executable and exact
local model name.

```powershell
pnpm exec tsx scripts/smoke-remote-worker-ollama.ts --run "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" "qwen2.5:1.5b"
```

The smoke has a bounded startup and execution time and cleans up its owned
processes and temporary database. A failure exits nonzero with a sanitized
stage or error code. It requires a compatible Ollama version supporting
local-only status and structured output. Run it on a machine where you have
authorized the local model workload.

On 2026-12-18, an isolated Windows probe completed a real
`qwen2.5:1.5b` job through the worker CLI, HTTP API and SQLite with cloud
disabled. The result was a 107-character summary. The first attempt exited
with worker status 1 without captured diagnostic detail. The second attempt
passed. This evidence covers one local job and does not establish remote
network deployment, model quality or sustained throughput.

## Reviewing uncertain jobs

An expired or revoked lease enters review. An owner can cancel the reviewed
job or authorize a retry. A retry creates a new job ID and preserves the
original job and its review decision. Repeating the same decision returns the
recorded result. A conflicting decision is rejected. Retrying requires the
current cloud-assisted policy, and cancellation remains available in local-only
mode. An old worker lease cannot complete either job.
