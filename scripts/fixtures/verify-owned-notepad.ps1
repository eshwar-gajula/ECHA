param([Parameter(Mandatory=$true)][ValidateSet('verify','close')][string]$Mode,
  [Parameter(Mandatory=$true)][int]$ProcessId, [Parameter(Mandatory=$true)][string]$CreationTime,
  [Parameter(Mandatory=$true)][string]$Hwnd, [Parameter(Mandatory=$true)][string]$Filename)
$ErrorActionPreference = 'Stop'
try {
  if ($ProcessId -lt 1 -or $CreationTime -notmatch '^\d{1,20}$' -or $Hwnd -notmatch '^\d{1,20}$' -or
      $Filename -cnotmatch '^echa-uia-[a-f0-9]{32}\.txt$') { throw 'invalid' }
  $package = Get-AppxPackage -Name Microsoft.WindowsNotepad | Select-Object -First 1
  if (!$package) { throw 'invalid' }
  $manifest = Get-AppxPackageManifest -Package $package.PackageFullName
  $app = $manifest.Package.Applications.Application | Where-Object { $_.Id -eq 'App' }
  if (!$app -or $app.Executable -ne 'Notepad\Notepad.exe') { throw 'invalid' }
  $process = [Diagnostics.Process]::GetProcessById($ProcessId)
  $null = $process.Handle
  $expectedPath = [IO.Path]::GetFullPath((Join-Path $package.InstallLocation $app.Executable))
  if ($process.ProcessName -ine 'Notepad' -or !$process.Path -or
      ![string]::Equals($process.Path, $expectedPath, [StringComparison]::OrdinalIgnoreCase) -or
      $process.StartTime.ToFileTimeUtc().ToString() -ne $CreationTime) { throw 'invalid' }
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class EchaOwnedWindow {
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
  [DllImport("user32.dll", SetLastError=true)] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
}
'@
  $handle = [IntPtr]::new([long]$Hwnd); [uint32]$owner = 0
  $null = [EchaOwnedWindow]::GetWindowThreadProcessId($handle, [ref]$owner)
  $title = [Text.StringBuilder]::new(256)
  $null = [EchaOwnedWindow]::GetWindowText($handle, $title, 256)
  if ($owner -ne $ProcessId -or ($title.ToString() -cne $Filename -and $title.ToString() -cne ($Filename + ' - Notepad'))) { throw 'invalid' }
  if ($Mode -eq 'close' -and ![EchaOwnedWindow]::PostMessage($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'invalid' }
  [Console]::Write('ok')
} catch { exit 1 }
