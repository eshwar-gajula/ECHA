import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WindowsUiaError, WindowsUiaService } from '../src/windows-uia.js';

// Explicit opt-in opens an ECHA-owned window containing only synthetic text.
if (process.platform !== 'win32' || !process.argv.includes('--run-owned-window')) throw new Error('Pass --run-owned-window on interactive Windows.');
const title = `ECHA capture fixture ${randomBytes(16).toString('hex')}`;
const fixture = fileURLToPath(new URL('./fixtures/windows-capture-window.ps1', import.meta.url));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'));
const shell = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const child = spawn(shell, ['-NoProfile', '-STA', '-File', fixture, '-Title', title, '-PasswordField'],
  { env, windowsHide: false, stdio: ['ignore', 'pipe', 'ignore'], shell: false });
const service = new WindowsUiaService();
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 35_000);
try {
  await new Promise<void>((resolve, reject) => {
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-256);
      if (/READY (True|False) (True|False)/iu.test(output)) resolve();
    });
    child.once('error', reject);
    child.once('exit', () => reject(new Error('FIXTURE_EXITED')));
    controller.signal.addEventListener('abort', () => reject(new Error('PROBE_TIMEOUT')), { once: true });
  });
  const target = (await service.listWindows('owned-password-fixture', controller.signal)).windows.find(window => window.title === title);
  assert.ok(target, 'Owned fixture was not found.');
  const tree = await service.inspect('owned-password-fixture', target.id, controller.signal);
  assert.ok(tree.nodes.some(node => node.password), 'Native UIA must identify the fixture password control.');
  const grant = service.approveCapture('owned-password-fixture', target.id);
  await assert.rejects(service.executeCapture('owned-password-fixture', grant.approvalId, controller.signal),
    (error: unknown) => error instanceof WindowsUiaError && error.code === 'UIA_PASSWORD_CONTROL_BLOCKED');
  console.log(JSON.stringify({ passed: true, nativePasswordDetected: true, captureBlocked: true }));
} finally {
  clearTimeout(timer); controller.abort(); service.dispose(); child.kill();
}
