# Builds "My Budget.exe" and puts shortcuts on the desktop and Start menu.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

function Invoke-Npm { & npm.cmd @args; if ($LASTEXITCODE -ne 0) { throw "npm $args failed" } }
Invoke-Npm install --no-fund --no-audit
Invoke-Npm run package

$exe = Resolve-Path 'dist\My Budget-win32-x64\My Budget.exe'
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in 'Desktop', 'Programs') {
  $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath($folder)) 'My Budget.lnk'))
  $link.TargetPath = "$exe"
  $link.WorkingDirectory = Split-Path "$exe"
  $link.Save()
}
Write-Host "Installed. Open 'My Budget' from your desktop."
