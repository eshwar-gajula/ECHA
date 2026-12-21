import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error The smoke runner shares a plain JavaScript helper.
import { cleanupSmokeBrowser } from '../web/scripts/smoke-browser-cleanup.mjs';

test('Windows cleanup targets the exact profile and executable even when the launcher exited', async () => {
  const calls: unknown[] = [];
  await cleanupSmokeBrowser({ platform: 'win32', child: { exitCode: 0, kill() { throw new Error('unexpected kill'); } },
    profile: 'C:\\Temp\\echa-web-smoke-unique\\chrome-profile', executable: 'C:\\Edge\\msedge.exe',
    async closeBrowser() { calls.push('close'); throw new Error('disconnected'); },
    async terminateProfile(profile: string, executable: string) { calls.push([profile, executable]); } });
  assert.deepEqual(calls, ['close', ['C:\\Temp\\echa-web-smoke-unique\\chrome-profile', 'C:\\Edge\\msedge.exe']]);
});

test('scoped cleanup failures propagate and non-Windows cleanup only signals the owned child', async () => {
  await assert.rejects(cleanupSmokeBrowser({ platform: 'win32', profile: 'profile', executable: 'browser',
    async terminateProfile() { throw new Error('cleanup failed'); } }), /cleanup failed/u);
  const signals: string[] = [];
  await cleanupSmokeBrowser({ platform: 'linux', child: { exitCode: null, signalCode: null, kill(signal: string) { signals.push(signal); } },
    profile: 'profile', executable: 'browser', async terminateProfile() { throw new Error('unexpected profile cleanup'); } });
  assert.deepEqual(signals, ['SIGTERM']);
});
