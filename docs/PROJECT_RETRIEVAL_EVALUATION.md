# Project retrieval evaluation

Run `pnpm exec tsx scripts/evaluate-project-retrieval.ts --live` from the repository root. The evaluator uses the loopback-only Ollama embedding adapter. The default origin is `http://127.0.0.1:11411` and the default model is `nomic-embed-text:latest`. Override these with `ECHA_OLLAMA_EMBEDDING_URL` and `ECHA_OLLAMA_EMBEDDING_MODEL`.

The versioned fixture selects 16 reviewed repository source files and 22 manually labeled queries. Queries cover direct terms, ambiguous technical requests and Spanish, Hindi, French and German paraphrases. The source files remain in the repository. The runner checks the allowlist, paths, size, encoding, hard links and secret-shaped content before indexing. If a file becomes sensitive or exceeds the size limit, the run fails for review.

An isolated temporary SQLite database exercises ECHA's actual FTS5 search, local semantic index and reciprocal-rank fusion. It compares lexical results with hybrid results at rank 4 using recall, reciprocal rank and normalized discounted cumulative gain. The report includes per-query IDs and scores, latency, failure counts, corpus and dataset hashes, and the local model digest. It excludes source content, query text and provider errors. Each semantic query has a 2.5-second deadline and the whole run has a ten-minute deadline. A degraded run prints its measurements and exits nonzero. An index build failure exits nonzero without a quality score.

The runner sends the reviewed source text and queries to the configured local Ollama process for embedding. It has no cloud adapter or upload path. No user database is opened. The temporary database is removed on normal completion and handled failures. A forced process termination can leave a temporary directory behind.

The labels are manually assigned to files, and the corpus is small and drawn from one codebase. Multilingual queries may have no lexical matches. These results do not establish general multilingual quality, production scale or factual answer quality. Compare runs with identical corpus and dataset hashes, model digest and hardware. Review individual failures and latency before interpreting aggregate scores. Unit tests use a labeled test adapter and cannot establish live embedding quality.

The 2.5-second limit includes model identity checks and query embedding. Cold models and other local workloads can cause timeouts. Hybrid scores in those cases include lexical fallback, so the failure count must accompany any reported quality score.

## Local measurements on 2026-12-18

An isolated run with `nomic-embed-text:latest` (768 dimensions) completed all 22 queries with zero failures. At rank 4, lexical recall/MRR/nDCG were 0.2955/0.3182/0.3006 and hybrid results were 0.9545/0.8977/0.9055. The index build took 5,725 ms. The report is stored locally in `.data/project-retrieval-warm-live.json`.

Two earlier runs had 2 and 13 semantic timeouts respectively. The latter ran under concurrent host load and scored 0.5909/0.5568/0.5558 for hybrid retrieval with fallback. A separate synthetic latency probe observed 2,976 ms cold and 207–248 ms warm. Explicit index builds now perform a bounded local readiness request with fixed synthetic text before indexing. Model identity checks and the interactive deadline remain in force. These measurements cover one machine and a small, manually labeled corpus.
