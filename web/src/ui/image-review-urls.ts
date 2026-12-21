/** Owns two local image previews. The caller releases them on scope or page changes. */
export function createImageReviewUrls(urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL) {
  const slots: [string | null, string | null] = [null, null];
  function clear(index: 0 | 1) {
    if (slots[index]) urls.revokeObjectURL(slots[index]!);
    slots[index] = null;
  }
  return {
    current: (index: 0 | 1) => slots[index],
    replace(index: 0 | 1, file: Blob | null) {
      const next = file ? urls.createObjectURL(file) : null;
      clear(index); slots[index] = next;
      return next;
    },
    clear: () => { clear(0); clear(1); }
  };
}
