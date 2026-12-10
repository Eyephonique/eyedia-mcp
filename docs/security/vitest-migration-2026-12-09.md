# Vitest-Sicherheitsmigration – 2026-12-09

Vitest wurde kontrolliert auf **5.1.2** aktualisiert. Alle **192 bestehenden Tests in 12 Dateien** bestehen. Vollständiger npm Audit und Production-Audit melden jeweils **0 Schwachstellen**. Dieser Abschlussstand ersetzt die noch offenen Vitest-Befunde im vorherigen [Dependency-Bericht](dependency-remediation-2026-12-09.md).

## Versionen und vollständige relevante Pfade

| Paket | Vorher | Nachher |
| --- | --- | --- |
| vitest, direkte Development-Abhängigkeit | 3.2.7 (`^3.2.0`) | **5.1.2**, exakt gepinnt |
| @vitest/mocker | 3.2.7 | **5.1.2** |
| tinypool | 1.1.1 | **entfernt**, keine Dependency mehr |
| vite | 7.3.8, transitiv | **7.3.8**, jetzt direkt und exakt als Development-Peer gepinnt |
| vite-node | 3.2.4 | entfernt |
| Projekt | 1.2.1 | **1.2.1**, unverändert |

Mit `npm ls` und `npm explain` geprüft:

```text
Vorher:
eyedia-mcp
└── vitest@3.2.7
    ├── @vitest/mocker@3.2.7 → vite@7.3.8
    ├── tinypool@1.1.1
    ├── vite-node@3.2.4 → vite@7.3.8
    └── vite@7.3.8

Nachher:
eyedia-mcp
├── vite@7.3.8
└── vitest@5.1.2
    ├── @vitest/mocker@5.1.2 → vite@7.3.8 (dedupliziert)
    └── vite@7.3.8 (Peer, dedupliziert)
```

`npm explain tinypool` liefert nachher erwartungsgemäß „No dependencies found matching tinypool“. Kein Override und kein `npm audit fix --force` verwendet. Alle Änderungen am Paketbaum betreffen Development-Abhängigkeiten; die Runtime-Einträge des Lockfiles wurden gegen die Aufnahme vor dieser Aufgabe verglichen und sind unverändert. Insbesondere bleiben SDK 1.32.2, cross-spawn 7.1.2 und Zod 4.6.7 erhalten.

## Offizielle Migration und Kompatibilität

Die offiziellen Anleitungen für [Vitest 5](https://vitest.dev/guide/migration/) und den übersprungenen Schritt [Vitest 4](https://v4.vitest.dev/guide/migration.html) wurden geprüft. Vitest 5 benötigt Vite mindestens 6.4 und Node mindestens 22.12; Vite ist nun eine Peer Dependency. Deshalb wurde die bereits installierte, kompatible Vite-Version 7.3.8 ausdrücklich als direkte Development-Abhängigkeit erhalten.

Die npm-Metadaten von Vitest 5.1.2 erlauben Node `^22.12.0 || ^24.0.0 || >=26.0.0` und Vite `^6.4.0 || ^7.0.0 || ^8.0.0`. Vite 7.3.8 erlaubt Node `^20.19.0 || >=22.12.0`. Getestet wurde mit **Node 24.15.0 / npm 12.2.2**. Die vorhandene Projektuntergrenze Node 22.13 ist innerhalb der unterstützten Node-22-Linie kompatibel. Andere Node-Linien, insbesondere ungerade Zwischenversionen, sind damit nicht automatisch als Testumgebung unterstützt. Keine Dockerfile- oder Runtime-Engine-Migration vorgenommen.

Geprüfte Testbereiche:

- **Testsuche:** Zuvor keine eigene Vitest-Konfiguration. Seit Vitest 4 wird `dist/` nicht standardmäßig ausgeschlossen. `vitest.config.ts` setzt `include: ["src/**/*.test.ts"]`, damit nach `tsc` alle vorhandenen Quelltests genau einmal laufen. Keine Testdatei, Assertion oder Anforderung wurde entfernt oder deaktiviert.
- **Mocking und Hooks:** `vi.mock` steht auf Modulebene; lokale Resets/Restores bleiben bestehen. Die neue standardmäßige Bereinigung der Mock-Aufrufhistorie (`clearMocks=true`) ist mit den bestehenden Before-/After-Hooks kompatibel. Keine Konstruktor-Mocks, klassenbezogenen Automocks oder über Testgrenzen benötigte Aufrufhistorie gefunden.
- **Worker:** Keine eigene Pool-/Worker-Konfiguration, keine Worker-ID-basierte Logik und keine Custom-Environment-Implementierung vorhanden. Kein Abschalten der Isolation und keine Serialisierung zum Erzwingen grüner Tests ergänzt.
- **Assertions:** Weiterhin Imports aus `vitest`; keine entfernten internen Entrypoints oder separaten `@vitest/expect`-Imports. Snapshot-/Browser-/Coverage-Migrationen betreffen die vorhandene Suite nicht.
- **Notwendige Typkorrektur:** Vitest 5 typisiert generische Mocks auch als mögliche Konstruktoren. Im Monitoring-Testhelfer war `ReturnType<typeof vi.fn>` deshalb nicht mehr sicher aufrufbar. Der Aufruf lautet nun schlicht `res.end()` statt des unnötigen Mock-Casts. Verhalten und Assertions bleiben identisch.

## Audits und behobene Advisories

| Prüfung | Vorher | Nachher |
| --- | --- | --- |
| `npm audit --json` | Exit 1; 3 Paketmeldungen, 2 kritisch / 1 moderat | **Exit 0; 0** |
| `npm audit --omit=dev --json` | Exit 0; 0 | **Exit 0; 0** |

Die folgenden Advisories sind in den Abschluss-Audits nicht mehr enthalten:

- [GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) und [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8): korrigierte Vitest-/Mocker-Version 5.1.2 installiert.
- [GHSA-5gmw-xhrv-c9v3](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3) und [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr): tinypool vollständig aus dem Baum entfernt.

Maschinenlesbare Nachweise: [Audit vorher](npm-audit-vitest-before-2026-12-09.json), [Production vorher](npm-audit-vitest-production-before-2026-12-09.json), [Audit nachher](npm-audit-vitest-after-2026-12-09.json), [Production nachher](npm-audit-vitest-production-after-2026-12-09.json). Frühere Audit-Dateien wurden als historische Nachweise beibehalten.

## Tatsächliche Validierung

| Befehl / Prüfung | Ergebnis |
| --- | --- |
| `npm ci --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=10000` | erfolgreich; 147 Pakete, keine Installationsskripte ausgeführt |
| `npm test -- --silent` | **192/192 Tests, 12/12 Dateien**, finaler Lauf 4,06 s |
| `npm run typecheck` | erfolgreich nach der genannten Testhelfer-Korrektur |
| `npm run build` | erfolgreich |
| `npm ls vitest @vitest/mocker tinypool vite cross-spawn zod` | erwartete Versionen; keine ungültigen Peer Dependencies |
| `git diff --check` | erfolgreich |

Der erste Vitest-5-Testlauf bestand bereits alle 192 Tests. Der parallele Typecheck und Build zeigten den beschriebenen generischen Mock-Typfehler; nach dessen Behebung wurden Typecheck, Build und der vollständige Testlauf erneut erfolgreich ausgeführt. Source-/Dockerfile-Hashes gegen Aufgabenbeginn bestätigen: Nur `src/monitoring.test.ts` änderte sich unter den bestehenden TypeScript-Dateien; sämtliche Runtime-Dateien und das Dockerfile blieben unverändert.

Die Suite umfasst weiterhin SSRF, gemockten PageSpeed Connector, Service/Quotas, MCP-Discovery und Schema-Verträge, HTTP-Owner-Isolation/Request-Limits, stdio-Handshake sowie A2A. Keine produktiven Provider-Aufrufe ausgeführt.

## Geänderte Dateien, Reproduktion und verbleibende Risiken

Geändert: `package.json`, `package-lock.json`, `src/monitoring.test.ts`. Neu: `vitest.config.ts`, dieser Bericht sowie die vier separat benannten Vitest-Audit-JSON-Dateien in `docs/security/`. Bestehende Änderungen aus vorherigen Aufgaben wurden erhalten.

Die Sandbox blockierte Paketdownloads mit DNS-Fehler `ENOTFOUND`. Installation, Registry-Audits und die localhost benötigenden Tests wurden mit genehmigter Eskalation abgeschlossen. Keine offenen Installationsschritte. Für eine erneute Ausführung in einer freigegebenen Operator-Shell im Repository:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test -- --silent
npm run typecheck
npm run build
npm audit
npm audit --omit=dev
npm ls vitest @vitest/mocker tinypool vite
git diff --check
```

Aktuell keine von npm gemeldeten verbleibenden Advisories oder Migrationsblocker. Ein grüner Audit bezieht sich auf den bekannten npm-Advisory-Stand, nicht auf unbekannte Schwachstellen oder einen Penetrationstest. Validiert wurde die lokale Node-24/macOS-Umgebung; kein Nachweis für andere Betriebssysteme, Node-Linien oder Container. Dockerfile-Migration bleibt separat. Keine Runtime-Features, Git Pushes, Deployments oder automatische Registry-Veröffentlichung.
