# Inference admission

The model registry admits generation after provider discovery. Each registry allows one local generation and four cloud-gateway generations at a time by default. Local generation waits when the OS reports less than 512 MiB free RAM. A shared queue is limited to 64 waiting requests and each wait is limited to 30 seconds or the operation's cancellation deadline, whichever comes first.

Interactive requests receive priority. When both classes are waiting, at least one background request is granted after three interactive grants. A caller can scope nested work with `registry.withInferencePriority('background', () => operation())`. The default priority is interactive. Local-only requests cannot acquire a cloud lease.

Leases are released on completion, failure, stream cancellation or operation timeout. Admission is process-local and per registry. The optional [local inference coordinator](../LOCAL_INFERENCE_COORDINATION.md) shares a per-origin SQLite lease across processes on one host. Configure the same absolute database path in the API and daemon. Ownership loss aborts inference and prevents publishing results. The OS free-memory reading is a coarse RAM signal and does not measure GPU memory, temperature or Ollama model residency. Model quantization, eviction, context sizing and CPU fallback require provider-specific controls and independent hardware verification.

Run the focused checks with `pnpm exec tsx --test test/inference-admission.test.ts test/models.test.ts test/model-routing-reliability.test.ts test/ollama-vision.test.ts`. The tests cover bounded queues, pressure, cancellation, stream release, provider failure, privacy and a 60-request workload using controlled transports.
