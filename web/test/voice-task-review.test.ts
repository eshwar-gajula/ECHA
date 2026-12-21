import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_VOICE_TASK_OBJECTIVE, validateVoiceTaskObjective } from '../src/ui/voice-task-review-validation.js';

test('reviewed voice task objectives are nonblank and bounded', () => {
  assert.equal(validateVoiceTaskObjective('  Review the build\nthen report  '), null);
  assert.equal(validateVoiceTaskObjective('x'.repeat(MAX_VOICE_TASK_OBJECTIVE)), null);
  for (const value of ['', ' \t\n ', 'x'.repeat(MAX_VOICE_TASK_OBJECTIVE + 1)])
    assert.ok(validateVoiceTaskObjective(value));
});

test('review rejects hidden control and direction-changing characters', () => {
  for (const value of ['Review\0file', 'Review\u001b[31m', 'Review\u202efile', 'Review\u2066file'])
    assert.ok(validateVoiceTaskObjective(value));
  assert.equal(validateVoiceTaskObjective('Résumé: समीक्षा\nCheck\tresults'), null);
});
