# Local semantic memory

Semantic memory is optional. Configure `ECHA_OLLAMA_EMBEDDING_URL` as a literal HTTP loopback origin with an explicit port and `ECHA_OLLAMA_EMBEDDING_MODEL` as an installed, tagged Ollama model. Both values must be configured to enable the index. The embedding client refuses redirects and never sends data to a cloud provider.

The index includes active memories for the selected project only. Building is explicit, bounded to 256 memories and 2 million vector values, and limited to five minutes. Searches have a one-minute maximum deadline. Changes to a memory, its source visibility, or the installed model invalidate stored vectors. Deleted memories are removed through cascading deletes. Search rechecks active content and revision after inference.

For a live verification using fixed synthetic data and an isolated temporary SQLite database, run

```powershell
pnpm exec tsx scripts/probe-semantic-memory.ts --live
```

The probe defaults to `http://127.0.0.1:11411` and `nomic-embed-text:latest`. Set the environment variables above to select another local installation. It checks actual embedding-based ranking, project isolation, correction invalidation and deletion purge. It prints only verification metadata and removes its temporary database. A missing or unavailable model causes a nonzero exit. The probe has a three-minute overall deadline.
