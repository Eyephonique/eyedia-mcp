# Final Regression Results – 10.12.2026

## Kandidatenidentität

Alle Prüfläufe nutzten den Arbeitsbaum mit `HEAD=f2d59e76fd241b41c8bb0c46050247395dc558cd`, Node lokal v24.15.0, npm 12.2.2, Vitest 5.1.2 und `package-lock.json` SHA-256 `e7f10c2705c4af47e2f9dd8a2dc2588e989fb349b941e9e07fb84b00898a8806`. Kein Quellcode wurde zwischen den Abschlussläufen geändert.

## Ergebnisse

| Prüflauf | Ergebnis | Evidenz |
| --- | --- | --- |
| Vollständige lokale Regression | **229/229 bestanden**, 16/16 Dateien, keine Skips im erfolgreichen Lauf | [sanitized local log](regression-local-verified.sanitized.log) |
| Vollständige Regression Linux-Builder | **229/229 bestanden**, 16/16 Dateien, Netzwerk deaktiviert | [regression-linux.log](regression-linux.log) |
| TypeScript Typecheck | bestanden | [typecheck.log](typecheck.log) |
| TypeScript Build | bestanden | [build.log](build.log) |
| Linux Builder Image Build | bestanden | [linux-builder-build.log](linux-builder-build.log) |
| HTTP Acceptance | bestanden: MCP Handshake/Discovery und Reports, Health, A2A, SSRF, Limits, Owner-Isolation, Quoten/Persistenz | [container-smoke.json](container-smoke.json) |
| stdio Acceptance | bestanden: MCP Tools/Resources/Prompt, echter stdio-Handshake, stdout-Protokoll bleibt intakt | [container-smoke.json](container-smoke.json) |
| A2A Acceptance | bestanden: Agent Card und SendMessage mit synthetischer Loopback-SSRF-Fixture | [container-smoke.json](container-smoke.json) |
| Trace Context / Credentials | bestanden: Trust-Principal, untrusted requests, Parent-/Child-Spans, Parallelität und geheime Felder ausgeschlossen | [correlation/container-correlation.json](correlation/container-correlation.json) |
| PageSpeed Fixtures | bestanden: synthetischer Report, Cache-HIT, SQLite, Quoten und Owner-Isolation; keine Provider-Aufrufe | [sqlite-backup-restore.json](sqlite-backup-restore.json) |

Der erste Sandbox-Regressionslauf ist separat als [sanitized failed sandbox log](regression-local.sanitized.log) erhalten: 222 bestanden, ein HTTP-Test fehlgeschlagen, sechs Tests wegen `listen EPERM` übersprungen; der Child-Server erhielt ebenfalls `EPERM`. Das war eine Sandbox-Loopback-Sperre. Der unveränderte vollständige Testbefehl wurde mit genehmigtem Loopback-Zugriff erneut ausgeführt und bestand 229/229. Der erfolgreiche Lauf hatte keine Skips.

Der erste SQLite-Akzeptanzversuch prüfte versehentlich andere Owner-Strings als die bestehende synthetische Seed-Fixture. Die Testhilfe wurde angepasst (keine Produktdatei geändert); der finale SQLite-Online-Backup-/Restorelauf bestand. Das Rohlog des Fehlversuchs wurde beim erfolgreichen Wiederholungslauf überschrieben und liegt nicht separat vor; Ursache und Korrektur sind hier festgehalten.

## Abgedeckte vorhandene Regressionen

Die 229er Suite enthält die ursprünglichen 192 Regressionen und 37 zusätzliche Checks: API-/Schema-Verträge, MCP HTTP und stdio, A2A, Website-SSRF, Traceparent-Validierung/Trust/ALS, asynchrone Isolation, PageSpeed Mobile/Desktop, Cache und Deduplizierung, Retry/Timeout/Quoten, SQLite-Reports sowie Log-Sanitization. Sämtliche Provider-Antworten stammen aus lokalen Fixtures; es wurden keine kostenpflichtigen API-Aufrufe ausgeführt.

## Abschluss

Die lokale Regression ist für diesen Kandidaten bestanden. Dies bescheinigt weder eine echte Gateway-Drei-Service-Integration noch Produktiv-TLS, Loki-Ingestion oder Produktionsbetrieb.
