# Release Gate Status – 10.12.2026

## Entscheidung

**Lokal validierter Release Candidate; keine Release-/Produktionsfreigabe.** Alle lokal durchführbaren Gates in diesem Auftrag wurden ausgeführt und bestanden. Das Candidate-Image wurde separat gebaut und sein Runtime-Code mit einem frischen Build der Kandidatenquellen abgeglichen. Der Git-Arbeitsbaum bleibt uncommitted; der Index ist leer.

„Lokal validiert“ bedeutet hier: 229/229 lokale Regression, 229/229 Linux-Builder-Regression, Typecheck, Build, HTTP/stdio/A2A, SSRF, Trace-Credential-Isolation, PageSpeed-Fixtures, Containerhärtung, Trivy-Vergleiche mit frozen und aktualisierter Datenbank sowie SQLite Backup/Restore wurden lokal erfolgreich geprüft. Es bedeutet nicht, dass die bestehenden OS-Security-Befunde akzeptiert sind.

## Lokale Gates

| Gate | Status | Nachweis / Einschränkung |
| --- | --- | --- |
| Git Scope und Index-Schutz | bestanden | [GIT-REVIEW.json](GIT-REVIEW.json); HEAD `f2d59e7`; Index leer; 156 Statuszeilen vor Anlegen dieses Evidenzpakets |
| Dependency-/Lockfile-Audit | bestanden | Full 0, Production 0; Lockfile SHA-256 in [DEPENDENCY-AUDIT.md](DEPENDENCY-AUDIT.md) |
| Lokale Regression | bestanden | 229/229, 16 Dateien |
| Linux-Builder-Regression | bestanden | 229/229, 16 Dateien, `--network none` |
| Typecheck und Build | bestanden | lokale Versionen sowie Builder-Build protokolliert |
| MCP HTTP/stdio und A2A | bestanden | isolierte Candidate-Image-Checks |
| SSRF / Credential-Isolation / Trace Context | bestanden | kein echter Gateway; synthetischer Principal und private Loopback-Ziele |
| PageSpeed / SQLite Backup-restore | bestanden | synthetische Fixtures; kein kostenpflichtiger Provider-Aufruf; nur isolierte Volumes |
| Container Release Candidate | bestanden | `eyedia-mcp:rc-20261210`; ID siehe [CONTAINER-ACCEPTANCE.md](CONTAINER-ACCEPTANCE.md) |
| Runtime-Inventar / Quellcodegleichheit | bestanden | UID 1000, Node 24.24.0, kein globaler Paketmanager; 20 dist-Dateihashes plus Paketmanifeste stimmen |
| Trivy frozen | bestanden als Vergleich | 204 Befunde, unverändert; 0 mit Fix-Version |
| Trivy current DB | Scan bestanden | gleiche 204 Findings; DB-Hash nicht verfügbar, da Docker-Daemon die Metadatenabfrage beendete; exakte Reproduzierbarkeit eingeschränkt |
| Candidate-SHA-Manifest | **bestanden** | [SOURCE-MANIFEST.sha256](SOURCE-MANIFEST.sha256): 58/58 Dateihashes verifiziert; [SHA256SUMS](SHA256SUMS): 49/49 Evidenzhashes verifiziert. Zwei rohe Logs mit lokalem Pfad sind absichtlich ausgeschlossen; sanitierte Kopien sind enthalten. |

## Unabhängig offen – keine lokale Simulation genügt

| Gate | Status | Erforderlicher Nachweis |
| --- | --- | --- |
| Echter Gateway-Verbund | **offen** | Gemeinsamer Test mit dem echten Gateway und Website MCP einschließlich dediziertem Credential, HTTPS-Upstream, Traceparent-Parent/Child und Negativfällen |
| Produktiv-TLS und Proxy-Konfiguration | **offen** | Betreiberprüfung des realen Zertifikats-, Header-, Timeout-, Body-Limit- und Auth-Pfads |
| Loki-Ingestion | **offen** | echte Ingestion/Abfrage beider Services; Trace-IDs als Felder, keine hochkardinalen Labels |
| Produktive Betriebsabnahme | **offen** | Secrets, Single-Replica-Prozess, Volume-Rechte, Backup/Restore, Retention, Monitoring und Rollback durch Betreiber bestätigt |
| Security-Risikoentscheidung | **offen** | verantwortliche Entscheidung zu 204 OS-Befunden einschließlich 1 Critical/8 High; `libacl1` 2.3.1-3 ist package-affected für CVE-2026-54369 |
| Verantwortliche Release-Freigabe | **offen** | formelle Freigabe nach sämtlichen vorstehenden Gates |

## Nicht ausgeführt

Kein Commit, Tag, Release-Version, Push, Registry-Publishing, Gateway-Änderung, Produktionsdeployment, echtes Provider-API-Request oder Zugriff auf ein produktives Datenvolume. ARM64, Multi-Replica und OTLP liegen außerhalb des Releaseumfangs.
