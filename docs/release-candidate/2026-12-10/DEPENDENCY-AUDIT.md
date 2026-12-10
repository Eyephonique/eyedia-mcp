# Final Dependency Audit – 10.12.2026

## Kandidat

- Projekt: `eyedia-mcp@1.2.1`
- `package.json` SHA-256: `9f81202c42e15a7c6678fd979da56aef38c4cf622207adbc8f073bda52fee8da`
- `package-lock.json` SHA-256: `e7f10c2705c4af47e2f9dd8a2dc2588e989fb349b941e9e07fb84b00898a8806`
- Installierte npm-/Dependency-Metadaten wurden geprüft, ohne Manifest oder Lockfile zu verändern.
- `npm ls --all --json`: erfolgreich; vollständiger Dependency-Baum gültig.

## Ergebnisse

| Prüfung | Exit | Findings | Critical | High | Moderate | Low | Ergebnisdatei |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `npm audit --json` | 0 | 0 | 0 | 0 | 0 | 0 | [npm-audit-full.json](npm-audit-full.json) |
| `npm audit --omit=dev --json` | 0 | 0 | 0 | 0 | 0 | 0 | [npm-audit-production.json](npm-audit-production.json) |

Beide Audits liefen am 10.12.2026 gegen die npm Advisory Registry und denselben Lockfile-Hash. Die Sandbox-DNS-Aufrufe scheiterten zunächst mit `ENOTFOUND`; die erneut ausgeführten Registry-Aufrufe waren erfolgreich. Es gab keine Upgrades, kein `npm audit fix` und keine Änderung an `package.json` oder `package-lock.json`.

`npm audit` meldet keine bekannten npm-Advisories für den gelockten Baum. Das beseitigt keine Debian-/Runtime-CVEs im Container; diese sind separat im [Security Assessment](SECURITY-ASSESSMENT.md) ausgewiesen.

## Vergleich zur vorhandenen Evidenz

- Der ältere Bericht vom 09.12.2026 zeigte vor der Vitest-Migration 3 Development-Advisories (2 Critical, 1 Moderate), Production 0.
- Der spätere Bericht [Vitest-Migration](../../security/vitest-migration-2026-12-09.md) dokumentiert Vitest 5.1.2 und danach Full-Audit 0 sowie Production-Audit 0.
- Die aktuellen Audits auf dem Lockfile mit SHA-256 `e7f10c…a8806` bestätigen diesen späteren Stand.
- Installierte zentrale Versionen sind MCP SDK 1.32.2, Vitest 5.1.2, Vite 7.3.8, Zod 4.6.7 und cross-spawn 7.1.2; der volle Baum ist in [npm-tree.json](npm-tree.json) festgehalten.

## Lockfile-Integrität

`npm audit`, `npm ls --all`, erfolgreicher Build und der Docker-Builder verarbeiteten dieselben unveränderten Manifeste. Die Container-Metadaten und der exportierte Candidate-Image-Layer stimmen in den Hashes von `package.json` und `package-lock.json` mit dem Arbeitsbaum überein. Das Image enthält 101 Production-Pakete; Entwicklungsabhängigkeiten sind ausgeschlossen.

## Grenzen

Der Audit spiegelt den npm Advisory-Datenstand während des Laufes am 10.12.2026 wider. Er ist keine Aussage über unbekannte Advisories, Betriebssystempakete oder die Ausnutzbarkeit in der Anwendung.
