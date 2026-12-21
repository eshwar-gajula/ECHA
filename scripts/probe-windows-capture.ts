import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { WindowsUiaService } from '../src/windows-uia.js';

// Explicit opt-in opens and briefly foregrounds an ECHA-owned test window.
if (process.platform !== 'win32' || !process.argv.includes('--run-owned-window')) {
  process.stderr.write('Run on an interactive Windows desktop with --run-owned-window.\n');
  process.exit(2);
}
const title = `ECHA capture fixture ${randomBytes(16).toString('hex')}`;
const fixture = fileURLToPath(new URL('./fixtures/windows-capture-window.ps1', import.meta.url));
const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-File', fixture, '-Title', title],
  { windowsHide: false, stdio: ['ignore', 'pipe', 'ignore'], shell: false });
const service = new WindowsUiaService();
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 35_000);
let phase = 'fixture-start';
try {
  await new Promise<void>((resolve, reject) => {
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-256);
      if (/READY (True|False) (True|False)/i.test(output)) resolve();
    });
    child.once('error', reject);
    child.once('exit', () => reject(new Error('FIXTURE_EXITED')));
    controller.signal.addEventListener('abort', () => reject(new Error('PROBE_TIMEOUT')), { once: true });
  });
  phase = 'enumerate';
  const list = await service.listWindows('owned-fixture', controller.signal);
  const target = list.windows.find(window => window.title === title);
  if (!target) throw new Error('FIXTURE_NOT_VISIBLE');
  phase = 'capture';
  const grant = service.approveCapture('owned-fixture', target.id);
  const capture = await service.executeCapture('owned-fixture', grant.approvalId, controller.signal);
  const image = await loadImage(Buffer.from(capture.data, 'base64'));
  const canvas = createCanvas(capture.width, capture.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, capture.width, capture.height).data;
  let different = 0;
  for (let i = 4; i < pixels.length; i += 4) {
    if (pixels[i] !== pixels[0] || pixels[i + 1] !== pixels[1] || pixels[i + 2] !== pixels[2]) different++;
  }
  if (different < 100) throw new Error('CAPTURE_BLANK');
  // The validated image is held only in memory and is never printed or saved.
  process.stdout.write(JSON.stringify({ passed: true, width: capture.width, height: capture.height, dpi: capture.dpi, nonuniformPixels: different }) + '\n');
} catch (error) {
  const code = error instanceof Error && /^[A-Z_]+$/u.test(error.message) ? error.message : 'PROBE_FAILED';
  process.stdout.write(JSON.stringify({ passed: false, phase, code }) + '\n');
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  controller.abort();
  service.dispose();
  child.kill();
}
