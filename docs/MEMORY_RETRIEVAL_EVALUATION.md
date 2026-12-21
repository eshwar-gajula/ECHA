# Memory retrieval evaluation

Run `pnpm exec tsx scripts/evaluate-memory-retrieval.ts --live` to compare ECHA's lexical memory retrieval with its semantic index using a local Ollama embedding model. The default endpoint is `http://127.0.0.1:11411` and the default model is `nomic-embed-text:latest`. Override them with `ECHA_OLLAMA_EMBEDDING_URL` and `ECHA_OLLAMA_EMBEDDING_MODEL` as needed. The adapter accepts literal loopback HTTP origins only.

The evaluator creates and removes an isolated temporary SQLite database containing 18 synthetic memories. It evaluates 18 labeled queries at rank 4 and reports per-query and mean recall, reciprocal rank and normalized discounted cumulative gain, plus timing, dataset SHA-256 and model digest. The overall deadline is ten minutes. It exits with a nonzero code on failure and does not substitute simulated embeddings. The report omits memory and query text.

The fixture covers paraphrases and direct keyword queries across personal and technical topics. It is a small, manually labeled regression set with one relevant memory per query. It cannot establish production quality, generalization or performance at scale. Compare runs with the same dataset hash and model digest.
