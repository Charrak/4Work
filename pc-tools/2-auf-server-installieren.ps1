<#
  Richtet den Dienstplan auf einem (neuen) Linux-Server ein und spielt die Daten von diesem PC ein.
  Voraussetzung: Ubuntu/Debian-Server, SSH-Zugang mit sudo, Domain zeigt auf den Server, Ports 80/443 offen,
  und vorher 1-daten-vom-server-holen.ps1 ausgeführt (oder: -OhneDaten für einen leeren Server).
  Aufruf:
    powershell -ExecutionPolicy Bypass -File .\pc-tools\2-auf-server-installieren.ps1 -Server ubuntu@NEUER-SERVER
    (optional -Key C:\Pfad\schluessel.key, -OhneDaten)
#>
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [string]$Key = "",
  [string]$RemoteDir = "dienstplan",
  [switch]$OhneDaten
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$sshArgs = @(); if ($Key) { $sshArgs += @("-i", $Key) }
$repo = "https://github.com/Charrak/4Work.git"

Write-Host "1/4 Programm auf den Server holen (git clone) ..." -ForegroundColor Cyan
& ssh @sshArgs $Server "sudo apt-get update -qq && sudo apt-get install -y -qq git >/dev/null; if [ -d ~/$RemoteDir/.git ]; then cd ~/$RemoteDir && git pull; else git clone $repo ~/$RemoteDir; fi"
if ($LASTEXITCODE -ne 0) { throw "git clone/pull auf dem Server fehlgeschlagen." }

if (-not $OhneDaten) {
  $pkg = Get-ChildItem (Join-Path $Root "server-export") -Filter "dienstplan-export-*.tar.gz" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
  if (-not $pkg) { throw "Kein Datenpaket in $Root\server-export gefunden. Erst 1-daten-vom-server-holen.ps1 ausführen oder -OhneDaten angeben." }
  Write-Host "2/4 Daten hochladen ($($pkg.Name)) ..." -ForegroundColor Cyan
  & scp @sshArgs $pkg.FullName "${Server}:~/"
  if ($LASTEXITCODE -ne 0) { throw "Hochladen fehlgeschlagen." }
  & ssh @sshArgs $Server "cd ~/$RemoteDir && tar xzf ~/$($pkg.Name) && rm -f ~/$($pkg.Name) && chmod 600 .env"
  if ($LASTEXITCODE -ne 0) { throw "Auspacken auf dem Server fehlgeschlagen." }
  Write-Host "   Hinweis: In .env stehen DOMAIN und APP_URL des alten Servers. Bei neuer Domain bitte anpassen:" -ForegroundColor Yellow
  Write-Host "   ssh $Server  ->  nano ~/$RemoteDir/.env" -ForegroundColor Yellow
} else { Write-Host "2/4 übersprungen (leerer Server)" -ForegroundColor Cyan }

Write-Host "3/4 Installation (Docker, HTTPS, Backups, Überwachung) ..." -ForegroundColor Cyan
Write-Host "   Fragt nach Firma und Administrator: beliebig ausfüllen – beim Einspielen der Daten wird alles ersetzt." -ForegroundColor Yellow
& ssh -t @sshArgs $Server "cd ~/$RemoteDir && sudo ./scripts/install.sh"
if ($LASTEXITCODE -ne 0) { throw "Installation fehlgeschlagen (siehe oben)." }

if (-not $OhneDaten) {
  Write-Host "4/4 Datenbank-Backup einspielen (bitte JA eingeben) ..." -ForegroundColor Cyan
  & ssh -t @sshArgs $Server "cd ~/$RemoteDir && f=`$(ls -t data/backups/*.dump* | head -1) && echo Backup: `$f && sudo ./scripts/restore.sh `$f"
  if ($LASTEXITCODE -ne 0) { throw "Einspielen fehlgeschlagen (siehe oben)." }
} else { Write-Host "4/4 übersprungen (leerer Server)" -ForegroundColor Cyan }

& ssh @sshArgs $Server "cd ~/$RemoteDir && ./scripts/smoke-test.sh"
Write-Host ""
Write-Host "Fertig. Jetzt die Domain im Browser öffnen und mit den gewohnten Zugangsdaten anmelden." -ForegroundColor Green
