import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releaseSpeechOutput } from '../src/voice/speech-output-lifetime';

test('changing an answer or hiding the page releases generation, playback and its object URL', () => {
  const calls: string[] = [];
  const controller = new AbortController();
  controller.signal.addEventListener('abort', () => calls.push('abort'));
  const player = { pause: () => calls.push('pause'), removeAttribute: (name: string) => calls.push(`remove:${name}`) };
  releaseSpeechOutput({ session: { controller, output: { dispose: () => calls.push('dispose') } }, player,
    url: 'blob:local', stopped: current => { assert.equal(current, player); calls.push('stopped'); },
    revoke: url => calls.push(`revoke:${url}`) });
  assert.deepEqual(calls, ['abort', 'dispose', 'stopped', 'pause', 'remove:src', 'revoke:blob:local']);
  assert.equal(controller.signal.aborted, true);
});

test('releasing an absent speech output has no side effects', () => {
  releaseSpeechOutput({ session: null, player: null, url: null,
    stopped: () => assert.fail('No player'), revoke: () => assert.fail('No URL') });
});
