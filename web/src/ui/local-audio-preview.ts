/** Own a single browser-local audio preview and release it on replacement. */
export function createLocalAudioPreview(urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL) {
  let current: string | null = null;
  function clear() {
    if (current) urls.revokeObjectURL(current);
    current = null;
  }
  return {
    current: () => current,
    clear,
    replace(file: Blob) {
      const next = urls.createObjectURL(file);
      clear(); current = next;
      return next;
    },
  };
}
