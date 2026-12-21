# Context budgets

The Harness projects history to a 96,000-byte UTF-8 transport budget. It keeps system and user constraints intact, compacts complete older assistant/tool blocks with provenance, and fails if mandatory content cannot fit. The authoritative stored transcript is unchanged.

For opt-in native Ollama generation, `budgetOllamaContext` additionally reserves the configured output tokens, 20% of the remaining context window, tool and response-schema bytes, and message framing. It estimates three UTF-8 bytes per input token and uses the same whole-block projection. Requests with oversized mandatory content or tool catalogs fail before generation. Ollama owns actual tokenization and chat templates, so exact token counts and truncation behavior require model-specific profiling, particularly for multilingual text.

The provider-specific budget applies to native Ollama text requests. Other providers and the separate vision adapter retain their own limits. Run `pnpm exec tsx --test test/ollama-context-budget.test.ts test/context-projection.test.ts` for deterministic checks and `pnpm exec tsx scripts/probe-native-ollama.ts` for the opt-in live local probe.
