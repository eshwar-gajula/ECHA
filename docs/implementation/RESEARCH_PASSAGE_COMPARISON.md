# Comparing research passages

`compareResearchPassages` compares up to 20 verified, hash-bound passages.
Each input identifies a source version, its starting line and the original
excerpt with line breaks preserved. The caller must verify the source hash
before supplying the excerpt, whether it comes from the project workspace or
the remote research store.

The result contains potential disagreements between explicit single-line
affirmative and negative statements with the same subject and predicate.
Each statement includes its source ID, SHA-256, original line range and quote
for opening the supporting passage. The comparison does not decide which
source is correct. It skips common hedges and conditions, does not resolve
pronouns or synonyms, and does not understand arbitrary prose. Present these
signals for review alongside the original sources. The separate evidence
quality assessment covers date provenance and numeric differences.
