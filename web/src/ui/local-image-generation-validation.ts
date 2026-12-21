export type LocalImageGenerationInput = {
  prompt: string;
  width: number;
  height: number;
  steps: number;
  seed?: number;
};

export type LocalImageGenerationDraft = {
  prompt: string;
  width: string;
  height: string;
  steps: string;
  seed: string;
};

export const initialLocalImageDraft: LocalImageGenerationDraft = {
  prompt: '', width: '512', height: '512', steps: '20', seed: ''
};

/** Validate the same limits enforced by the local generation endpoint. */
export function validateLocalImageDraft(draft: LocalImageGenerationDraft): {
  input: LocalImageGenerationInput | null;
  errors: Partial<Record<keyof LocalImageGenerationDraft, string>>;
} {
  const errors: Partial<Record<keyof LocalImageGenerationDraft, string>> = {};
  const prompt = draft.prompt.trim();
  if (!prompt || draft.prompt.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(draft.prompt)) {
    errors.prompt = 'Enter a prompt of up to 2,000 characters without control characters.';
  }
  function integer(value: string) { return /^\d+$/u.test(value) ? Number(value) : NaN; }
  const width = integer(draft.width), height = integer(draft.height), steps = integer(draft.steps);
  for (const [field, value] of [['width', width], ['height', height]] as const) {
    if (!Number.isSafeInteger(value) || value < 256 || value > 1024 || value % 8 !== 0) {
      errors[field] = 'Use a whole number from 256 to 1,024, in increments of 8.';
    }
  }
  if (!Number.isSafeInteger(steps) || steps < 1 || steps > 50) errors.steps = 'Use a whole number from 1 to 50.';
  const seed = draft.seed === '' ? undefined : integer(draft.seed);
  if (seed !== undefined && (!Number.isSafeInteger(seed) || seed < 0 || seed > 2147483647)) {
    errors.seed = 'Leave blank for a random seed or enter a whole number from 0 to 2,147,483,647.';
  }
  return { errors, input: Object.keys(errors).length ? null : { prompt, width, height, steps, ...(seed === undefined ? {} : { seed }) } };
}
