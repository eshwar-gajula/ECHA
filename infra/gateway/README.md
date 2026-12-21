# Optional TLS worker gateway

This standalone nginx configuration publishes only the worker claim, heartbeat, completion and abandonment routes. It forwards to ECHA's native TLS worker listener on `127.0.0.1:8767`. The owner API remains bound to `127.0.0.1:8766` and is never an upstream. This configuration does not provision a host, DNS, certificates or credentials.

## Prepare the host

Run ECHA on the same host with `ECHA_WORKER_GATEWAY_ENABLED=1`, `ECHA_WORKER_GATEWAY_HOST=127.0.0.1`, and `ECHA_WORKER_GATEWAY_PORT=8767`. Set `ECHA_WORKER_TLS_CERT` and `ECHA_WORKER_TLS_KEY` to protected PEM files for the native listener. Its certificate must be valid for `localhost` and chain to the CA installed at `/etc/echa-gateway/tls/upstream-ca.pem` for nginx. Keep the native listener on loopback.

Install an externally valid certificate chain and private key at `/etc/echa-gateway/tls/public-chain.pem` and `/etc/echa-gateway/tls/public-key.pem`. Restrict key access to the nginx service account and administrators. The public certificate must match the HTTPS hostname used by workers. Keep all key files outside the repository. Use your platform's certificate renewal mechanism and reload nginx after renewal.

Install nginx with HTTP SSL and request-limit modules. Review `nginx.conf`, adjust the external port and hostname as appropriate, then validate with `nginx -t -c /absolute/path/to/nginx.conf`. Start a dedicated instance with `nginx -c /absolute/path/to/nginx.conf` and stop it with `nginx -s quit -c /absolute/path/to/nginx.conf`. Use a service manager for production lifecycle and log rotation. The configuration uses its own PID and error log paths, and requires permission to write them.

Restrict ingress to authorized worker networks using host or cloud firewall rules. Per-address limits in nginx provide a basic bound and should be tuned for the deployment. Rate limits can group workers behind the same NAT. Access logging is disabled to reduce sensitive metadata exposure. Keep the worker bearer token in the worker's secret manager. Revoke it in ECHA when access is no longer needed.

## Verify

From a trusted client, send a POST to `/worker/v1/claim` without a token and expect HTTP 401. A request to `/v1/projects` or `/health` must return 404. A GET to the claim route must return 404. Verify the public certificate chain and hostname using the client trust store. Never use TLS verification bypasses.

The proxy authenticates the upstream server with its configured CA. ECHA authenticates each worker using its scoped bearer token and lease. A project must be cloud-assisted for remote work. An authenticated worker can abandon its exact live lease to move a failed job to review. A network failure during completion can leave a job in review, so inspect its status before retrying.

For an isolated local integration check, run `pnpm exec tsx scripts/smoke-worker-nginx.ts` from the repository root. It requires a running Docker engine, OpenSSL on `PATH` (or its executable path in `ECHA_TEST_OPENSSL`), and the local `nginx:1.28-alpine` and `echa-text-worker:local` images. The check creates temporary certificates, a database and isolated containers, then removes them. It exercises real TLS, route isolation, body limits, worker lease isolation, abandonment, revocation and rejection of an untrusted upstream. It does not verify a publicly deployed host or its firewall.
