# Local inference benchmark

This opt-in benchmark sends a fixed short prompt to an OpenAI-compatible server on a literal loopback address. It requires an installed model and performs real streaming inference. It does not discover providers or contact cloud endpoints.

```powershell
pnpm exec tsx scripts/benchmark-local-inference.ts --run-local-inference --model qwen2.5:1.5b --iterations 5 --warmup 1
```

Use `--base-url http://127.0.0.1:11434/v1` to select another local endpoint and `--timeout-ms 60000` to set the per-request timeout. The script accepts 1–20 measured iterations, 0–3 warmups and a timeout of 1–120 seconds. Requests are sequential and limited to 16 output tokens. The report is JSON on standard output and excludes generated text. Redirect it to a local file if you want to retain a baseline.

The first observed request may include model loading, but cannot establish a cold start. The p50 and p95 distributions exclude warmups. Time to first content includes connection and provider processing. CPU time and RSS describe the client process only. GPU memory, provider resource usage, model quality and production acceptance require separate measurements. Compare reports only with equivalent model versions, hardware and workload settings.
