# SQLite Backup & Restore Acceptance – 10.12.2026

## Ergebnis

**Bestanden** auf `eyedia-mcp:rc-20261210` mit synthetischen Reportdaten und zwei eindeutig benannten, nur für den Test erzeugten Volumes. Kein produktives Volume wurde gemountet oder geändert.

Die Sicherung erfolgte bei laufender Anwendung mit der konsistenten SQLite Online Backup API `node:sqlite` `backup(source, path)`. Eine einfache Dateikopie der aktiven SQLite-Hauptdatei wurde nicht als Backupmethode verwendet. Das Backup erhielt Dateimodus `0600`; nach Restore standen Datenbank und Anwendung dem Runtime-UID 1000 zur Verfügung.

| Prüfung | Resultat |
| --- | --- |
| Online-Backup bei laufender App | erfolgreich; 1 synthetischer Report |
| `PRAGMA integrity_check` vor/nach Restore | `ok` |
| Restore | separates Testvolume; Report-ID unverändert |
| Owner-Isolation | richtiger Owner liest Report; fremder Owner erhält keinen Report |
| Cache / Report | Cache-HIT und Report-URI nach Restore lesbar |
| Quoten | Owner-Rate-Limit und täglicher Zähler erhalten |
| Container-Neuerstellung | gleiche Report-ID nach Restore |
| Dateirechte | SQLite-Datei `0600`, Eigentümer UID 1000 |
| Health / Shutdown | gesund; SIGTERM Exit 0 |

Vollständiger Prüfnachweis: [sqlite-backup-restore.json](sqlite-backup-restore.json). Die Skriptdatei [sqlite-backup-restore-test.mjs](sqlite-backup-restore-test.mjs) erzeugt und entfernt ausschließlich Volumes mit einem eindeutigen `eyedia.test=release-candidate-sqlite`-Label.

## Spätere Betriebsanleitung

Die produktiven Daten enthalten Reports, normalisierte Website-URLs, Owner-Schlüssel und Quoten. Backups daher verschlüsselt, zugriffsbeschränkt und nach der organisationsweiten Aufbewahrungsregel außerhalb des Datenvolumes speichern. Zugangsdaten/Secrets gehören nicht in Backupdateien oder Logs.

1. Namen des laufenden Compose-Containers und des persistenten Volumes anhand der freigegebenen Deployment-Konfiguration feststellen. Niemals den Namen aus dem folgenden Beispiel ungeprüft auf eine andere Umgebung anwenden.
2. Laufendes SQLite-Backup innerhalb des Containers mit Node `node:sqlite` `backup()` in eine temporäre Datei unter `/app/data` erzeugen. Das Ziel erhält Modus `0600`; die erzeugte Datei ist konsistent mit SQLite/WAL.
3. Das Backup mit `docker cp` aus dem Container in ein dediziertes, verschlüsseltes Backupziel übertragen. SHA-256 und Größe protokollieren, keine URLs, Reportinhalte, Schlüssel oder Owner-Werte im Log ausgeben.
4. Die temporäre Backupdatei aus dem Volume entfernen, nachdem der Transfer geprüft wurde. Die tägliche Aufbewahrung/Rotation muss außerhalb des Anwendungsvolumes erfolgen.
5. Für einen Restore die Anwendung stoppen und ein **neues separates** Volume bereitstellen. Die Backupdatei zuerst in dieses Volume übertragen, Eigentümer UID/GID 1000 und Dateimodus `0600` herstellen, dann `PRAGMA integrity_check` ausführen.
6. Die Anwendung mit dem Restore-Volume starten, Healthcheck, Reportzugriff, Owner-Isolation und Quoten prüfen. Das bisherige Volume als Rollback erhalten, bis der Restore betrieblich akzeptiert ist.

### Beispiel für den Online-Backup-Aufruf

Als lokales Hilfsskript an `docker exec -i <container> node --input-type=module` übergeben; `<container>` durch den zuvor verifizierten Compose-Containernamen ersetzen. Die lokale Ausgabe wird nicht in die Anwendungsausgabe geschrieben.

```js
import { chmodSync } from "node:fs";
import { DatabaseSync, backup } from "node:sqlite";

const source = new DatabaseSync("/app/data/pagespeed.sqlite", { readOnly: true });
const destination = "/app/data/backup/pagespeed.sqlite";
await backup(source, destination);
source.close();
chmodSync(destination, 0o600);
const check = new DatabaseSync(destination, { readOnly: true });
if (check.prepare("PRAGMA integrity_check").get().integrity_check !== "ok") {
  throw new Error("SQLite backup integrity check failed");
}
check.close();
```

Vor dem Aufruf muss `/app/data/backup` mit Eigentümer UID 1000 und Modus `0700` im gemounteten Datenvolume existieren. Beispielhafte Befehle sind kein Produktionsvorgang und wurden hier nur in isolierten Testvolumes validiert. Ein produktiver Restore ist nicht erfolgt.
