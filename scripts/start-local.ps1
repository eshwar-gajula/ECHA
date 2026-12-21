param(
  [ValidateSet('dev', 'start')]
  [string]$Mode = 'dev'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$secretDirectory = Join-Path $projectRoot '.data'

function Read-LocalSecret([string]$Name) {
  $fileName = if ($Name.EndsWith('.key')) { "$Name.dpapi" } else { "$Name.key.dpapi" }
  $path = Join-Path $secretDirectory $fileName
  if (-not (Test-Path -LiteralPath $path)) { return $null }
  $ciphertext = [IO.File]::ReadAllText($path).Trim()
  $secure = ConvertTo-SecureString -String $ciphertext
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

$omnirouteKey = Read-LocalSecret 'omniroute.key'
$freellmapiKey = Read-LocalSecret 'freellmapi.key'
$mcpBearerToken = Read-LocalSecret 'mcp-bearer.key'
$githubToken = Read-LocalSecret 'github.key'
$calendarRefresh = Read-LocalSecret 'google-calendar-refresh.key'
if ($calendarRefresh -and -not $env:ECHA_GOOGLE_OAUTH_REFRESH_TOKEN) { $env:ECHA_GOOGLE_OAUTH_REFRESH_TOKEN = $calendarRefresh }
if ($omnirouteKey) { $env:ECHA_OMNIROUTE_KEY = $omnirouteKey }
if ($freellmapiKey) { $env:ECHA_FREELLMAPI_KEY = $freellmapiKey }
if ($mcpBearerToken) { $env:ECHA_MCP_BEARER_TOKEN = $mcpBearerToken }
if ($githubToken -and -not $env:ECHA_GITHUB_TOKEN) { $env:ECHA_GITHUB_TOKEN = $githubToken }
if (-not $env:ECHA_API_TOKEN) {
  $savedToken = Read-LocalSecret 'api-token.key'
  if ($savedToken) {
    $env:ECHA_API_TOKEN = $savedToken
  } else {
    $bytes = New-Object byte[] 32
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) }
    finally { $generator.Dispose() }
    $env:ECHA_API_TOKEN = [BitConverter]::ToString($bytes).Replace('-', '')
    $path = Join-Path $secretDirectory 'api-token.key.dpapi'
    New-Item -ItemType Directory -Force -Path $secretDirectory | Out-Null
    $secure = ConvertTo-SecureString -String $env:ECHA_API_TOKEN -AsPlainText -Force
    [IO.File]::WriteAllText($path, (ConvertFrom-SecureString -SecureString $secure))
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $acl = New-Object Security.AccessControl.FileSecurity
    $acl.SetAccessRuleProtection($true, $false)
    $rights = [Security.AccessControl.FileSystemRights]::FullControl
    $allow = [Security.AccessControl.AccessControlType]::Allow
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity.User, $rights, $allow))
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-18'), $rights, $allow))
    Set-Acl -LiteralPath $path -AclObject $acl
  }
}
if (-not $env:ECHA_OLLAMA_URL) { $env:ECHA_OLLAMA_URL = 'http://127.0.0.1:11411/v1' }
if (-not $env:ECHA_OMNIROUTE_URL) { $env:ECHA_OMNIROUTE_URL = 'http://127.0.0.1:20128/v1' }
if (-not $env:ECHA_FREELLMAPI_URL) { $env:ECHA_FREELLMAPI_URL = 'http://127.0.0.1:3001/v1' }

Push-Location $projectRoot
try { & pnpm run $Mode; exit $LASTEXITCODE }
finally {
  Pop-Location
  Remove-Item Env:ECHA_OMNIROUTE_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:ECHA_FREELLMAPI_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:ECHA_MCP_BEARER_TOKEN -ErrorAction SilentlyContinue
  Remove-Item Env:ECHA_GITHUB_TOKEN -ErrorAction SilentlyContinue
  Remove-Item Env:ECHA_GOOGLE_OAUTH_REFRESH_TOKEN -ErrorAction SilentlyContinue
  Remove-Item Env:ECHA_API_TOKEN -ErrorAction SilentlyContinue
  Remove-Item Env:ECHA_OLLAMA_URL -ErrorAction SilentlyContinue
  Remove-Item Env:ECHA_OMNIROUTE_URL -ErrorAction SilentlyContinue
  Remove-Item Env:ECHA_FREELLMAPI_URL -ErrorAction SilentlyContinue
}
