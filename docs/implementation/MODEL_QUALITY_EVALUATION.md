# Local model quality evaluation

The opt-in runner uses four fixed synthetic hold-out cases covering exact chat answers, arithmetic, strict structured output and tool argument selection. It also runs two synthetic retrieval queries against the actual in-memory ECHA knowledge index and research ranking pipeline. Retrieval reports recall at 4, reciprocal rank and normalized discounted cumulative gain at 4. Reports contain scores, elapsed times, evidence type and a dataset hash. They omit generated text and tool arguments.

From the ECHA repository, run

```powershell
pnpm exec tsx scripts/evaluate-model-quality-local.ts --run-local-evaluation --model qwen2.5:1.5b --endpoint http://127.0.0.1:11411 --timeout-ms 45000
```

The explicit flag authorizes local inference. The endpoint must be a literal IPv4 loopback address with an explicit port. The runner checks Ollama model metadata for remote backing, denies redirects and restricts registry requests to the selected endpoint. A model name marked as cloud is rejected. Requests set temperature 0, seed 42 and a 256-token output cap. Each case has a bounded deadline. Exit code 0 means all model cases passed, 1 means a scored run had failures and 2 means setup failed. Runtime and model changes can still affect reproducibility.

The fixed fixtures are authored for this project and contain no user data. The small sample is useful for repeatable regression checks, with no claim of representative model quality. Compare runs using the same dataset hash, model revision and local environment. The retrieval results measure the synthetic index and ranking only. They do not establish real-world retrieval quality. No training, fine-tuning, dataset upload or cloud provider is used.

The existing agent evaluation runner separately measures task completion and tool policy in the actual harness. Controlled test adapters are marked as such and provide no live inference evidence.
