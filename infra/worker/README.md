# ECHA text worker container

This optional image runs text summaries in extractive mode or computes deterministic numeric statistics. It has no project filesystem mount, model server, tool access or owner API. The worker requires an authorized cloud-assisted project and a scoped, expiring worker credential issued by ECHA. The image does not provision a gateway, certificate, cloud account or worker credential.

## Build and run

From the repository root, build with `docker build -f infra/worker/Dockerfile -t echa-text-worker:local .`. For production, pass `--build-arg NODE_IMAGE=node:24-bookworm-slim@sha256:<approved-digest>` using a digest approved by your image supply chain. The default tag is intended for local evaluation and can change over time.

Create a worker credential through the authorized ECHA interface. Save its 43-character value in a protected file outside the repository using your host's secret manager. Make the file readable by container UID 1000 and restrict other access. Set `ECHA_WORKER_SECRET_FILE` to its absolute path and `ECHA_WORKER_ENDPOINT` to the gateway's HTTPS origin in the environment of the Compose command. The endpoint must have a certificate trusted by the container and valid for its hostname. Never put the token in the endpoint, Compose file, shell history or image build arguments.

The default capability is `text-summary`. To run the numeric processor, set `ECHA_WORKER_CAPABILITY=numeric-stats` and use a credential registered for that same capability. Numeric jobs accept a bounded JSON array of finite numbers. The server independently verifies their deterministic result before recording completion.

Run `docker compose -f infra/worker/compose.yaml up --build -d`. Inspect status with `docker compose -f infra/worker/compose.yaml ps`. Stop this deployment with `docker compose -f infra/worker/compose.yaml down`. Revoke the credential in ECHA when retiring the worker. The Compose secret is a host-file mount and does not encrypt the file at rest. Use your deployment platform's secret manager for production.

The container runs as UID 1000 with a read-only root filesystem, dropped capabilities, no privilege escalation and resource limits. The entrypoint requires HTTPS even for loopback endpoints, reads the mounted secret and rejects alternate processors. It passes the token only to the worker process. The worker refuses HTTP redirects and validates TLS using the container's trust store.

Restrict outbound network traffic to the approved gateway with host or cloud firewall rules. Compose does not enforce destination allowlists. The gateway must expose only worker routes, use a trusted certificate, and apply network access controls and rate limits. A gateway on the host's loopback is not reachable through the container's own loopback; use an explicitly authorized HTTPS network endpoint. Review worker results before use. Revocation cannot recall text already delivered.

The Docker build context is an allowlist of the worker source and build files. Dependency versions and integrity hashes are locked in `package-lock.json`. Review and rebuild the lockfile when updating TypeScript or Node type definitions.

## Local recovery verification

Build the image as described above, then run `pnpm exec tsx scripts/smoke-worker-container.ts` with OpenSSL on `PATH` and Docker Desktop networking available. `ECHA_TEST_OPENSSL` can specify the executable and `ECHA_TEST_WORKER_IMAGE` can select a different local image. The smoke uses a test-only TLS proxy to drop committed acknowledgments, then verifies identical claim and completion retries for both capabilities. Set `ECHA_TEST_WORKER_CRASH=1` to also kill an isolated worker after its lease is committed, wait for the real lease to expire, and verify review-only recovery, revocation and an idempotent reviewed retry on a replacement worker. This longer check takes approximately one lease interval. The proxy and temporary credentials are removed afterward. This local smoke does not establish cloud deployment or network firewall acceptance.
