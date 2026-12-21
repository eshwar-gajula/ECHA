import assert from 'node:assert/strict';
import test from 'node:test';
import { initialLocalImageDraft, validateLocalImageDraft } from '../src/ui/local-image-generation-validation.js';

test('local image draft requires a prompt and normalizes valid values', () => {
  assert.ok(validateLocalImageDraft(initialLocalImageDraft).errors.prompt);
  const result = validateLocalImageDraft({ ...initialLocalImageDraft, prompt: '  A quiet landscape  ', seed: '0' });
  assert.deepEqual(result.input, { prompt: 'A quiet landscape', width: 512, height: 512, steps: 20, seed: 0 });
  assert.deepEqual(result.errors, {});
  assert.equal('seed' in validateLocalImageDraft({ ...initialLocalImageDraft, prompt: 'Image' }).input!, false);
});

test('local image draft enforces endpoint bounds and exact integer syntax', () => {
  const valid = { prompt: 'Image', width: '256', height: '1024', steps: '50', seed: '2147483647' };
  assert.ok(validateLocalImageDraft(valid).input);
  for (const [field, values] of Object.entries({
    prompt: [' ', 'a'.repeat(2001), 'bad\u0000prompt'], width: ['255', '257', '1032', '1e3', ''],
    height: ['0', '1025', '512.5'], steps: ['0', '51', '-1', '1.5'], seed: ['-1', '2147483648', '1e2']
  })) for (const value of values) {
    const result = validateLocalImageDraft({ ...valid, [field]: value });
    assert.equal(result.input, null, `${field}=${value}`);
    assert.ok(result.errors[field as keyof typeof valid]);
  }
});
