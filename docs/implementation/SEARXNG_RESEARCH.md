# SearXNG research search

The optional adapter in `src/searxng-research.ts` uses the documented
[SearXNG search API](https://docs.searxng.org/dev/search_api.html). Configure a
trusted administrator-managed instance with JSON output enabled in its
`search.formats` settings. Pass its literal loopback HTTP origin to
`searchSearxng`, for example `http://127.0.0.1:8888`. No origin is configured by
default. The application must obtain it from trusted configuration, never from
an HTTP request.

Search requires explicit user consent and a current cloud-assisted project
policy. Even a loopback SearXNG instance can forward the query to external
engines. Do not pass private or sensitive project content. The caller must
cancel the request when the policy is revoked, and must recheck the policy
revision before using results. The adapter checks policy before and after the
request, limits the response to 512 KB and the duration to 12 seconds, refuses
redirects, and returns up to ten sanitized links with engine and date metadata.
Search snippets are untrusted leads. Fetch an approved source using the
separately consented remote-source ingestion flow to obtain hash-bound evidence.

The adapter tests use a controlled fetch implementation. A running configured
SearXNG instance and live search engines have not been verified by those tests.
