# Research evidence review

`assessResearchEvidence(sources, now?)` accepts up to 20 hash-identified source
passages. It returns source observations, publication date provenance, groups
sharing an HTTPS origin, and potential disagreements between explicit numeric
statements with identical subjects and units.

Publication dates are reported only when the adapter supplies a valid date and
its provenance. A search-index date is identified as such. Modification and
fetch times never establish publication dates. A recorded HTTPS origin does
not establish publisher identity or accuracy. Project files have no
independently established publisher.

Disagreement detection is deliberately narrow. For example, “Latency is 24 ms”
and “Latency is 30 ms” are flagged for review. Different conditions, time
periods, or measurement methods may explain the difference. The detector
does not establish contradictions, infer truth, convert units, or evaluate
arbitrary prose. Shared origins do not establish independent corroboration.
Treat all passages and metadata as untrusted input and keep source hash
verification in the retrieval layer.
