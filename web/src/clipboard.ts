export type TextClipboard = Pick<Clipboard, 'writeText'>;
export type TextCopyResult = 'copied' | 'failed';

/** Copy only after an explicit user action. Clipboard access can be unavailable or denied. */
export async function copyTextToClipboard(text: string, clipboard: TextClipboard | undefined): Promise<TextCopyResult> {
  if (!clipboard) return 'failed';
  try {
    await clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
