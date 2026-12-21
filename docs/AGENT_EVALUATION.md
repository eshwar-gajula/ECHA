# Agent evaluation comparisons

The local evaluation runner executes the versioned synthetic dataset through the ECHA harness. The CLI requires an explicit model name and permits only a literal loopback Ollama endpoint. See the commands in the repository README for running and comparing reports. Controlled fixture reports are marked separately and cannot be compared with live reports.

The comparison requires matching dataset versions, hashes, case IDs and evidence types. It reports completion, correctness, unnecessary actions, reliability, latency, model calls, token usage and loss of telemetry. It also flags client CPU and peak resident memory increases exceeding both 50 percent and an absolute noise floor of 20 ms or 32 MiB respectively. These measurements cover the evaluation client process and exclude the model server. They are sensitive to concurrent work and sampling, so repeat runs in a comparable environment before interpreting a regression.

The TypeScript comparison function accepts explicit resource thresholds for controlled experiments. The CLI uses the defaults. Missing telemetry in a baseline cannot establish a resource regression, while losing telemetry present in the baseline is reported.

Dataset 1.4.0 adds a synthetic missing-manifest recovery case. The harness must attempt the stale path, list the workspace, and read the current manifest in that order. Scoring checks durable tool input hashes and outcomes, the exact answer and the successful read paths. Additional failed reads disqualify the recovery sequence. The fixture uses a temporary workspace and an in-memory task store.

The live `qwen2.5:1.5b` run against `127.0.0.1:11411` reached Ollama for this case and scored 0/1. It blocked after three model calls, with the required recovery sequence missing. This result provides no evidence of successful live recovery. Controlled harness tests separately verify both a correct sequence and a skipped recovery.
