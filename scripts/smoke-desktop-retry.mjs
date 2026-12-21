import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

// Exercises only a copied desktop executable. No managed installation or user data is touched.
if (process.platform !== 'win32') throw new Error('WINDOWS_REQUIRED');
const binary = resolve(process.argv[2] ?? 'native/desktop-shell/target/release/echa-desktop.exe');
const directory = await mkdtemp(join(tmpdir(), 'echa-desktop-retry-')), exe = join(directory, 'echa-desktop.exe');
const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
let child, passed = false;
const env = { ...process.env, ECHA_RETRY_EXE: exe, WEBVIEW2_USER_DATA_FOLDER: join(directory, 'webview') };
for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
function ps(script, extra = {}, timeout = 30000) {
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: { ...env, ...extra }, encoding: 'utf8', windowsHide: true, timeout });
  if (result.status !== 0) throw new Error('DESKTOP_AUTOMATION_FAILED: ' + (result.stderr ?? '').slice(-1500));
  return result.stdout.trim();
}
try {
  await copyFile(binary, exe);
  child = spawn(exe, ['--view', 'developer'], { env, stdio: 'ignore', windowsHide: false });
  const pid = child.pid; assert.ok(pid);
  const result = ps(`
    Add-Type -TypeDefinition @'
    using System;
    using System.Text;
    using System.Runtime.InteropServices;
    public static class EchaNativeMenu {
      [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr window);
      [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr menu);
      [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetMenuStringW(IntPtr menu, uint item, StringBuilder text, int size, uint flags);
      [DllImport("user32.dll")] public static extern uint GetMenuItemID(IntPtr menu, int position);
      [DllImport("user32.dll")] public static extern uint GetMenuState(IntPtr menu, uint item, uint flags);
      [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessageW(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    }
'@
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    $initial = [int]$env:ECHA_RETRY_PID
    $window = [IntPtr]::Zero; $command = [uint32]::MaxValue
    while ([DateTime]::UtcNow -lt $deadline) {
      $process = Get-Process -Id $initial -ErrorAction Stop
      if (-not [string]::Equals($process.Path, $env:ECHA_RETRY_EXE, [StringComparison]::OrdinalIgnoreCase)) { throw 'PROCESS_PATH_MISMATCH' }
      $process.Refresh()
      $window = $process.MainWindowHandle
      if ($window -ne [IntPtr]::Zero) {
        $menu = [EchaNativeMenu]::GetMenu($window)
        if ($menu -ne [IntPtr]::Zero) {
          $count = [EchaNativeMenu]::GetMenuItemCount($menu)
          for ($index = 0; $index -lt $count; $index++) {
            $label = New-Object System.Text.StringBuilder 256
            [void][EchaNativeMenu]::GetMenuStringW($menu, $index, $label, 256, 0x400)
            if ($label.ToString().Replace('&','') -eq 'Retry local runtime') {
              $state = [EchaNativeMenu]::GetMenuState($menu, $index, 0x400)
              if (($state -band 3) -eq 0) { $command = [EchaNativeMenu]::GetMenuItemID($menu, $index); break }
            }
          }
        }
      }
      if ($command -ne [uint32]::MaxValue) { break }
      Start-Sleep -Milliseconds 250
    }
    if ($command -eq [uint32]::MaxValue) { throw 'RETRY_MENU_UNAVAILABLE' }
    if (-not [EchaNativeMenu]::PostMessageW($window, 0x111, [IntPtr]([long]$command), [IntPtr]::Zero)) { throw 'RETRY_MENU_POST_FAILED' }
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    while ([DateTime]::UtcNow -lt $deadline) {
      $replacement = Get-CimInstance Win32_Process -Filter "Name='echa-desktop.exe'" | Where-Object {
        $_.ProcessId -ne $initial -and [string]::Equals($_.ExecutablePath,$env:ECHA_RETRY_EXE,[StringComparison]::OrdinalIgnoreCase)
      } | Select-Object -First 1
      if ($replacement) { [Console]::Write('RESTARTED'); exit 0 }
      Start-Sleep -Milliseconds 250
    }
    throw 'RETRY_DID_NOT_RESTART'
  `, { ECHA_RETRY_PID: String(pid) }, 90000);
  assert.equal(result, 'RESTARTED'); passed = true;
  console.log(JSON.stringify({ passed, nativeDesktop: true, missingLauncherFailure: true, nativeMenuRetry: true, isolatedData: true }));
} finally {
  // Only processes whose executable path exactly matches our temporary copy are stopped.
  try { ps(`Get-CimInstance Win32_Process -Filter "Name='echa-desktop.exe'" | Where-Object {
    [string]::Equals($_.ExecutablePath,$env:ECHA_RETRY_EXE,[StringComparison]::OrdinalIgnoreCase)
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`); } catch { /* Keep the isolated folder if cleanup fails. */ }
  const actual = await realpath(directory); assert.equal(dirname(actual), await realpath(tmpdir()));
  assert.match(basename(actual), /^echa-desktop-retry-[a-zA-Z0-9]+$/u);
  await rm(actual, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
