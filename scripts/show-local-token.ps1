$ErrorActionPreference = 'Stop'
$path = Join-Path (Join-Path (Split-Path -Parent $PSScriptRoot) '.data') 'api-token.key.dpapi'
if (-not (Test-Path -LiteralPath $path)) {
  throw 'No persisted local API token exists. Start ECHA once with scripts/start-local.ps1 and without ECHA_API_TOKEN set.'
}
$secure = ConvertTo-SecureString -String ([IO.File]::ReadAllText($path).Trim())
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { [Console]::Out.WriteLine([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
