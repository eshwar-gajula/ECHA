# Local inference profiling

The opt-in profiler runs a fixed mixed interactive/background workload through ECHA's local admission scheduler and Ollama's native chat API. It makes four bounded requests per round. Run it against an installed model on a literal loopback address.

```powershell
pnpm exec tsx scripts/profile-local-inference.ts --run-local-inference --model qwen2.5:1.5b --rounds 1 --concurrency 1
```

Use `--origin http://127.0.0.1:11434` to select a local Ollama server, `--rounds 1` through `3`, `--concurrency 1` or `2`, and `--timeout-ms 1000` through `120000`. Each request limits context to 2048 and output to 16 tokens. Redirect standard output to a private local file if a baseline is needed.

Reports include per-priority queue and request latency distributions, client CPU time, sampled peak RSS, event-loop delay and bounded Ollama-reported timing and token counts. The model name is hashed and generated text is excluded. Ollama duration fields use nanoseconds. A first request may include loading and does not establish a cold start. The synthetic workload disables the admission free-memory gate so it measures scheduling independently of host pressure.

CPU and RSS measurements describe the profiler process. Ollama's server timing is reported by the server. NVIDIA telemetry is sampled serially through the installed driver utility when available. The report includes device-wide peak utilization, used memory, temperature and observed raw clock-reason masks. Other applications can contribute to these values. Unsupported fields are null, and unavailable samples are counted. Polling is bounded to 512 samples and each driver query has a two-second timeout. Other GPU vendors are currently unavailable. A sampled temperature or mask does not establish sustained thermal safety. NVIDIA documents the query format in its [System Management Interface documentation](https://docs.nvidia.com/deploy/nvidia-smi/). Results do not establish production latency, model quality or hardware safety. Compare runs on equivalent model revisions, server settings and hardware.

Focused tests run with `pnpm exec tsx --test test/profile-local-inference.test.ts` and use injected responses. Only the opt-in command above performs real inference.
