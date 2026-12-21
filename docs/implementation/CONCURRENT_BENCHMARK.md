# Concurrent local workload

This opt-in REQ-013 and REQ-075 workload compares real production UI navigation with and without concurrent local work. It runs the production bounded TypeScript validation and in-memory build against a temporary native workspace, and the production PCM resampler and voice activity detector against a synthetic one-second signal in a separate worker. Browser navigation uses direct CDP mouse events and waits for the selected view and two animation frames. A separate temporary application and database are used. No user workspace or microphone is opened.

Build the root and web applications and the native workspace addon first, then run from the repository root.

```powershell
pnpm run build
pnpm --dir web run build
node --import tsx scripts/benchmark-concurrent.ts --iterations 10 --warmup 2 --files 24 --max-ui-p95-ms 1000
node --import tsx --test test/benchmark-concurrent.test.ts
```

The JSON report contains baseline and loaded p50/p95, completed validation and PCM pass counts, runner RSS and event-loop delay, environment and the configured loaded p95 budget. The command exits nonzero for an exceeded budget or an invalid or failed workload. Iterations, warmup and file count are bounded. The workload requires Windows, an installed supported browser, and a built native workspace capability. It uses a fresh browser profile and isolated temporary files, with cleanup attempted on failure.

## Optional live local inference

To additionally load an installed Ollama model, explicitly opt in and provide its exact catalog name. Use the actual loopback port configured for the local Ollama service.

```powershell
node --import tsx scripts/benchmark-concurrent.ts --iterations 10 --warmup 2 --files 24 --max-ui-p95-ms 1000 --run-local-inference --ollama-origin http://127.0.0.1:11434 --ollama-model qwen2.5:1.5b --inference-timeout-ms 60000
node --import tsx --test test/benchmark-concurrent-ollama.test.ts
```

Only literal HTTP loopback addresses are accepted. The client rejects redirects, cloud-named models and catalog/show metadata identifying remote models. It checks the installed model digest before and after the workload. No credentials, generated text, or prompt are written to the report. The run separately cancels a streaming request after first content and measures client cleanup, then runs bounded completed requests during UI measurement. The report distinguishes completed overlapping requests from total completed requests. NVIDIA samples are taken during the live run when the driver utility is available. They describe the whole device, including other processes. The benchmark never downloads models or starts or stops Ollama. Client cancellation does not prove that the server immediately released model resources.

These measurements include CDP overhead and headless rendering. Voice input is generated PCM, so the result does not measure microphone capture, speech recognition, synthesis, or first-audio latency. The workload does not run an LLM, measure GPU memory or thermals, include browser/server process memory in runner RSS, or certify the specified laptop. Run sustained hardware and live inference tests separately before accepting the full gates.
