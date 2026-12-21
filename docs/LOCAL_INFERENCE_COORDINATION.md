# Local inference coordination

`LocalInferenceCoordinator` is an optional single-host SQLite lease primitive integrated with the model registry. Process-local admission remains the default. Set `ECHA_LOCAL_INFERENCE_COORDINATOR_DB` to the absolute path of a trusted local SQLite file in every participating ECHA process to enable cross-process coordination. The registry creates and closes its own coordinator. Call `registry.dispose()` during shutdown after cancelling active requests. An explicitly injected coordinator remains owned by its caller.

The registry groups local providers by service origin, regardless of model or provider ID. `localhost` and `127.0.0.1` share a key. IPv6 loopback remains distinct. Local provider URLs must use loopback addresses when coordination is enabled. Cloud providers bypass the coordinator. The default cross-process capacity is one per origin. Discovery requests remain outside the inference lease.

Create one coordinator per process with the same absolute `databasePath` on a trusted local disk. Restrict the directory and database to the current OS user. All participants must agree on concurrency for each resource. Supply a stable canonical key for the same local inference service across processes. Keys are hashed before storage. Resource names should contain no credentials. At most 256 distinct resources are retained per database.

```ts
const coordinator = new LocalInferenceCoordinator({ databasePath, concurrency: 1 });
const lease = await coordinator.acquire(canonicalLocalResource, callerSignal);
try {
  lease.assertOwned();
  await runLocalInference(lease.signal);
  lease.assertOwned();
} finally {
  lease.release();
}
// Close during application shutdown after cancelling and settling active work.
coordinator.close();
```

For streaming, retain the lease until the stream completes or is cancelled. The registry passes the lease signal to the provider and checks ownership before returning completed results. Custom callers must follow the same rules. Acquire only after privacy checks, and combine the caller signal with the lease signal where the caller's cancellation must propagate independently. Cloud requests should bypass this coordinator.

Acquisition uses an immediate SQLite transaction, expires abandoned slots and checks consistent capacity. Waiting is bounded and cancellable. Ownership is renewed periodically. A failed renewal aborts the lease signal, including when the database is busy or unavailable. A stale owner cannot release another owner's slot. Process crashes leave a slot until its expiry. Closing or cancelling an active lease stops renewal and leaves the slot until expiry, since an aborted provider may still be running. Explicit release before closing removes the owned row when possible and must occur only after inference settles.

This is cooperative coordination, not a distributed lock or a guarantee that a provider stops immediately. Event-loop stalls, process suspension, system clock changes and SQLite or disk failure can cause expiry and overlapping provider work. Use a local filesystem with reliable SQLite locking. There is no FIFO guarantee between processes. A crash can delay new work until the lease expires. Do not use this mechanism across machines or on network shares.

Run `pnpm exec tsx --test test/local-inference-coordinator.test.ts` and `pnpm run typecheck`. The tests use real SQLite connections and child processes, including abandoned leases. They do not verify a particular model's hardware usage.
