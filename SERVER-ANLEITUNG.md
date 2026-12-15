# Dienstplan – Daten auf dem PC und Installation auf einem Server (PowerShell)

Dieser Ordner (`C:\Projekte\4Workers`) enthält das komplette Programm (Kopie von GitHub `Charrak/4Work`).
Mit den Skripten in `pc-tools\` holen Sie zusätzlich **alle Daten** vom Server auf den PC und können
den Dienstplan auf jedem Linux-Server neu aufsetzen – alles aus der **Windows-PowerShell**.

> Wichtig für PowerShell: Befehle **einzeln** eingeben. `&&` funktioniert in der Windows-PowerShell nicht
> (es funktioniert nur auf dem Server nach der Anmeldung per `ssh`).

---

## 0. Einmalig vorbereiten
1. PowerShell öffnen (Startmenü → „PowerShell“).
2. In den Ordner wechseln:
   ```powershell
   cd C:\Projekte\4Workers
   ```
3. Prüfen, ob `ssh`, `scp` und `tar` da sind (bei Windows 10/11 eingebaut):
   ```powershell
   ssh -V
   tar --version
   ```
   Fehlt `ssh`: Einstellungen → System → Optionale Features → „OpenSSH-Client“ hinzufügen.

**Server-Zugang** (aktueller Server): `ubuntu@dienstplan.vitalzentrum-eschweiler.de`, Programmordner `~/dienstplan`.
Wer sich mit Schlüsseldatei anmeldet, hängt an jeden Skriptaufruf `-Key C:\Pfad\zum\schluessel.key` an.

---

## 1. Alle Daten vom Server auf den PC holen
```powershell
cd C:\Projekte\4Workers
powershell -ExecutionPolicy Bypass -File .\pc-tools\1-daten-vom-server-holen.ps1
```
Das Skript
1. erstellt auf dem Server ein frisches, verschlüsseltes Datenbank-Backup,
2. packt Backups, Dokumente und die Einstellungsdatei `.env` in ein Paket,
3. kopiert es nach `C:\Projekte\4Workers\server-export\` und löscht die Kopie auf dem Server,
4. packt es hier aus.

Danach liegt auf dem PC:

| Was | Wo |
|---|---|
| Datenbank-Backups (alle Mitarbeiter, Dienstpläne, Stempelzeiten, Urlaub …), verschlüsselt | `data\backups\` |
| Hochgeladene Dokumente (Verträge, Atteste), verschlüsselt | `data\documents\` |
| Einstellungen und **Schlüssel** (`BACKUP_PASSPHRASE`, `DOCUMENTS_KEY`, Datenbank-Passwort …) | `.env` |
| Das ganze Paket in einem Stück | `server-export\dienstplan-export-DATUM.tar.gz` |

**Sicherheit (Mitarbeiterdaten!):**
- `.env` ist der Schlüssel zu allem. Nie weitergeben, nie in Git hochladen (ist in `.gitignore` ausgeschlossen).
- `BACKUP_PASSPHRASE` und `DOCUMENTS_KEY` zusätzlich im Passwortmanager speichern – ohne sie sind Backups und Dokumente nicht lesbar.
- Auf dem PC BitLocker einschalten (Einstellungen → Datenschutz und Sicherheit → Geräteverschlüsselung).
- Am besten regelmäßig ausführen (z. B. wöchentlich) – der PC hat nur den Stand vom Zeitpunkt des Holens.

---

## 2. Auf einem (neuen) Server installieren

### Voraussetzungen
- Linux-Server mit Ubuntu 22.04/24.04 oder Debian 12 (Oracle Cloud ARM geht), mind. 2 GB RAM (mit Virenscanner besser 4 GB)
- SSH-Zugang mit `sudo`
- Domain/Subdomain, deren **A-Eintrag** auf die IP des Servers zeigt (bei GoDaddy: DNS → A-Eintrag `dienstplan` → Server-IP)
- Ports **80** und **443** offen (Oracle Cloud: zusätzlich in der „Security List“ freigeben)

### Mit allen Daten (Umzug / Wiederherstellung)
Erst Schritt 1 ausführen, dann:
```powershell
cd C:\Projekte\4Workers
powershell -ExecutionPolicy Bypass -File .\pc-tools\2-auf-server-installieren.ps1 -Server ubuntu@NEUE-SERVER-ADRESSE
```
Das Skript holt das Programm von GitHub auf den Server, lädt die Daten hoch, installiert alles
(Docker, HTTPS, nächtliche Backups, Überwachung) und spielt das neueste Backup ein.
- Bei der Frage nach Firma/Administrator beliebig ausfüllen – wird beim Einspielen ersetzt.
- Beim Einspielen **`JA`** eingeben.
- Neue Domain? Dann auf dem Server in `~/dienstplan/.env` die Zeilen `DOMAIN=` und `APP_URL=` anpassen und
  `sudo docker compose up -d` ausführen.

### Leerer Server (ohne Daten)
```powershell
powershell -ExecutionPolicy Bypass -File .\pc-tools\2-auf-server-installieren.ps1 -Server ubuntu@NEUE-SERVER-ADRESSE -OhneDaten
```
Fragt nach Domain, Firma und Administrator. Danach unter `https://<Domain>` anmelden.

### Von Hand (ohne Skript)
```powershell
ssh ubuntu@NEUE-SERVER-ADRESSE
```
Dann auf dem Server (hier funktioniert `&&`):
```bash
git clone https://github.com/Charrak/4Work.git dienstplan
cd dienstplan
sudo ./scripts/install.sh
./scripts/smoke-test.sh
```
Daten einspielen: Paket aus `server-export\` per `scp` hochladen, im Ordner `dienstplan` mit
`tar xzf ~/dienstplan-export-….tar.gz` auspacken **vor** `install.sh`, danach
`sudo ./scripts/restore.sh data/backups/<neuestes Backup>`.

---

## 3. Server aktualisieren (neue Version von GitHub)
```powershell
cd C:\Projekte\4Workers
powershell -ExecutionPolicy Bypass -File .\pc-tools\3-server-aktualisieren.ps1
```
Danach die Seite im Browser mit **Strg+F5** neu laden.

Den Programmcode auf dem PC aktualisieren:
```powershell
cd C:\Projekte\4Workers
git pull
```

---

## Häufige Fehler
| Meldung | Lösung |
|---|---|
| `Das Token "&&" ist in dieser Version kein gültiges Anweisungstrennzeichen` | Befehl ist für den Server gedacht: erst `ssh …` anmelden, oder die Skripte in `pc-tools\` nutzen. |
| `... cannot be loaded because running scripts is disabled` | Skript wie oben mit `powershell -ExecutionPolicy Bypass -File …` starten. |
| `Permission denied (publickey)` | Schlüsseldatei mit `-Key C:\Pfad\schluessel.key` angeben. |
| Seite lädt nicht nach Installation | DNS-A-Eintrag prüfen, Ports 80/443 (Oracle Security List + Firewall), dann `sudo docker compose logs web` auf dem Server. |

Weitere Details: `docs\INSTALLATION.md`, `docs\WARTUNG.md` (Backups, Wiederherstellung, Fehlersuche).
