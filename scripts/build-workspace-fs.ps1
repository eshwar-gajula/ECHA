$ErrorActionPreference = 'Stop'

if ($env:OS -ne 'Windows_NT') {
  throw 'NATIVE_WORKSPACE_FS_WINDOWS_ONLY'
}

$projectRoot = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $projectRoot 'native/workspace-fs/Cargo.toml'
$releaseDirectory = Join-Path $projectRoot 'native/workspace-fs/target/release'
$dllPath = Join-Path $releaseDirectory 'echa_workspace_fs.dll'
$addonPath = Join-Path $releaseDirectory 'echa_workspace_fs.node'

& cargo build --locked --release --manifest-path $manifestPath
if ($LASTEXITCODE -ne 0) {
  throw 'NATIVE_WORKSPACE_FS_BUILD_FAILED'
}
if (-not (Test-Path -LiteralPath $dllPath -PathType Leaf)) {
  throw 'NATIVE_WORKSPACE_FS_BUILD_OUTPUT_MISSING'
}

# A running API may hold the native addon open on Windows. Avoid rewriting an identical binary.
$copyRequired = -not (Test-Path -LiteralPath $addonPath -PathType Leaf)
if (-not $copyRequired) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $dllStream = [System.IO.File]::OpenRead($dllPath)
    try { $dllHash = [System.BitConverter]::ToString($sha.ComputeHash($dllStream)) } finally { $dllStream.Dispose() }
    $addonStream = [System.IO.File]::OpenRead($addonPath)
    try { $addonHash = [System.BitConverter]::ToString($sha.ComputeHash($addonStream)) } finally { $addonStream.Dispose() }
    $copyRequired = $dllHash -ne $addonHash
  } finally { $sha.Dispose() }
}
if ($copyRequired) {
  Copy-Item -LiteralPath $dllPath -Destination $addonPath -Force
}
Write-Output 'Native workspace filesystem addon built.'

$uiaManifestPath = Join-Path $projectRoot 'native/windows-uia/Cargo.toml'
$uiaExecutablePath = Join-Path $projectRoot 'native/windows-uia/target/release/echa-windows-uia.exe'
& cargo build --locked --release --manifest-path $uiaManifestPath
if ($LASTEXITCODE -ne 0) {
  throw 'NATIVE_WINDOWS_UIA_BUILD_FAILED'
}
if (-not (Test-Path -LiteralPath $uiaExecutablePath -PathType Leaf)) {
  throw 'NATIVE_WINDOWS_UIA_BUILD_OUTPUT_MISSING'
}
Write-Output 'Native Windows UI Automation worker built.'
