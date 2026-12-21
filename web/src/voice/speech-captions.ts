export type SpeechCaption = { text: string; timestamp: [number, number] };
export type SpeechCaptionDraft = { text: string; start: string; end: string };

export function captionDrafts(cues: SpeechCaption[], duration: number): SpeechCaptionDraft[] {
  return cues.map(cue => ({ text: cue.text, start: (Math.round(cue.timestamp[0] * 1000) / 1000).toString(),
    end: (Math.min(Math.round(cue.timestamp[1] * 1000), Math.floor(duration * 1000)) / 1000).toString() }));
}

export function reviewedSpeechCaptions(drafts: SpeechCaptionDraft[], duration: number): SpeechCaption[] | null {
  const decimal = /^(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,3})?$/u;
  if (!Array.isArray(drafts) || drafts.length > 256 || drafts.some(draft => !draft ||
      !decimal.test(draft.start) || !decimal.test(draft.end))) return null;
  return speechCaptions(drafts.map(draft => ({ text: draft.text, timestamp: [Number(draft.start), Number(draft.end)] })), duration);
}

export const MAX_CAPTION_IMPORT_BYTES = 256 * 1024;

/** Read plain WebVTT cues. Reject unsupported settings and markup instead of changing their meaning. */
export function parseSpeechWebVtt(input: string, duration: number): SpeechCaption[] | null {
  if (typeof input !== 'string' || new TextEncoder().encode(input).byteLength > MAX_CAPTION_IMPORT_BYTES) return null;
  const normalized = input.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
  const blocks = normalized.trimEnd().split(/\n[ \t]*\n/gu);
  if (blocks.shift() !== 'WEBVTT' || !blocks.length || blocks.length > 256) return null;
  const time = (value: string): number | null => {
    const match = /^(?:(\d{2,3}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/u.exec(value);
    if (!match) return null;
    return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
  };
  const cues: SpeechCaption[] = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    if (!lines[0]?.includes('-->')) lines.shift(); // Optional cue identifier.
    const timing = /^(\S+) --> (\S+)$/u.exec(lines.shift() ?? '');
    if (!timing || !lines.length) return null;
    const start = time(timing[1]!), end = time(timing[2]!);
    const raw = lines.join(' ');
    if (start === null || end === null || /[<>]/u.test(raw) || /&(?!amp;|lt;|gt;)/u.test(raw)) return null;
    const text = raw.replace(/&(amp|lt|gt);/gu, (_, entity: string) => ({ amp: '&', lt: '<', gt: '>' })[entity] ?? '');
    cues.push({ text, timestamp: [start, end] });
  }
  return speechCaptions(cues, duration);
}

/** Reject incomplete or out-of-order model timestamps rather than invent timings. */
export function speechCaptions(value: unknown, duration: number): SpeechCaption[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 256 || !Number.isFinite(duration) || duration <= 0) return null;
  const result: SpeechCaption[] = []; let previous = 0, characters = 0;
  for (const chunk of value) {
    if (!chunk || typeof chunk.text !== 'string' || !Array.isArray(chunk.timestamp) || chunk.timestamp.length !== 2) return null;
    const text = chunk.text.trim(), [start, end] = chunk.timestamp;
    if (!text || /[\x00-\x1f\x7f-\x9f]/u.test(text) || /[\uD800-\uDFFF]/u.test(text) ||
        typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) ||
        start < previous || end <= start || end > duration || Math.round(end * 1000) <= Math.round(start * 1000)) return null;
    characters += text.length; if (characters > 16_000) return null;
    result.push({ text, timestamp: [start, end] }); previous = end;
  }
  return result;
}

export function speechWebVtt(value: unknown, duration: number): string | null {
  const captions = speechCaptions(value, duration);
  if (!captions) return null;
  const stamp = (seconds: number) => {
    const ms = Math.round(seconds * 1000), hours = Math.floor(ms / 3_600_000), minutes = Math.floor(ms / 60_000) % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
  };
  const escape = (text: string) => text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');
  return 'WEBVTT\n\n' + captions.map((cue, index) => `${index + 1}\n${stamp(cue.timestamp[0])} --> ${stamp(cue.timestamp[1])}\n${escape(cue.text)}\n`).join('\n');
}
