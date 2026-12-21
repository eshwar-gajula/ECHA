import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WindowsUiaService, WindowsUiaSidecarTransport, type WindowsUiaTransport } from '../src/windows-uia.js';

// Only the exact child window is eligible. This probe needs an unlocked interactive desktop.
if (process.platform !== 'win32' || !process.argv.includes('--run-owned-window')) throw new Error('Pass --run-owned-window on an interactive Windows desktop.');
const title = 'ECHA UIA fixture ' + randomBytes(16).toString('hex');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
const shell = resolve(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-File', resolve('scripts/fixtures/uia-stateful-window.ps1'), '-Title', title],
  { env, windowsHide: false, stdio: 'ignore' });
let childError: Error | undefined;
child.on('error', error => { childError = error; });
const base = new WindowsUiaSidecarTransport();
let pinned: { hwnd: string; process_id: number; creation_time: string; session_id: number } | undefined;
const same = (target: NonNullable<typeof pinned>) => !!pinned && target.hwnd === pinned.hwnd && target.process_id === pinned.process_id &&
  target.creation_time === pinned.creation_time && target.session_id === pinned.session_id;
const transport: WindowsUiaTransport = {
  async enumerate(signal) {
    const result = await base.enumerate(signal) as { windows: Array<{ identity: NonNullable<typeof pinned>; title: string }> };
    const matches = result.windows.filter(window => window.identity.process_id === child.pid && window.title === title);
    if (matches.length !== 1 || pinned && !same(matches[0]!.identity)) throw new Error('OWNED_WINDOW_NOT_UNIQUE');
    pinned = { ...matches[0]!.identity };
    return { windows: matches, truncated: false };
  },
  inspect(target, signal) { if (!same(target)) throw new Error('OWNED_WINDOW_CHANGED'); return base.inspect(target, signal); },
  act(target, action, signal) { if (!same(target)) throw new Error('OWNED_WINDOW_CHANGED'); return base.act(target, action, signal); }
};
const service = new WindowsUiaService(transport, 'win32');
try {
  let target;
  let discoveryError = 'WINDOW_NOT_FOUND';
  for (let attempt = 0; attempt < 30; attempt++) {
    if (childError || child.exitCode !== null) throw new Error('OWNED_WINDOW_PROCESS_FAILED');
    try { target = (await service.listWindows('fixture')).windows[0]; }
    catch (error) { if (error instanceof Error && /^[A-Z_]{1,80}$/u.test(error.message)) discoveryError = error.message; }
    if (target) break;
    await delay(250);
  }
  assert.ok(target, `Owned fixture window unavailable: ${discoveryError}`);
  const find = async (name: string) => {
    const tree = await service.inspect('fixture', target!.id);
    const matches = tree.nodes.filter(node => !node.password && node.name === name);
    assert.equal(matches.length, 1, 'Expected unique fixture control.');
    return matches[0]!;
  };
  const check = await find('ECHA fixture checkbox'); assert.equal(check.toggleState, 0);
  const toggle = { kind: 'toggle', controlType: 50002, automationId: check.automationId, expectedName: check.name,
    expectedBounds: check.bounds, expectedState: 0 } as const;
  await service.executeAction('fixture', service.approveAction('fixture', target.id, toggle).approvalId);
  assert.equal((await find(check.name)).toggleState, 1);
  const stale = service.approveAction('fixture', target.id, toggle);
  await assert.rejects(service.executeAction('fixture', stale.approvalId), /UIA_ACTION_STATE_CHANGED/u);
  assert.equal((await find(check.name)).toggleState, 1);
  const radio = await find('ECHA fixture second'); assert.equal(radio.selected, false);
  const select = { kind: 'select', controlType: 50013, automationId: radio.automationId, expectedName: radio.name,
    expectedBounds: radio.bounds, expectedSelected: false } as const;
  await service.executeAction('fixture', service.approveAction('fixture', target.id, select).approvalId);
  assert.equal((await find(radio.name)).selected, true);
  assert.equal((await find('ECHA fixture first')).selected, false);
  console.log(JSON.stringify({ passed: true, evidence: 'owned-window-native-uia', checkbox: true, radio: true, staleStateRejected: true }));
} finally { service.dispose(); if (child.exitCode === null && child.pid) child.kill(); }
