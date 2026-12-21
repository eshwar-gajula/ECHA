# Remote research sources

The Projects workspace can save a public HTTPS page as a project-scoped research snapshot. Review the URL and confirm the fetch explicitly. The project must permit cloud-assisted operations. Changing the project to local-only cancels active requests and prevents subsequent remote-source use in chat. Local-only chat never retrieves these snapshots.

The reader resolves public IPv4 addresses, pins the connection to the validated address while verifying the original TLS hostname, rejects redirects and credentials, and limits response size and duration. It accepts UTF-8 HTML, plain text and Markdown. Query strings, fragments, private addresses, nonstandard ports and compressed responses are rejected. A source that requires sign-in or redirects cannot be fetched by this path.

Snapshots store the URL, title, fetch time, optional server modification time, extracted text and its SHA-256. The server modification time does not establish publication date. Citation previews recheck the stored hash and project scope. Removing a snapshot invalidates its preview. Existing answers can retain citation identifiers until their conversation is removed.

Run the explicit live public documentation probe with `pnpm exec tsx scripts/probe-remote-research.ts --live-public-docs`. This contacts nodejs.org. The controlled UI smoke uses a local ingestion fixture and exercises real storage and the production web client. Search-provider discovery, independent credibility assessment, publication-date verification and paywall access remain outside this slice.
