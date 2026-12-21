param([Parameter(Mandatory = $true)][string]$Title, [switch]$PasswordField)

$ErrorActionPreference = 'Stop'
if ($Title -notmatch '^ECHA capture fixture [a-f0-9]{32}$') { throw 'Invalid fixture title' }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class EchaCaptureFixtureNative {
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetWindowDisplayAffinity(IntPtr hwnd, uint affinity);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
}
'@
$window = New-Object System.Windows.Forms.Form
$window.Text = $Title
$window.StartPosition = 'CenterScreen'
$window.ClientSize = New-Object System.Drawing.Size(540, 320)
$window.Opacity = 0.99
$label = New-Object System.Windows.Forms.Label
$label.Text = 'ECHA owned capture verification'
$label.AutoSize = $true
$label.Location = New-Object System.Drawing.Point(32, 32)
$window.Controls.Add($label)
if ($PasswordField) {
  $protectedInput = New-Object System.Windows.Forms.TextBox
  $protectedInput.UseSystemPasswordChar = $true
  $protectedInput.Text = 'ECHA fixture only'
  $protectedInput.Location = New-Object System.Drawing.Point(32, 80)
  $window.Controls.Add($protectedInput)
}
$window.Add_Shown({
  $affinitySet = [EchaCaptureFixtureNative]::SetWindowDisplayAffinity($window.Handle, 0)
  $foregroundRequested = [EchaCaptureFixtureNative]::SetForegroundWindow($window.Handle)
  [Console]::WriteLine("READY $affinitySet $foregroundRequested")
})
try { [System.Windows.Forms.Application]::Run($window) }
finally { $window.Dispose() }
