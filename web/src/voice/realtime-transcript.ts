/** In-memory display only. Realtime transcripts may differ from the audio heard. */
export type RealtimeTranscriptEntry = Readonly<{
  id: string; role: 'user' | 'assistant'; text: string;
}>;

const MAX_ITEMS = 40;
const MAX_PARTS = 32;
const MAX_PART_CHARACTERS = 4_000;
const MAX_TOTAL_CHARACTERS = 32_000;
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
const validIndex = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) < MAX_PARTS;
const cleanText = (value: string) => {
  const clipped = value.slice(0, MAX_PART_CHARACTERS).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu, '').trim();
  return clipped.replace(/[\uD800-\uDBFF]$/u, '');
};

type Item = { previous: string | null; linked: boolean; removed: boolean; parts: Map<number, RealtimeTranscriptEntry> };

/** Accepts parsed server events. No network, storage, logging or draft side effects. */
export class RealtimeTranscript {
  private readonly items = new Map<string, Item>();

  private item(id: string): Item {
    let item = this.items.get(id);
    if (!item) {
      item = { previous: null, linked: false, removed: false, parts: new Map() };
      this.items.set(id, item);
      while (this.items.size > MAX_ITEMS) this.items.delete(this.items.keys().next().value!);
    }
    return item;
  }

  /** Returns true only when the displayed transcript or its ordering may change. */
  ingest(event: unknown): boolean {
    if (!event || typeof event !== 'object' || Array.isArray(event)) return false;
    const data = event as Record<string, unknown>;
    if (data.type === 'conversation.item.added' || data.type === 'conversation.item.created') {
      const raw = data.item;
      if (!raw || typeof raw !== 'object' || !('id' in raw) || !validId(raw.id) ||
          !(data.previous_item_id === null || validId(data.previous_item_id)) || data.previous_item_id === raw.id) return false;
      const item = this.item(raw.id);
      if (item.linked && item.previous === data.previous_item_id) return false;
      const before = this.snapshot().map(part => part.id).join('\0');
      item.previous = data.previous_item_id; item.linked = true;
      return before !== this.snapshot().map(part => part.id).join('\0');
    }
    if (data.type === 'conversation.item.deleted' || data.type === 'conversation.item.truncated') {
      if (!validId(data.item_id)) return false;
      const item = this.item(data.item_id);
      const changed = item.parts.size > 0;
      // Truncation removes unheard audio; its final text cannot be aligned reliably.
      item.parts.clear(); item.removed = true;
      return changed;
    }
    const role = data.type === 'conversation.item.input_audio_transcription.completed' ? 'user'
      : data.type === 'response.output_audio_transcript.done' ? 'assistant' : null;
    if (!role || !validId(data.item_id) || !validIndex(data.content_index) || typeof data.transcript !== 'string') return false;
    const text = cleanText(data.transcript);
    if (!text) return false;
    const item = this.item(data.item_id);
    if (item.removed || item.parts.has(data.content_index)) return false;
    item.parts.set(data.content_index, { id: `${data.item_id}:${data.content_index}`, role, text });
    // Evict oldest whole items until the total text is bounded.
    while (this.characterCount() > MAX_TOTAL_CHARACTERS && this.items.size > 1) {
      const oldest = this.items.keys().next().value!;
      if (oldest === data.item_id) break;
      this.items.delete(oldest);
    }
    // A single item may itself contain many content parts.
    if (this.characterCount() > MAX_TOTAL_CHARACTERS) { item.parts.delete(data.content_index); return false; }
    return true;
  }

  private characterCount() {
    let count = 0;
    for (const item of this.items.values()) for (const part of item.parts.values()) count += part.text.length;
    return count;
  }

  snapshot(): RealtimeTranscriptEntry[] {
    const result: RealtimeTranscriptEntry[] = [], visited = new Set<string>(), visiting = new Set<string>();
    const visit = (id: string) => {
      if (visited.has(id) || visiting.has(id)) return;
      const item = this.items.get(id);
      if (!item) return;
      visiting.add(id);
      if (item.previous) visit(item.previous);
      visiting.delete(id); visited.add(id);
      for (const [, part] of [...item.parts.entries()].sort(([a], [b]) => a - b)) result.push({ ...part });
    };
    for (const id of this.items.keys()) visit(id);
    return result;
  }

  clear() { this.items.clear(); }
}
