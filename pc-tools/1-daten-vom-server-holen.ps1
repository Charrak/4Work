<#
  Holt ALLE Daten des Dienstplan-Servers auf diesen PC:
    - frisches Datenbank-Backup (verschlüsselt)  -> data\backups\
    - hochgeladene Dokumente (verschlüsselt)    -> data\documents\
    - Einstellungen und Schlüssel (.env)        -> .env
  Aufruf (PowerShell im Ordner C:\Projekte\4Workers):
    powershell -ExecutionPolicy Bypass -File .\pc-tools\1-daten-vom-server-holen.ps1
  Mit SSH-Schlüssel:
    powershell -ExecutionPolicy Bypass -File .\pc-tools\1-daten-vom-server-holen.ps1 -Key C:\Pfad\schluessel.key
#>
param(
  [string]$Server = "ubuntu@dienstplan.vitalzentrum-eschweiler.de",
  [string]$Key = $(if ($env:DIENSTPLAN_SSH_KEY) { $env:DIENSTPLAN_SSH_KEY } else { Join-Path $env:USERPROFILE ".ssh\dienstplan.key" }),
  [string]$RemoteDir = "dienstplan"
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$sshArgs = @(); if ($Key) { $sshArgs += @("-i", $Key) }
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$remoteTar = "dienstplan-export-$stamp.tar.gz"

Write-Host "1/4 Backup auf dem Server erstellen und Paket packen ..." -ForegroundColor Cyan
$cmd = "cd ~/$RemoteDir; sudo ./scripts/backup.sh; sudo tar czf ~/$remoteTar --ignore-failed-read .env data/backups data/documents; sudo chown `$(id -u):`$(id -g) ~/$remoteTar; chmod 600 ~/$remoteTar"
& ssh @sshArgs $Server $cmd
if ($LASTEXITCODE -ne 0) { throw "Auf dem Server ist etwas schiefgegangen (siehe oben)." }

Write-Host "2/4 Paket auf den PC kopieren ..." -ForegroundColor Cyan
$export = Join-Path $Root "server-export"
New-Item -ItemType Directory -Force -Path $export | Out-Null
& scp @sshArgs "${Server}:~/$remoteTar" "$export\"
if ($LASTEXITCODE -ne 0) { throw "Kopieren fehlgeschlagen." }

Write-Host "3/4 Kopie auf dem Server wieder löschen ..." -ForegroundColor Cyan
& ssh @sshArgs $Server "rm -f ~/$remoteTar"

Write-Host "4/4 Auspacken nach $Root ..." -ForegroundColor Cyan
if (Test-Path (Join-Path $Root ".env")) { Copy-Item (Join-Path $Root ".env") (Join-Path $Root ".env.vorher-$stamp") }
& tar -xzf (Join-Path $export $remoteTar) -C $Root
if ($LASTEXITCODE -ne 0) { throw "Auspacken fehlgeschlagen." }

Write-Host ""
Write-Host "Fertig. Alle Daten liegen jetzt in $Root" -ForegroundColor Green
Write-Host "  Paket:     $export\$remoteTar"
Write-Host "  Backups:   $Root\data\backups"
Write-Host "  Dokumente: $Root\data\documents"
Write-Host "  Schlüssel: $Root\.env   <- GEHEIM! Nie weitergeben, nicht in Git."
