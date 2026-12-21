/** Redact common credential formats at persistence and model-facing boundaries. */
const patterns = [
  /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/gu,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/giu,
  /(["']?\b(?:api[_-]?(?:key|token)|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|secret|token)\b["']?\s*[:=]\s*["']?)([^\s"'\x60,;}{]{4,})/giu
];

/** Match credential fields by name even when their values have no recognizable format. */
export function isSensitiveCredentialField(key: string): boolean {
  return /^(?:authorization|proxy[_-]?authorization|(?:set[_-]?)?cookies?|(?:x[_-]?)?api[_-]?(?:key|token|secret)|(?:access|refresh|id|session|auth|bearer)[_-]?token|client[_-]?secret|(?:aws[_-]?)?secret[_-]?access[_-]?key|(?:ssh[_-]?)?private[_-]?key|password|passphrase|secret|token)$/iu.test(key);
}

export function redactSecrets(text: string): string {
  // PEM and OpenPGP private keys may be truncated in logs or streaming output.
  // Consume through the matching footer or end of input so a partial key never
  // escapes redaction. Public certificates and public keys remain readable.
  let result = text.replace(/-----BEGIN ([A-Z0-9 ]{0,48}PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?(?:-----END \1-----|$)/giu, '[REDACTED]');
  for (const pattern of patterns) {
    result = result.replace(pattern, (match: string, prefix?: string) =>
      typeof prefix === 'string' ? prefix + '[REDACTED]' : '[REDACTED]');
  }
  return result;
}

export function redactJsonSecrets(value: unknown): unknown {
  if (typeof value === 'string') return redactSecrets(value);
  if (Array.isArray(value)) return value.map(redactJsonSecrets);
  if (value && typeof value === 'object') {
    const entries: Array<[string, unknown]> = [];
    const keys = new Set<string>();
    for (const [key, item] of Object.entries(value)) {
      const safeKey = redactSecrets(key);
      // Two distinct properties can collapse to the same redacted name. Fail
      // closed instead of silently replacing a value in the result.
      if (keys.has(safeKey)) throw new Error('REDACTED_JSON_KEY_COLLISION');
      keys.add(safeKey);
      entries.push([safeKey, isSensitiveCredentialField(key) ? '[REDACTED]' : redactJsonSecrets(item)]);
    }
    return Object.fromEntries(entries);
  }
  return value;
}
