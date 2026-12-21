$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows DPAPI is required.' }
$secret = [Console]::In.ReadToEnd()
if ($secret -notmatch '^[A-Za-z0-9._~+/=-]{16,2048}$') { throw 'Invalid token.' }
$directory = Join-Path (Split-Path -Parent $PSScriptRoot) '.data'
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$path = Join-Path $directory 'google-calendar-refresh.key.dpapi'
if (Test-Path -LiteralPath $path) { throw 'Existing credential file. Remove it explicitly before replacing it.' }
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$acl = New-Object Security.AccessControl.FileSecurity
$acl.SetAccessRuleProtection($true, $false)
$rights = [Security.AccessControl.FileSystemRights]::FullControl
$allow = [Security.AccessControl.AccessControlType]::Allow
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity.User, $rights, $allow))
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-18'), $rights, $allow))
$secure = ConvertTo-SecureString -String $secret -AsPlainText -Force
$ciphertext = ConvertFrom-SecureString -SecureString $secure
$stream = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
  $bytes = [Text.Encoding]::UTF8.GetBytes($ciphertext)
  $stream.Write($bytes, 0, $bytes.Length)
} finally { $stream.Dispose() }
Set-Acl -LiteralPath $path -AclObject $acl
$decoded = ConvertTo-SecureString -String ([IO.File]::ReadAllText($path))
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($decoded)
try {
  if ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) -cne $secret) { throw 'DPAPI verification failed.' }
} finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer); $decoded.Dispose(); $secure.Dispose() }
