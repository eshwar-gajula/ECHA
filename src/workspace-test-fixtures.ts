/** Text-only assets supported by the isolated Node test snapshot. They are
 * copied into the disposable container and never interpreted on the host. */
export function isWorkspaceTestFixturePath(path: string): boolean {
  return /(?:^|\/)package\.json$/iu.test(path) ||
    /(?:^|\/)(?:fixtures|__fixtures__|testdata)(?:\/|$)/iu.test(path) &&
    /\.(?:json|jsonc|txt|csv|md|ya?ml|xml)$/iu.test(path);
}
