# Bounded native Ollama generation

The OpenAI-compatible path remains the default. To use native Ollama generation options for the configured local providers, set these environment variables before starting ECHA:

```powershell
$env:ECHA_OLLAMA_NATIVE_OPTIONS = '1'
$env:ECHA_OLLAMA_URL = 'http://127.0.0.1:11434/v1'
$env:ECHA_OLLAMA_CONTEXT_TOKENS = '4096'
$env:ECHA_OLLAMA_KEEP_ALIVE_SECONDS = '60'
$env:ECHA_OLLAMA_MAX_OUTPUT_TOKENS = '1024'
$env:ECHA_OLLAMA_CPU_FALLBACK = '0'
```

Only HTTP origins using literal `127.0.0.1` or `[::1]` and the root or `/v1` path are accepted. Redirects are refused. Cloud gateways and the OpenAI Responses adapter never receive these options. The native path supports chat, tool calls, structured output and streaming. Explicit OpenAI reasoning-effort values are unsupported on this path because Ollama's thinking controls vary by model.

| Setting | Default | Allowed values |
| --- | --- | --- |
| Context tokens | 4096 | 1024–32768 |
| Keep-alive seconds | 60 | 0–600 |
| Maximum output tokens | 1024 | 1–4096 |
| CPU fallback | 0 | 0 or 1 |

Context limits can cause Ollama to truncate older input. Keep-alive applies to the shared Ollama server. A value of zero requests unloading the model immediately after generation and can affect other clients. Set the value with that shared service in mind.

CPU recovery is disabled by default. When explicitly enabled, the adapter may retry once with `num_gpu: 0` after a bounded HTTP error identifies a GPU allocation failure before any output has been exposed. It requires a context limit of at most 8192, an exact installed-model size from the local `/api/tags` catalog, and free system memory of at least the greater of 8 GiB or twice the model size plus 4 GiB. This is a conservative admission heuristic and cannot guarantee available memory or CPU execution. It does not retry a partially consumed stream. Normal provider retries and task attempt budgets still apply.

The native options follow the [Ollama chat API](https://docs.ollama.com/api/chat), [context and keep-alive guidance](https://docs.ollama.com/faq), and [OpenAI compatibility documentation](https://docs.ollama.com/api/openai-compatibility). Hardware behavior depends on the Ollama version, model and host. Adapter tests use deterministic responses and do not establish GPU or CPU hardware behavior.

Run the focused adapter tests with `pnpm exec tsx --test test/ollama-generation.test.ts` and the TypeScript checks with `pnpm run typecheck`.
