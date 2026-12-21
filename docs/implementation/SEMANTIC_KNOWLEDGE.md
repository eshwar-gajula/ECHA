# Local semantic knowledge retrieval

Set both `ECHA_OLLAMA_EMBEDDING_URL` and `ECHA_OLLAMA_EMBEDDING_MODEL` to enable the optional local index. The URL must be a literal loopback HTTP origin with a port, such as `http://127.0.0.1:11411`. The model must be an installed, explicitly tagged model such as `nomic-embed-text:latest`. The operator is responsible for ensuring the loopback service is local and trusted.

In Projects, sync the project library, then select **Build semantic index**. Search can use keywords or meaning. The authenticated API exposes status and explicit build at `/v1/projects/:id/knowledge/semantic`, and `/knowledge/search?q=...&mode=semantic` for search. Keyword search remains available without configuration. Chat and research can combine keyword and semantic candidates using reciprocal-rank fusion. A missing, stale or unavailable semantic index falls back to keyword retrieval for chat.

The index stores bounded, line-addressed vectors in the project database. It binds them to the source generation and the exact model digest. A library sync or a changed model tag makes the index stale. Builds publish atomically after checking the source generation. Searches and chat still verify current source files against their indexed hashes before exposing evidence. Clearing the library deletes its vectors. The stored vectors and source text are project data and are included in the local database security boundary.

Limits include 2,048 chunks and four million floating-point values per project index. Lines exceeding 2,000 UTF-8 bytes are skipped because citations address complete lines. This implementation scans bounded vectors in the application, so larger libraries may need a dedicated vector index. Embedding quality depends on the model and requires representative evaluation.

Run `pnpm exec tsx --test test/knowledge-semantic.test.ts test/knowledge-semantic-api.test.ts test/ollama-embeddings.test.ts` for controlled tests. Run `pnpm exec tsx scripts/probe-ollama-embeddings.ts --live` for the opt-in real local inference probe.
