param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Install', 'Start', 'Rollback', 'Status', 'ShowToken', 'RotateToken', 'Backup', 'Restore', 'Uninstall')]
  [string]$Action,
  [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'ECHA\installation'),
  [string]$DataRoot = (Join-Path $env:LOCALAPPDATA 'ECHA\data'),
  [int]$Port = 8766,
  [string]$SourceDatabase,
  [string]$DestinationDirectory,
  [string]$PublisherSha256,
  [string]$NodePublisherSha256,
  [string]$ManifestSha256,
  [switch]$ConfirmUninstall,
  [switch]$DesktopControl
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -Path (Join-Path $PSScriptRoot 'ReleaseFiles.cs')

function Assert-PublisherPins([string]$Publisher, [string]$NodePublisher) {
  if ($Publisher -cnotmatch '\A[a-f0-9]{64}\z' -or $NodePublisher -cnotmatch '\A[a-f0-9]{64}\z') {
    throw 'RELEASE_SIGNING_POLICY_INVALID'
  }
}

function Assert-ReleaseSignatures([string]$Directory, [string]$Publisher, [string]$NodePublisher) {
  Assert-PublisherPins $Publisher $NodePublisher
  foreach ($binary in @('runtime/node.exe', 'echa-desktop.exe', 'native/windows-uia/target/release/echa-windows-uia.exe',
      'native/workspace-fs/target/release/echa_workspace_fs.node', 'native/terminal-pty/bin/echa-terminal-pty.exe')) {
    $path = Join-Path $Directory $binary
    $item = Get-Item -LiteralPath $path -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'RELEASE_SIGNATURE_FILE_INVALID' }
    $signature = Get-AuthenticodeSignature -LiteralPath $path
    if ($signature.Status -ne [System.Management.Automation.SignatureStatus]::Valid -or $null -eq $signature.SignerCertificate) {
      throw 'RELEASE_SIGNATURE_INVALID'
    }
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $actual = [BitConverter]::ToString($sha.ComputeHash($signature.SignerCertificate.RawData)).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
    $expected = if ($binary -ceq 'runtime/node.exe') { $NodePublisher } else { $Publisher }
    if ($actual -cne $expected) { throw 'RELEASE_PUBLISHER_MISMATCH' }
  }
}

function Get-ReleaseHash([string]$Path) {
  return [EchaReleaseFiles]::Hash($Path)
}

function Assert-PlainPath([string]$Path) {
  $current = [IO.Path]::GetFullPath($Path)
  while ($current) {
    if (Test-Path -LiteralPath $current) {
      $item = Get-Item -LiteralPath $current -Force
      if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'RELEASE_REPARSE_POINT_REJECTED' }
    }
    $parent = [IO.Directory]::GetParent($current)
    if ($null -eq $parent) { break }
    $current = $parent.FullName
  }
}

function Assert-ManifestPin([string]$Pin) {
  if ($Pin -cnotmatch '\A[a-f0-9]{64}\z') { throw 'RELEASE_MANIFEST_PIN_INVALID' }
}

function Read-ReleaseManifest([string]$Directory, [string]$ExpectedPin = '') {
  Assert-PlainPath $Directory
  $manifestPath = Join-Path $Directory 'release-manifest.json'
  Assert-PlainPath $manifestPath
  $bytes = [EchaReleaseFiles]::ReadManifest($manifestPath)
  if ($ExpectedPin) {
    Assert-ManifestPin $ExpectedPin
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $actualPin = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
    if ($actualPin -cne $ExpectedPin) { throw 'RELEASE_MANIFEST_PIN_MISMATCH' }
  }
  $manifest = [Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
  if ($manifest.format -notin @(1, 2, 3, 4, 5) -or $manifest.product -ne 'ECHA' -or $manifest.platform -ne 'win32-x64' -or
      $manifest.version -notmatch '^\d+\.\d+\.\d+$' -or $manifest.databaseSchema -lt 1 -or
      $manifest.files.Count -lt 1 -or $manifest.files.Count -gt 100000) {
    throw 'RELEASE_MANIFEST_INVALID'
  }
  if ($manifest.format -ge 5) {
    if (-not $manifest.PSObject.Properties['nodeVersion'] -or $manifest.nodeVersion -isnot [string] -or
        $manifest.nodeVersion.Length -gt 40 -or
        $manifest.nodeVersion -cnotmatch '\Av(0|[1-9][0-9]{0,15})\.(0|[1-9][0-9]{0,15})\.(0|[1-9][0-9]{0,15})\z') {
      throw 'RELEASE_RUNTIME_VERSION_INVALID'
    }
    $nodeMajor = [decimal]$Matches[1]; $nodeMinor = [decimal]$Matches[2]; $nodePatch = [decimal]$Matches[3]
    if ($nodeMajor -lt 24 -or $nodeMajor -gt 9007199254740991 -or $nodeMinor -gt 9007199254740991 -or
        $nodePatch -gt 9007199254740991) { throw 'RELEASE_RUNTIME_VERSION_INVALID' }
    if (-not $manifest.PSObject.Properties['source'] -or -not $manifest.source -or
        $manifest.source.state -cnotin @('clean', 'dirty', 'unavailable')) { throw 'RELEASE_SOURCE_INVALID' }
    $sourceKeys = @($manifest.source.PSObject.Properties.Name | Sort-Object) -join ','
    if ($manifest.source.state -eq 'unavailable') {
      if ($sourceKeys -cne 'state') { throw 'RELEASE_SOURCE_INVALID' }
    } elseif ($sourceKeys -cne 'commit,state,tree' -or $manifest.source.commit -cnotmatch '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' -or
        $manifest.source.tree -cnotmatch '^(?:[a-f0-9]{40}|[a-f0-9]{64})$' -or
        $manifest.source.commit.Length -ne $manifest.source.tree.Length) { throw 'RELEASE_SOURCE_INVALID' }
  }
  $paths = [string[]]::new($manifest.files.Count)
  $hashes = [string[]]::new($manifest.files.Count)
  $sizes = [long[]]::new($manifest.files.Count)
  for ($i = 0; $i -lt $manifest.files.Count; $i++) {
    $paths[$i] = $manifest.files[$i].path
    $hashes[$i] = $manifest.files[$i].sha256
    $sizes[$i] = $manifest.files[$i].size
    if ($paths[$i] -imatch '^sbom/[^/]+\.cdx\.json$') {
      $limit = if ($paths[$i] -ieq 'sbom/node.cdx.json') { 65536 } else { 33554432 }
      if ($sizes[$i] -lt 0 -or $sizes[$i] -gt $limit) { throw 'RELEASE_SBOM_SIZE_INVALID' }
    }
  }
  [EchaReleaseFiles]::Verify($Directory, $paths, $hashes, $sizes, [int]$manifest.format)
  if ($script:SigningRequired) {
    if ($manifest.format -lt 5 -or $paths -inotcontains 'ReleaseAuthenticode.ps1') { throw 'RELEASE_SIGNING_POLICY_UNSUPPORTED' }
    Assert-ReleaseSignatures $Directory $script:PublisherPin $script:NodePublisherPin
  }
  if ($manifest.format -ge 5) {
    foreach ($binary in @('runtime/node.exe', 'echa-desktop.exe', 'native/windows-uia/target/release/echa-windows-uia.exe',
        'native/workspace-fs/target/release/echa_workspace_fs.node', 'native/terminal-pty/bin/echa-terminal-pty.exe')) {
      [EchaReleaseFiles]::VerifyWindowsX64Pe((Join-Path $Directory $binary), $binary.EndsWith('.node', [StringComparison]::OrdinalIgnoreCase))
    }
    $schemaPath = Join-Path $Directory 'dist/schema-version.js'
    if (-not (Test-Path -LiteralPath $schemaPath -PathType Leaf) -or (Get-Item -LiteralPath $schemaPath).Length -gt 4096) {
      throw 'RELEASE_DATABASE_SCHEMA_MISMATCH'
    }
    $schemaText = [IO.File]::ReadAllText($schemaPath)
    if ($schemaText -cnotmatch '^export const DATABASE_SCHEMA_VERSION = ([1-9]\d*);\s*$' -or
        [long]$Matches[1] -ne [long]$manifest.databaseSchema) { throw 'RELEASE_DATABASE_SCHEMA_MISMATCH' }
    $bom = [IO.File]::ReadAllText((Join-Path $Directory 'sbom/node.cdx.json')) | ConvertFrom-Json
    $runtime = @($manifest.files | Where-Object { $_.path -ieq 'runtime/node.exe' })
    $component = $bom.metadata.component
    $version = $manifest.nodeVersion.Substring(1)
    if ($bom.bomFormat -cne 'CycloneDX' -or $component.type -cne 'application' -or
        $component.name -cne 'node' -or $component.version -cne $version -or
        $component.'bom-ref' -cne ('pkg:generic/node@' + $version) -or $runtime.Count -ne 1 -or
        @($component.hashes | Where-Object { $_.alg -ceq 'SHA-256' -and $_.content -ceq $runtime[0].sha256 }).Count -ne 1) {
      throw 'RELEASE_RUNTIME_SBOM_MISMATCH'
    }
  }
  return $manifest
}

function Write-InstallState($State) {
  $path = Join-Path $InstallRoot 'current.json'
  $temp = Join-Path $InstallRoot ([Guid]::NewGuid().ToString('N') + '.tmp')
  [IO.File]::WriteAllText($temp, ($State | ConvertTo-Json -Compress))
  if (Test-Path -LiteralPath $path) { [IO.File]::Replace($temp, $path, [NullString]::Value) }
  else { [IO.File]::Move($temp, $path) }
}

function Read-InstallState {
  $path = Join-Path $InstallRoot 'current.json'
  Assert-PlainPath $path
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'ECHA_NOT_INSTALLED' }
  $state = [IO.File]::ReadAllText($path) | ConvertFrom-Json
  foreach ($id in @($state.current, $state.previous)) {
    if ($id -and $id -notmatch '^\d+\.\d+\.\d+-[a-f0-9]{16}$') { throw 'INSTALL_STATE_INVALID' }
  }
  if (-not $state.current) { throw 'INSTALL_STATE_INVALID' }
  return $state
}

function Read-InstalledManifest([string]$Id) {
  if ($Id -notmatch '^\d+\.\d+\.\d+-[a-f0-9]{16}$') { throw 'INSTALL_STATE_INVALID' }
  $directory = Join-Path (Join-Path $InstallRoot 'versions') $Id
  $pin = Get-InstalledManifestPin $Id
  $manifest = Read-ReleaseManifest $directory $pin
  $hash = Get-ReleaseHash (Join-Path $directory 'release-manifest.json')
  if ($Id -cne ($manifest.version + '-' + $hash.Substring(0, 16))) { throw 'INSTALL_RELEASE_ID_MISMATCH' }
  return $manifest
}

function Get-InstalledManifestPin([string]$Id) {
  if (-not $script:ManifestRequired) { return '' }
  if (-not $script:ManifestPins.ContainsKey($Id)) { throw 'RELEASE_MANIFEST_PIN_MISSING' }
  $pin = $script:ManifestPins[$Id]
  Assert-ManifestPin $pin
  return $pin
}

function Invoke-ManagedNode([string]$Executable, [string[]]$NodeArguments, [string]$WorkingDirectory, [switch]$Capture, [switch]$DesktopControl) {
  # Windows PowerShell can skip native execution when the desktop launcher has
  # redirected handles and no console. Own the process and its streams explicitly.
  $start = [Diagnostics.ProcessStartInfo]::new()
  $start.FileName = $Executable
  $start.WorkingDirectory = $WorkingDirectory
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $start.RedirectStandardInput = $DesktopControl.IsPresent
  # These arguments are file paths. Windows paths cannot contain a double quote.
  foreach ($argument in $NodeArguments) {
    if ($argument.Contains('"') -or $argument.EndsWith('\')) { throw 'INVALID_NODE_ARGUMENT' }
  }
  $start.Arguments = (@($NodeArguments | ForEach-Object { '"' + $_ + '"' }) -join ' ')
  $process = [Diagnostics.Process]::Start($start)
  try {
    if ($Capture) {
      $stdout = $process.StandardOutput.ReadToEndAsync()
      $stderr = $process.StandardError.ReadToEndAsync()
      $process.WaitForExit()
      $output = $stdout.GetAwaiter().GetResult()
      $null = $stderr.GetAwaiter().GetResult()
      if ($process.ExitCode -ne 0) { throw 'ECHA_NODE_FAILED' }
      return $output.Trim()
    }
    $stdout = $process.StandardOutput.BaseStream.CopyToAsync([Console]::OpenStandardOutput())
    $stderr = $process.StandardError.BaseStream.CopyToAsync([Console]::OpenStandardError())
    if ($DesktopControl) {
      # The desktop owns this private inherited pipe. A Q byte or EOF asks
      # only this launcher's Node process to shut down gracefully.
      if (-not ('EchaDesktopControlRelay' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Threading;
public static class EchaDesktopControlRelay {
  public static void Start(Stream destination) {
    var thread = new Thread(() => {
      try {
        var input = Console.OpenStandardInput();
        int value;
        while ((value = input.ReadByte()) != -1 && value != 81) {}
        destination.WriteByte(81);
        destination.Flush();
      } catch (IOException) {} catch (ObjectDisposedException) {}
      finally { try { destination.Close(); } catch (IOException) {} }
    });
    thread.IsBackground = true;
    thread.Start();
  }
}
'@
      }
      [EchaDesktopControlRelay]::Start($process.StandardInput.BaseStream)
    }
    $process.WaitForExit()
    $stdout.GetAwaiter().GetResult()
    $stderr.GetAwaiter().GetResult()
    if ($process.ExitCode -ne 0) { throw 'ECHA_SERVER_FAILED' }
    } finally {
      # A supervisor failure must not leave its owned Node process running.
      try { if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() } }
      finally { $process.Dispose() }
    }
}

function Assert-DatabaseCompatible([string]$App, $Manifest) {
  $database = Join-Path $DataRoot 'echa.db'
  Assert-PlainPath $database
  if (-not (Test-Path -LiteralPath $database -PathType Leaf)) { return }
  $node = Join-Path $App 'runtime/node.exe'
  $version = Invoke-ManagedNode $node @((Join-Path $App 'check-database.cjs'), $database) $App -Capture
  if ("$version" -notmatch '^\d+$' -or [long]$version -gt [long]$Manifest.databaseSchema) {
    throw 'DATABASE_SCHEMA_INCOMPATIBLE'
  }
}

function Get-LocalToken {
  Assert-PlainPath $DataRoot
  [IO.Directory]::CreateDirectory($DataRoot) | Out-Null
  $path = Join-Path $DataRoot 'api-token.dpapi'
  Assert-PlainPath $path
  if (-not (Test-Path -LiteralPath $path)) {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $plain = [BitConverter]::ToString($bytes).Replace('-', '')
    $secure = ConvertTo-SecureString $plain -AsPlainText -Force
    [IO.File]::WriteAllText($path, (ConvertFrom-SecureString $secure))
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $acl = [Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($sid in @($identity.User, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))
    }
    Set-Acl -LiteralPath $path -AclObject $acl
  }
  $secure = ConvertTo-SecureString ([IO.File]::ReadAllText($path).Trim())
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Enter-DataLock {
  $algorithm = [Security.Cryptography.SHA256]::Create()
  try { $hash = [BitConverter]::ToString($algorithm.ComputeHash([Text.Encoding]::UTF8.GetBytes($DataRoot.ToUpperInvariant()))).Replace('-', '') }
  finally { $algorithm.Dispose() }
  $mutex = [Threading.Mutex]::new($false, ('Local\ECHA-' + $hash))
  try {
    try { $acquired = $mutex.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { throw 'ECHA_DATA_IN_USE' }
    return $mutex
  } catch { $mutex.Dispose(); throw }
}

function Rotate-LocalToken {
  $lock = Enter-DataLock
  try {
    $null = Get-LocalToken
    $path = Join-Path $DataRoot 'api-token.dpapi'
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $plain = [BitConverter]::ToString($bytes).Replace('-', '')
    $secure = ConvertTo-SecureString $plain -AsPlainText -Force
    $temp = Join-Path $DataRoot ([Guid]::NewGuid().ToString('N') + '.tmp')
    try {
      [IO.File]::WriteAllText($temp, (ConvertFrom-SecureString $secure))
      Set-Acl -LiteralPath $temp -AclObject (Get-Acl -LiteralPath $path)
      $check = ConvertTo-SecureString ([IO.File]::ReadAllText($temp))
      $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($check)
      try {
        if ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) -cne $plain) { throw 'TOKEN_ROTATION_FAILED' }
      } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
      [IO.File]::Replace($temp, $path, [NullString]::Value)
    } finally {
      if (Test-Path -LiteralPath $temp) { [IO.File]::Delete($temp) }
      [Array]::Clear($bytes, 0, $bytes.Length)
    }
  } finally { $lock.ReleaseMutex(); $lock.Dispose() }
}

function Get-CanonicalRoot([string]$Path) {
  $full = [IO.Path]::GetFullPath($Path)
  $root = [IO.Path]::GetPathRoot($full)
  if ($full.Length -gt $root.Length) { return $full.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) }
  return $full
}

$InstallRoot = Get-CanonicalRoot $InstallRoot
$DataRoot = Get-CanonicalRoot $DataRoot
if ($Port -lt 1 -or $Port -gt 65535) { throw 'INVALID_PORT' }
if ($InstallRoot.Equals($DataRoot, [StringComparison]::OrdinalIgnoreCase) -or
    $DataRoot.StartsWith($InstallRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) -or
    $InstallRoot.StartsWith($DataRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'DATA_AND_INSTALL_MUST_BE_SEPARATE' }
Assert-PlainPath $InstallRoot
Assert-PlainPath $DataRoot

# Pins originate from the operator or the existing installation state. A package
# cannot downgrade the policy by omitting a manifest field or command argument.
$script:SigningRequired = $false
$script:ManifestRequired = $false
$script:ManifestPins = @{}
$script:IncomingManifestPin = $null
if ($PSBoundParameters.ContainsKey('ManifestSha256')) {
  if ($Action -ne 'Install') { throw 'MANIFEST_PIN_ONLY_ON_INSTALL' }
  Assert-ManifestPin $ManifestSha256
  $script:IncomingManifestPin = $ManifestSha256
}
$script:PublisherPin = $PublisherSha256
$script:NodePublisherPin = $NodePublisherSha256
if ($PSBoundParameters.ContainsKey('PublisherSha256') -or $PSBoundParameters.ContainsKey('NodePublisherSha256')) {
  if ($Action -ne 'Install') { throw 'SIGNING_PINS_ONLY_ON_INSTALL' }
  Assert-PublisherPins $PublisherSha256 $NodePublisherSha256
  $script:SigningRequired = $true
}
function Restore-SigningPolicy {
  $existingStatePath = Join-Path $InstallRoot 'current.json'
  if (-not (Test-Path -LiteralPath $existingStatePath -PathType Leaf)) { return }
  $existingState = Read-InstallState
  if ($existingState.PSObject.Properties['manifestPolicy'] -and $null -ne $existingState.manifestPolicy) {
    $policy = $existingState.manifestPolicy
    if ($policy.state -cne 'required' -and $policy.state -cne 'unsigned-development-unverified') {
      throw 'RELEASE_MANIFEST_POLICY_INVALID'
    }
    if ($policy.state -ceq 'required') {
    if (-not $policy.PSObject.Properties['pins'] -or $null -eq $policy.pins) { throw 'RELEASE_MANIFEST_POLICY_INVALID' }
    $pins = @{}
    foreach ($entry in $policy.pins.PSObject.Properties) {
      if ($entry.Name -notmatch '^\d+\.\d+\.\d+-[a-f0-9]{16}$') { throw 'RELEASE_MANIFEST_POLICY_INVALID' }
      Assert-ManifestPin $entry.Value
      if (-not $entry.Value.StartsWith($entry.Name.Substring($entry.Name.Length - 16), [StringComparison]::Ordinal)) {
        throw 'RELEASE_MANIFEST_POLICY_INVALID'
      }
      $pins[$entry.Name] = $entry.Value
    }
    if (-not $pins.ContainsKey($existingState.current) -or ($existingState.previous -and -not $pins.ContainsKey($existingState.previous))) {
      throw 'RELEASE_MANIFEST_PIN_MISSING'
    }
    $script:ManifestRequired = $true
    $script:ManifestPins = $pins
    }
  }
  if ($existingState.PSObject.Properties['signing'] -and $null -ne $existingState.signing) {
    $saved = $existingState.signing
    if ($saved.state -ceq 'required') {
      Assert-PublisherPins $saved.publisherSha256 $saved.nodePublisherSha256
      if ($script:SigningRequired -and ($script:PublisherPin -cne $saved.publisherSha256 -or
          $script:NodePublisherPin -cne $saved.nodePublisherSha256)) { throw 'RELEASE_SIGNING_POLICY_CONFLICT' }
      $script:SigningRequired = $true
      $script:PublisherPin = $saved.publisherSha256
      $script:NodePublisherPin = $saved.nodePublisherSha256
    } elseif ($saved.state -cne 'unsigned-development-unverified') { throw 'RELEASE_SIGNING_POLICY_INVALID' }
  }
}
Restore-SigningPolicy
function Get-SigningState {
  if ($script:SigningRequired) { return [ordered]@{ state = 'required'; publisherSha256 = $script:PublisherPin; nodePublisherSha256 = $script:NodePublisherPin } }
  return [ordered]@{ state = 'unsigned-development-unverified' }
}
function Get-ManifestPolicyState {
  if ($script:ManifestRequired) {
    $pins = [ordered]@{}
    foreach ($id in ($script:ManifestPins.Keys | Sort-Object -CaseSensitive)) { $pins[$id] = $script:ManifestPins[$id] }
    return [ordered]@{ state = 'required'; pins = $pins }
  }
  return [ordered]@{ state = 'unsigned-development-unverified' }
}

function Remove-InstallerStage([string]$Stage, [string]$Versions, [string[]]$Paths) {
  # Only remove entries belonging to the manifest from the exact directory we
  # created. Unexpected entries or links are preserved for manual inspection.
  $parent = [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Stage))
  if (-not $parent.Equals([IO.Path]::GetFullPath($Versions), [StringComparison]::OrdinalIgnoreCase) -or
      [IO.Path]::GetFileName($Stage) -cnotmatch '\A[a-f0-9]{32}\.staging\z') { throw 'INSTALL_STAGE_CLEANUP_UNSAFE' }
  Assert-PlainPath $Stage
  $allowed = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $folders = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $null = $allowed.Add('release-manifest.json')
  foreach ($path in $Paths) {
    if ($path -cnotmatch '\A[A-Za-z0-9_@.() +,=/-]+\z' -or
        @($path.Split('/') | Where-Object { -not $_ -or $_ -eq '.' -or $_ -eq '..' -or $_.EndsWith('.') -or $_.EndsWith(' ') }).Count) {
      throw 'INSTALL_STAGE_CLEANUP_UNSAFE'
    }
    $null = $allowed.Add($path)
    $index = $path.LastIndexOf('/')
    while ($index -gt 0) {
      $null = $folders.Add($path.Substring(0, $index))
      $index = $path.LastIndexOf('/', $index - 1)
    }
  }
  $pending = [Collections.Generic.Stack[string]]::new(); $pending.Push($Stage)
  $directories = [Collections.Generic.List[string]]::new(); $files = [Collections.Generic.List[string]]::new()
  while ($pending.Count) {
    $directory = $pending.Pop()
    Assert-PlainPath $directory
    $directories.Add($directory)
    foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($directory)) {
      $attributes = [IO.File]::GetAttributes($entry)
      if (($attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'INSTALL_STAGE_CLEANUP_UNSAFE' }
      $relative = $entry.Substring($Stage.Length + 1).Replace('\', '/')
      if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) {
        if (-not $folders.Contains($relative)) { throw 'INSTALL_STAGE_CLEANUP_UNSAFE' }
        $pending.Push($entry)
      } else {
        if (-not $allowed.Contains($relative)) { throw 'INSTALL_STAGE_CLEANUP_UNSAFE' }
        $files.Add($entry)
      }
    }
  }
  foreach ($file in $files) { Assert-PlainPath $file; [IO.File]::Delete($file) }
  for ($i = $directories.Count - 1; $i -ge 0; $i--) {
    Assert-PlainPath $directories[$i]; [IO.Directory]::Delete($directories[$i], $false)
  }
}

function Install-ReleaseStage([string]$Source, [string]$Versions, [string]$Destination, [string[]]$Paths, [string]$Pin, $Manifest) {
  $stage = Join-Path $Versions ([Guid]::NewGuid().ToString('N') + '.staging')
  if (Test-Path -LiteralPath $stage) { throw 'INSTALL_STAGE_EXISTS' }
  [IO.Directory]::CreateDirectory($stage) | Out-Null
  try {
    [EchaReleaseFiles]::Copy($Source, $stage, $Paths)
    $null = Read-ReleaseManifest $stage $Pin
    # Check the live database against the verified staged runtime before
    # promoting it. A failed compatibility check must leave no orphan version.
    Assert-DatabaseCompatible $stage $Manifest
    [IO.Directory]::Move($stage, $Destination)
  } catch {
    $failure = $_
    try { Remove-InstallerStage $stage $Versions $Paths }
    catch { Write-Warning 'Installer staging cleanup was refused or failed. Inspect the staging directory before removing it.' }
    throw $failure
  }
}

switch ($Action) {
  'Install' {
    $lock = Enter-DataLock
    try {
    Restore-SigningPolicy
    $incomingPin = $script:IncomingManifestPin
    if ($script:ManifestRequired -and -not $incomingPin) { throw 'RELEASE_MANIFEST_PIN_REQUIRED' }
    if (Test-Path -LiteralPath (Join-Path $InstallRoot 'current.json')) {
      # Verify existing versions before staging any upgrade, including unsigned
      # development installs. Never retain a damaged version as a rollback target.
      $existing = Read-InstallState
      $null = Read-InstalledManifest $existing.current
      if ($existing.previous) { $null = Read-InstalledManifest $existing.previous }
    }
    $manifest = Read-ReleaseManifest $PSScriptRoot $incomingPin
    $hash = Get-ReleaseHash (Join-Path $PSScriptRoot 'release-manifest.json')
    if ($incomingPin -and $hash -cne $incomingPin) { throw 'RELEASE_MANIFEST_PIN_MISMATCH' }
    $id = $manifest.version + '-' + $hash.Substring(0, 16)
    $versions = Join-Path $InstallRoot 'versions'
    Assert-PlainPath $versions
    if ($incomingPin) {
      # Enabling a pin policy on an existing development install may only
      # authenticate the supplied version. Never invent pins for other versions.
      if (-not $script:ManifestRequired -and (Test-Path -LiteralPath $versions)) {
        foreach ($existing in Get-ChildItem -LiteralPath $versions -Force) {
          if (-not $existing.PSIsContainer -or $existing.Name -cne $id) { throw 'RELEASE_MANIFEST_LEGACY_VERSIONS_UNPINNED' }
        }
      }
      $script:ManifestRequired = $true
      if ($script:ManifestPins.ContainsKey($id) -and $script:ManifestPins[$id] -cne $incomingPin) { throw 'RELEASE_MANIFEST_PIN_CONFLICT' }
      $script:ManifestPins[$id] = $incomingPin
    }
    [IO.Directory]::CreateDirectory($versions) | Out-Null
    $destination = Join-Path $versions $id
    Assert-PlainPath $destination
    if (-not (Test-Path -LiteralPath $destination)) {
      $paths = [string[]]@($manifest.files | ForEach-Object { $_.path })
      Install-ReleaseStage $PSScriptRoot $versions $destination $paths (Get-InstalledManifestPin $id) $manifest
    } else {
      $null = Read-InstalledManifest $id
      Assert-DatabaseCompatible $destination $manifest
    }
    $statePath = Join-Path $InstallRoot 'current.json'
    $previous = $null
    if (Test-Path -LiteralPath $statePath) {
      $state = Read-InstallState
      if ($state.current -eq $id) {
        # Preserve the exact existing bytes on a no-op install, including states
        # written by older launchers. An explicit policy upgrade still persists.
        $signingChanged = $script:SigningRequired -and ($null -eq $state.signing -or $state.signing.state -cne 'required')
        $manifestChanged = $script:ManifestRequired -and ($null -eq $state.manifestPolicy -or $state.manifestPolicy.state -cne 'required')
        if ($signingChanged -or $manifestChanged) {
          Write-InstallState ([ordered]@{ current = $id; previous = $state.previous; signing = (Get-SigningState); manifestPolicy = (Get-ManifestPolicyState) })
        }
        Write-Output 'ECHA is already installed.'; break
      }
      $previous = $state.current
    }
    Write-InstallState ([ordered]@{ current = $id; previous = $previous; signing = (Get-SigningState); manifestPolicy = (Get-ManifestPolicyState) })
    Write-Output 'ECHA installed. Start it with manage.ps1 -Action Start.'
    } finally { $lock.ReleaseMutex(); $lock.Dispose() }
  }
  'Rollback' {
    $lock = Enter-DataLock
    try {
    Restore-SigningPolicy
    $state = Read-InstallState
    if (-not $state.previous) { throw 'NO_PREVIOUS_RELEASE' }
    # Both IDs will be persisted after the swap. Refuse to retain an invalid
    # current release as the next rollback target.
    $null = Read-InstalledManifest $state.current
    $previousApp = Join-Path (Join-Path $InstallRoot 'versions') $state.previous
    $previousManifest = Read-InstalledManifest $state.previous
    Assert-DatabaseCompatible $previousApp $previousManifest
    Write-InstallState ([ordered]@{ current = $state.previous; previous = $state.current; signing = (Get-SigningState); manifestPolicy = (Get-ManifestPolicyState) })
    Write-Output 'Previous ECHA release selected. User data was preserved.'
    } finally { $lock.ReleaseMutex(); $lock.Dispose() }
  }
  'Status' {
    $state = Read-InstallState
    $null = Read-InstalledManifest $state.current
    # Status must also verify the rollback target. A healthy current version
    # alone does not establish that recovery is available.
    $rollback = 'No previous release'
    if ($state.previous) {
      $previousManifest = Read-InstalledManifest $state.previous
      $previousApp = Join-Path (Join-Path $InstallRoot 'versions') $state.previous
      try {
        Assert-DatabaseCompatible $previousApp $previousManifest
        $rollback = 'Verified: ' + $state.previous
      } catch {
        if ($_.Exception.Message -cne 'DATABASE_SCHEMA_INCOMPATIBLE') { throw }
        $rollback = 'Verified inventory, database schema incompatible: ' + $state.previous
      }
    }
    Write-Output ('ECHA installed: ' + $state.current)
    Write-Output ('Rollback target: ' + $rollback)
  }
  'Uninstall' {
    if (-not $ConfirmUninstall) { throw 'UNINSTALL_CONFIRMATION_REQUIRED' }
    $lock = Enter-DataLock
    try {
      $state = Read-InstallState
      $rootEntries = @(Get-ChildItem -LiteralPath $InstallRoot -Force)
      foreach ($entry in $rootEntries) {
        Assert-PlainPath $entry.FullName
        if (($entry.Name -ne 'current.json' -or $entry.PSIsContainer) -and
            ($entry.Name -ne 'versions' -or -not $entry.PSIsContainer)) { throw 'UNINSTALL_UNEXPECTED_ENTRY' }
      }
      $versions = Join-Path $InstallRoot 'versions'
      $releases = @(Get-ChildItem -LiteralPath $versions -Force)
      foreach ($release in $releases) {
        if (-not $release.PSIsContainer -or $release.Name -notmatch '^\d+\.\d+\.\d+-[a-f0-9]{16}$') { throw 'UNINSTALL_UNEXPECTED_ENTRY' }
        Assert-PlainPath $release.FullName
        $manifest = Read-ReleaseManifest $release.FullName (Get-InstalledManifestPin $release.Name)
        $hash = Get-ReleaseHash (Join-Path $release.FullName 'release-manifest.json')
        if ($release.Name -ne ($manifest.version + '-' + $hash.Substring(0, 16))) { throw 'UNINSTALL_RELEASE_ID_MISMATCH' }
      }
      if (-not ($releases.Name -contains $state.current) -or
          ($state.previous -and -not ($releases.Name -contains $state.previous))) { throw 'INSTALL_STATE_INVALID' }
      foreach ($release in $releases) {
        $manifest = Read-ReleaseManifest $release.FullName (Get-InstalledManifestPin $release.Name)
        $paths = [string[]]@($manifest.files | ForEach-Object { $_.path })
        [EchaReleaseFiles]::RemoveVerified($release.FullName, $paths)
      }
      [IO.File]::Delete((Join-Path $InstallRoot 'current.json'))
      [IO.Directory]::Delete($versions, $false)
      [IO.Directory]::Delete($InstallRoot, $false)
      Write-Output 'ECHA installation removed. User data and credentials were preserved.'
    } finally { $lock.ReleaseMutex(); $lock.Dispose() }
  }
  'ShowToken' { [Console]::Out.WriteLine((Get-LocalToken)) }
  'RotateToken' {
    Rotate-LocalToken
    Write-Output 'Local API token rotated. Reconnect clients after starting ECHA.'
  }
  { $_ -in @('Backup', 'Restore') } {
    if (-not $DestinationDirectory -or -not [IO.Path]::IsPathRooted($DestinationDirectory)) { throw 'ABSOLUTE_NEW_DESTINATION_REQUIRED' }
    $source = if ($Action -eq 'Backup') { Join-Path $DataRoot 'echa.db' } else { $SourceDatabase }
    if (-not $source -or -not [IO.Path]::IsPathRooted($source)) { throw 'ABSOLUTE_SOURCE_REQUIRED' }
    Assert-PlainPath $source
    Assert-PlainPath $DestinationDirectory
    $state = Read-InstallState
    $app = Join-Path (Join-Path $InstallRoot 'versions') $state.current
    $null = Read-InstalledManifest $state.current
    $operation = $Action.ToLowerInvariant()
    & (Join-Path $app 'runtime/node.exe') (Join-Path $app 'scripts/database-recovery.mjs') $operation $source $DestinationDirectory
    if ($LASTEXITCODE -ne 0) { throw 'DATABASE_RECOVERY_FAILED' }
    if ($Action -eq 'Restore') { Write-Output 'Validated copy created. Stop ECHA before switching to the recovered data directory.' }
  }
  'Start' {
    $lock = Enter-DataLock
    try {
    $state = Read-InstallState
    $app = Join-Path (Join-Path $InstallRoot 'versions') $state.current
    $manifest = Read-InstalledManifest $state.current
    Assert-DatabaseCompatible $app $manifest
    $priorToken = $env:ECHA_API_TOKEN
    $priorDb = $env:ECHA_DB_PATH
    $priorPort = $env:ECHA_PORT
    $priorWorkspace = $env:ECHA_WORKSPACE_ROOT
    $priorDesktopControl = $env:ECHA_DESKTOP_CONTROL
    try {
      $env:ECHA_API_TOKEN = Get-LocalToken
      $env:ECHA_DB_PATH = Join-Path $DataRoot 'echa.db'
      $env:ECHA_PORT = [string]$Port
      $env:ECHA_WORKSPACE_ROOT = Join-Path $DataRoot 'workspaces'
      $env:ECHA_DESKTOP_CONTROL = if ($DesktopControl) { '1' } else { $null }
      [IO.Directory]::CreateDirectory($env:ECHA_WORKSPACE_ROOT) | Out-Null
      Push-Location $app
      try {
        Write-Output ("Open http://127.0.0.1:$Port in your browser. Use ShowToken in a separate terminal to connect.")
        Invoke-ManagedNode (Join-Path $app 'runtime/node.exe') @((Join-Path $app 'dist/main.js')) $app -DesktopControl:$DesktopControl
      } finally { Pop-Location }
    } finally {
      $env:ECHA_API_TOKEN = $priorToken
      $env:ECHA_DB_PATH = $priorDb
      $env:ECHA_PORT = $priorPort
      $env:ECHA_WORKSPACE_ROOT = $priorWorkspace
        $env:ECHA_DESKTOP_CONTROL = $priorDesktopControl
    }
    } finally { $lock.ReleaseMutex(); $lock.Dispose() }
  }
}
