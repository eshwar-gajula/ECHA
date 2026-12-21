# Local model quality evaluation

The opt-in runner uses four fixed synthetic hold-out cases covering exact chat answers, arithmetic, strict structured output and tool argument selection. It also runs two synthetic retrieval queries against the actual in-memory ECHA knowledge index and research ranking pipeline. Retrieval reports recall at 4, reciprocal rank and normalized discounted cumulative gain at 4. Reports contain scores, elapsed times, evidence type and a dataset hash. They omit generated text and tool arguments.

From the ECHA repository, run

```powershell
pnpm exec tsx scripts/evaluate-model-quality-local.ts --run-local-evaluation --model qwen2.5:1.5b --endpoint http://127.0.0.1:11411 --timeout-ms 45000
```

The explicit flag authorizes local inference. The endpoint must be a literal IPv4 loopback address with an explicit port. The runner checks Ollama model metadata for remote backing, denies redirects and restricts registry requests to the selected endpoint. A model name marked as cloud is rejected. Requests set temperature 0, seed 42 and a 256-token output cap. Each case has a bounded deadline. Exit code 0 means all model cases passed, 1 means a scored run had failures and 2 means setup failed. Runtime and model changes can still affect reproducibility.

The fixed fixtures are authored for this project and contain no user data. The small sample is useful for repeatable regression checks, with no claim of representative model quality. Compare runs using the same dataset hash, model revision and local environment. The retrieval results measure the synthetic index and ranking only. They do not establish real-world retrieval quality. No training, fine-tuning, dataset upload or cloud provider is used.

The existing agent evaluation runner separately measures task completion and tool policy in the actual harness. Controlled test adapters are marked as such and provide no live inference evidence.

## Optional quality-aware tool routing

Run the full agent evaluation against each installed local model. The command returns exit code 1 when any case is incorrect while still writing the scored report. Exit code 2 indicates setup failure. Use a protected operator-controlled directory for reports.

```powershell
$report = node --import tsx scripts/evaluate-agent-local.ts --model qwen2.5:3b --endpoint http://127.0.0.1:11411
[IO.File]::WriteAllText('C:\Private\qwen3b-report.json', ($report -join [Environment]::NewLine))
```

Set `ECHA_LOCAL_AGENT_QUALITY_REPORT_PATHS` to a JSON array of absolute local report paths before starting ECHA. The setting is optional. Startup rejects invalid reports and leaves quality routing disabled. Reports must cover the complete current dataset, be at most seven days old, and match the current Ollama endpoint and installed model manifest. The routing policy applies to automatic tool requests among otherwise eligible routes. Explicit selection, capability checks and privacy restrictions remain in force. Protect report files from unauthorized modification because the JSON format is not a signed attestation.

```powershell
$env:ECHA_LOCAL_AGENT_QUALITY_REPORT_PATHS = '["C:\\Private\\qwen3b-report.json"]'
node --import tsx scripts/probe-quality-routing-live.ts C:\Private\qwen15b-report.json C:\Private\qwen3b-report.json
```

The probe requires two comparable reports for different installed models with different scores. It performs real loopback tool inference and checks automatic routing and explicit selection. The synthetic dataset provides a narrow comparison and does not establish general model quality.
