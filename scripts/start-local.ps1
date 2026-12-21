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

$environmentNames = @('ECHA_OMNIROUTE_KEY','ECHA_FREELLMAPI_KEY','ECHA_MCP_BEARER_TOKEN','ECHA_GITHUB_TOKEN',
  'ECHA_GOOGLE_OAUTH_REFRESH_TOKEN','ECHA_API_TOKEN','ECHA_OLLAMA_URL','ECHA_OMNIROUTE_URL','ECHA_FREELLMAPI_URL')
$previousEnvironment = @{}
foreach ($name in $environmentNames) { $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
try {
  # Explicit process configuration takes precedence over the saved DPAPI value.
  $secretMappings = @{
    ECHA_OMNIROUTE_KEY = 'omniroute.key'
    ECHA_FREELLMAPI_KEY = 'freellmapi.key'
    ECHA_MCP_BEARER_TOKEN = 'mcp-bearer.key'
    ECHA_GITHUB_TOKEN = 'github.key'
    ECHA_GOOGLE_OAUTH_REFRESH_TOKEN = 'google-calendar-refresh.key'
  }
  foreach ($name in $secretMappings.Keys) {
    if (-not [Environment]::GetEnvironmentVariable($name, 'Process')) {
      $value = Read-LocalSecret $secretMappings[$name]
      if ($value) { [Environment]::SetEnvironmentVariable($name, $value, 'Process') }
    }
  }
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
  try { & pnpm run $Mode; $launchExitCode = $LASTEXITCODE }
  finally { Pop-Location }
}
finally {
  foreach ($name in $environmentNames) {
    [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
  }
  $value = $null
  $savedToken = $null
}
exit $launchExitCode
