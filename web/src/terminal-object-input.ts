export const MAX_TERMINAL_OBJECT_IDS = 32;

/** Parse a user-entered list without permitting Git batch commands or shell syntax. */
export function parseTerminalObjectIds(value: string): string[] | undefined {
  if (value.length > 4096) return undefined;
  const ids = value.trim().split(/\s+/u);
  if (ids.length > MAX_TERMINAL_OBJECT_IDS || ids.some(id => (id.length !== 40 && id.length !== 64) || /[^a-fA-F0-9]/u.test(id))) return undefined;
  return ids;
}
