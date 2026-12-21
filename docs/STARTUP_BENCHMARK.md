# Startup and API benchmark

Build the server with `pnpm run build` before running the benchmark. The
benchmark starts the production entry point with isolated synthetic databases
and a generated credential. It measures fresh and existing database startup
and authenticated HTTP response times, including the response body.

```powershell
pnpm exec tsx scripts/benchmark-startup.ts > .data/startup-baseline.json
pnpm exec tsx scripts/benchmark-startup.ts --baseline .data/startup-baseline.json --max-regression-percent 20 --regression-floor-ms 5
```

The second command exits nonzero if an absolute budget fails or any p95 increase
exceeds both regression thresholds. The comparison requires matching workload,
operating system, architecture, Node version, CPU and memory. Pass identical
workload arguments to both runs when overriding defaults. The default absolute
budgets are development checks. Set release budgets using measurements and
agreed target hardware.

Startup uses a 25 ms readiness polling interval. Small startup sample counts
limit tail-latency precision. OS caches are not flushed. This benchmark does
not measure UI rendering, model inference, audio, GPU use or full application
acceptance. Run on a quiet host and repeat before drawing performance
conclusions. Reports contain hardware descriptions and timings only.
