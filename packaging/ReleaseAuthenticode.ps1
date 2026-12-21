param([string]$Directory, [string]$PublisherSha256, [string]$NodePublisherSha256)

<# Windows trust validation for the five first-party/runtime PE files in a release.
   Pins are SHA-256 of the DER signing certificate, supplied by a trusted operator. #>
function Test-EchaPublisherPin([string]$Pin) {
  return $Pin -cmatch '\A[a-f0-9]{64}\z'
}

function Assert-EchaAuthenticode([string]$Directory, [string]$PublisherSha256, [string]$NodePublisherSha256) {
  if (-not (Test-EchaPublisherPin $PublisherSha256) -or -not (Test-EchaPublisherPin $NodePublisherSha256)) {
    throw 'RELEASE_SIGNING_POLICY_INVALID'
  }
  $binaries = @('runtime/node.exe', 'echa-desktop.exe', 'native/windows-uia/target/release/echa-windows-uia.exe',
    'native/workspace-fs/target/release/echa_workspace_fs.node', 'native/terminal-pty/bin/echa-terminal-pty.exe')
  foreach ($binary in $binaries) {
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
    $expected = if ($binary -ceq 'runtime/node.exe') { $NodePublisherSha256 } else { $PublisherSha256 }
    if ($actual -cne $expected) { throw 'RELEASE_PUBLISHER_MISMATCH' }
  }
}

if ($MyInvocation.InvocationName -ne '.') {
  $ErrorActionPreference = 'Stop'
  try { Assert-EchaAuthenticode $Directory $PublisherSha256 $NodePublisherSha256 }
  catch { [Console]::Error.WriteLine('RELEASE_AUTHENTICODE_VERIFICATION_FAILED'); exit 1 }
}
