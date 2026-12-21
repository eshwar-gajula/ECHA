param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('omniroute', 'freellmapi', 'api-token', 'github', 'omniroute-template-backup', 'freellmapi-template-backup')]
  [string]$Name,
  [switch]$Prompt
)

$ErrorActionPreference = 'Stop'
if ($Prompt) {
  $inputSecret = Read-Host 'Enter the local secret' -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($inputSecret)
  try { $secret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer); $inputSecret.Dispose() }
} else {
  $secret = [Console]::In.ReadToEnd().TrimEnd("`r", "`n")
}
if (-not $secret -or $secret.Length -lt 16) { throw 'Invalid secret input' }
$directory = Join-Path (Split-Path -Parent $PSScriptRoot) '.data'
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$path = Join-Path $directory "$Name.key.dpapi"
if (Test-Path -LiteralPath $path) { throw 'Secret file already exists; refusing to overwrite' }

$secure = ConvertTo-SecureString -String $secret -AsPlainText -Force
$ciphertext = ConvertFrom-SecureString -SecureString $secure
[IO.File]::WriteAllText($path, $ciphertext)

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$acl = New-Object Security.AccessControl.FileSecurity
$acl.SetAccessRuleProtection($true, $false)
$rights = [Security.AccessControl.FileSystemRights]::FullControl
$allow = [Security.AccessControl.AccessControlType]::Allow
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity.User, $rights, $allow))
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-18'), $rights, $allow))
Set-Acl -LiteralPath $path -AclObject $acl

# Read back through DPAPI before reporting success; the plaintext stays in this process.
$decoded = ConvertTo-SecureString -String ([IO.File]::ReadAllText($path))
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($decoded)
try {
  if ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) -cne $secret) {
    throw 'DPAPI round trip failed'
  }
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
}
Write-Output 'Encrypted secret saved and verified.'
