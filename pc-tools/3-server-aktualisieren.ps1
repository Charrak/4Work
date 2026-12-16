<#
  Spielt die neueste Version (GitHub main) auf den Server ein.
  Aufruf:  powershell -ExecutionPolicy Bypass -File .\pc-tools\3-server-aktualisieren.ps1   (optional -Key ...)
#>
param(
  [string]$Server = "ubuntu@dienstplan.vitalzentrum-eschweiler.de",
  [string]$Key = $(if ($env:DIENSTPLAN_SSH_KEY) { $env:DIENSTPLAN_SSH_KEY } else { Join-Path $env:USERPROFILE ".ssh\dienstplan.key" }),
  [string]$RemoteDir = "dienstplan"
)
$sshArgs = @(); if ($Key) { $sshArgs += @("-i", $Key) }
& ssh @sshArgs $Server "cd ~/$RemoteDir && git checkout main && git pull && sudo docker compose up -d --build && sudo docker compose ps"
if ($LASTEXITCODE -eq 0) { Write-Host "Server aktualisiert. Im Browser mit Strg+F5 neu laden." -ForegroundColor Green }
else { Write-Host "Aktualisierung fehlgeschlagen (siehe oben)." -ForegroundColor Red }
