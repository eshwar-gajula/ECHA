import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { ownedNotepadTransport, runNotepadFixtureActions } from '../src/windows-notepad-probe.js';
import { WindowsUiaService, WindowsUiaSidecarTransport } from '../src/windows-uia.js';
import { discoverOwnedNotepad } from '../src/windows-notepad-discovery.js';
import { assertNotepadPreflight, assertNotepadWindowPreflight } from '../src/windows-notepad-preflight.js';

function notepadExecutable(): string {
  const windows = process.env.SystemRoot ?? 'C:\\Windows';
  const classic = resolve(windows, 'System32', 'notepad.exe');
  // Modern Windows can install Notepad as a signed application package.
  // Resolve only the registered Microsoft.WindowsNotepad manifest.
  const powershell = resolve(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; $p=Get-AppxPackage -Name Microsoft.WindowsNotepad | Select-Object -First 1; if (!$p) { exit 1 }; $m=Get-AppxPackageManifest -Package $p.PackageFullName; $a=$m.Package.Applications.Application | Where-Object { $_.Id -eq 'App' }; if ($a.Executable -ne 'Notepad\\Notepad.exe') { exit 2 }; [Console]::Write((Join-Path $p.InstallLocation $a.Executable))"],
  { windowsHide: true, encoding: 'utf8', timeout: 10_000 });
  if (!result.error && result.status === 0 && result.stdout.trim()) return resolve(result.stdout.trim());
  return classic;
}

// This probe opens an interactive application and writes only its own temp file.
if (process.platform !== 'win32' || !process.argv.includes('--run-owned-notepad')) {
  console.error('Run on an interactive Windows desktop with --run-owned-notepad.');
  process.exitCode = 2;
} else {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35_000);
  let directory: string | undefined, fixtureFile: string | undefined, child: ReturnType<typeof spawn> | undefined, service: WindowsUiaService | undefined;
  let stage = 'fixture';
  try {
    // Modern Notepad can broker a new file into an existing process. Avoid
    // opening the fixture at all when a pre-existing instance is present.
    // The subsequent child PID and unique filename checks still apply.
    stage = 'process-preflight';
    const windows = process.env.SystemRoot ?? 'C:\\Windows';
    const powershell = resolve(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    assertNotepadPreflight(spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; if ([System.Diagnostics.Process]::GetProcessesByName('Notepad').Length -gt 0) { [Console]::Write('running') } else { [Console]::Write('clear') }"] ,
    { windowsHide: true, encoding: 'utf8', timeout: 10_000 }));
    const preflight = new WindowsUiaService();
    try { assertNotepadWindowPreflight(await preflight.listWindows('notepad-preflight', controller.signal)); }
    finally { preflight.dispose(); }
    stage = 'fixture';
    const root = await realpath(tmpdir());
    stage = 'temporary-directory';
    directory = await mkdtemp(join(root, 'echa-notepad-probe-'));
    if (dirname(await realpath(directory)) !== root) throw new Error('INVALID_TEMP_DIRECTORY');
    const filename = `echa-uia-${randomBytes(16).toString('hex')}.txt`;
    const file = join(directory, filename);
    stage = 'temporary-file';
    await writeFile(file, 'ECHA isolated fixture\n', { flag: 'wx' });
    fixtureFile = file;
    const executable = notepadExecutable();
    stage = 'launch';
    child = spawn(executable, [file], { shell: false, windowsHide: false, stdio: 'ignore' });
    const launched = child;
    await new Promise<void>((resolve, reject) => {
      launched.once('spawn', resolve);
      launched.once('error', reject);
    });
    if (!child.pid) throw new Error('FIXTURE_PID_MISSING');
    service = new WindowsUiaService(ownedNotepadTransport(new WindowsUiaSidecarTransport(), child.pid, basename(file)));
    stage = 'discover';
    // Notepad may take a moment to expose its window. Retry discovery only.
    await discoverOwnedNotepad(service, 'owned-notepad', controller.signal, async (ms, signal) => {
      if (launched.exitCode !== null) throw new Error('FIXTURE_PROCESS_EXITED');
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) { reject(signal.reason); return; }
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
        signal.addEventListener('abort', abort, { once: true });
      });
    });
    stage = 'edit-save-verify';
    await runNotepadFixtureActions(service, 'owned-notepad', 'ECHA approved Notepad verification\n', file, directory, controller.signal);
    console.log(JSON.stringify({ passed: true, evidence: 'owned-notepad-uia', verified: 'saved-file-content' }));
  } catch (error) {
    const errorCode = (error as NodeJS.ErrnoException)?.code;
    const code = controller.signal.aborted ? 'PROBE_TIMEOUT' : error instanceof Error && /^[A-Z_]{1,80}$/u.test(error.message) ? error.message :
      typeof errorCode === 'string' && /^[A-Z_]{1,40}$/u.test(errorCode) ? errorCode : 'PROBE_FAILED';
    console.error(JSON.stringify({ passed: false, stage, code }));
    process.exitCode = 1;
  } finally {
    clearTimeout(timer); controller.abort(); service?.dispose();
    // Only the process we launched is eligible for termination. Never find or
    // terminate a process by image name, and never close an existing window.
    if (child && child.exitCode === null) {
      const launched = child;
      await new Promise<void>(resolve => {
        const deadline = setTimeout(resolve, 3000);
        launched.once('exit', () => { clearTimeout(deadline); resolve(); });
        launched.kill();
      });
    }
    if (directory) {
      // Remove only the file we created. An unexpected directory entry is
      // preserved and reported as a cleanup failure.
      try {
        if (fixtureFile) await unlink(fixtureFile);
        await rmdir(directory);
      }
      catch { console.error('Owned temporary fixture cleanup failed.'); process.exitCode = 1; }
    }
  }
}
