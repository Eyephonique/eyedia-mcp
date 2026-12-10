# Dependency-Sicherheitsbehebung – 2026-12-09

Die vier angefragten Advisories sind im aktualisierten Dependency-Baum nicht mehr enthalten. `npm audit --omit=dev` meldet **0 Schwachstellen**. Der vollständige Audit bleibt wegen zusätzlicher Entwicklungsabhängigkeiten rot: **3 betroffene Pakete, davon 2 kritisch und 1 moderat**. Kein Push, Deployment, produktiver API-Aufruf oder Registry-Publishing.

## Versionen und Dependency-Pfade

| Paket | Vorher tatsächlich installiert | Nachher | Einordnung |
| --- | --- | --- | --- |
| zod | 3.25.76, Manifest `^3.23.8` | **4.6.7**, exakt gepinnt | direkte Runtime-Abhängigkeit |
| cross-spawn | 7.0.6 | **7.1.2**, im Lockfile | transitive Runtime-Abhängigkeit des MCP SDK |
| @modelcontextprotocol/sdk | 1.32.2 | 1.32.2 | unverändert |
| zod-to-json-schema | 3.25.2 | 3.25.2 | unverändert |
| vitest / @vitest/mocker | 3.2.7 / 3.2.7 | unverändert | Development |
| tinypool | 1.1.1 | unverändert | Development, über Vitest |
| Projekt | 1.2.1 | **1.2.1** | unverändert |

Mit `npm ls cross-spawn zod`, `npm explain cross-spawn` und `npm explain zod` vor und nach der Installation geprüft:

```text
eyedia-mcp@1.2.1
├── zod@4.6.7
└── @modelcontextprotocol/sdk@1.32.2
    ├── cross-spawn@7.1.2                 (^7.0.5)
    ├── zod@4.6.7 deduped                 (^3.25 || ^4.0)
    └── zod-to-json-schema@3.25.2
        └── zod@4.6.7 deduped             (Peer: ^3.25.28 || ^4)
```

Das SDK deklariert Zod außerdem als Peer `^3.25 || ^4.0`. Alle Bereiche sind erfüllt; keine parallele installierte Zod-3-Paketversion, kein Override und kein SDK-Major-Upgrade erforderlich. Das SDK enthält weiterhin Kompatibilitätsimporte für `zod/v3`; unsere Schemas und die SDK-Protokollschemas verwenden Zod 4. Die Unterstützung älterer Schemaobjekte im SDK wurde nicht verändert.

Die Paketversionen und Integritätswerte wurden vor dem Installieren bei der npm Registry abgefragt. Für cross-spawn genügt `npm update cross-spawn --package-lock-only`; 7.1.2 liegt innerhalb des vorhandenen Bereichs. Der Lockfile-Vergleich gegen den Arbeitsbaum zu Aufgabenbeginn zeigt Änderungen ausschließlich am Root-Eintrag, cross-spawn und Zod. Der veraltete Root-Lockfile-Eintrag 1.0.0 wurde auf die bereits bestehende Projektversion 1.2.1 synchronisiert.

## Advisories und tatsächliche Audit-Ergebnisse

| Advisory | Fix-Grenze laut Quelle | Ergebnis |
| --- | --- | --- |
| [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | cross-spawn 7.1.0 | durch 7.1.2 behoben |
| [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) | cross-spawn 7.1.0 | durch 7.1.2 behoben |
| [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) | cross-spawn 7.1.1 | durch 7.1.2 behoben |
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | Zod 4.6.6 | durch 4.6.7 behoben |

Der aktuelle Audit zu Beginn meldete bereits **5** betroffene Pakete statt der zwei aus der Ausgangslage: cross-spawn, Zod sowie drei Vitest-Development-Pakete. Nach der gezielten Behebung:

- Vollständiger Audit: Exit 1; **3 Paketmeldungen** (2 kritisch, 1 moderat), ausschließlich im Development-Baum.
- Production-Audit (`--omit=dev`): Exit 0; **0 Paketmeldungen**.
- Maschinenlesbare Abschlussnachweise: [vollständiger Audit](npm-audit-2026-12-09.json), [Production-Audit](npm-audit-production-2026-12-09.json).

Verbleibend:

| Paketpfad | Advisory |
| --- | --- |
| vitest → @vitest/mocker | [GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9), [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) |
| vitest → tinypool | [GHSA-5gmw-xhrv-c9v3](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3), [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr) |
| vitest | zusätzliche aggregierte Meldung über dieselben Abhängigkeiten und GHSA-82fw-gwwq-j7x9 |

npm schlägt hierfür Vitest 5.1.2 als Major-Update vor. Dieses zusätzliche Testframework-Upgrade wurde nicht in die gezielte Zod-/cross-spawn-Migration aufgenommen. Es bleibt eine separate Behebung erforderlich; der vollständige Dependency-Baum ist ausdrücklich **nicht frei von bekannten Schwachstellen**. Keine Audit-Ausnahmen oder Unterdrückungen hinzugefügt.

## Kontrollierte Zod-Migration und Schema-Kompatibilität

Alle Zod-Verwendungen in Server, PageSpeed-Input/Output, Provider-Responses, Resource-ID-Prüfung und Prompt-Argumenten wurden geprüft. A2A verwendete und verwendet manuelle Validierung.

- `z.record(value)` wurde zu `z.record(z.string(), value)`. Die bestehenden Werttypen, Grenzen, Nullable-/Optional-Felder und Passthrough-Bereiche bleiben erhalten.
- Zod 4 prüft UUID-Version und -Variante strenger. `reportIdSchema` nutzt die bisher erlaubten Hex-Gruppen über `z.guid()` und erhält das veröffentlichte JSON-Schema-Format `uuid`. Dies gilt für gespeicherte Reports und Resource-Templates.
- Zod 4 verlangt bei Datetimes Sekunden. `timestampSchema()` erhält die bisherige optionale Sekundenangabe, Schaltjahr-/Kalendertagsprüfung und UTC-Pflicht. Der Provider-Modus erhält zusätzlich die bisher erlaubten Offset-Formate. Ungültige numerische Messwerte werden weiterhin abgelehnt.
- Defaults bleiben `strategy=mobile`, `force_refresh=false` und `measurement_at=null` bei alten Reports. Missing, null und falsche Typen werden getrennt geprüft; unbekannte Object-Keys werden weiterhin entfernt.
- Vollständige Zod-Object-Schemas werden an `registerTool` übergeben. Die Schema-Metadaten erhalten das bisher veröffentlichte `additionalProperties:false`, ohne die bisherige Runtime-Semantik durch `.strict()` zu ändern. `measurement_at` bleibt im veröffentlichten Output-Schema optional für ältere Reports. Die bisherigen Formate bleiben ohne zusätzliche, durch den neuen Generator eingeführte Regex-Constraints veröffentlicht; die Runtime-Validierung besteht weiter.
- Zod 4 ersetzt teilweise `$ref` durch Inline-Schemas, ergänzt triviale String-Key-Constraints und erzeugt bei der disjunkten Delivery-Union `oneOf` statt `anyOf`. Der Vergleich löst lokale Referenzen auf und berücksichtigt genau diese semantisch äquivalenten Darstellungen. Required-Felder, Datentypen, Grenzen, Enums und Defaults werden verglichen.
- Die Vorher-Schemas wurden **vor** dem Dependency-Wechsel mit Zod 3.25.76 aus beiden MCP-Discovery-Pfaden erfasst: `src/fixtures/mcp-zod3-contract.json`. Tests vergleichen sie mit der Migration und prüfen echte Reports sowie ungültige Samples zusätzlich mit Ajv und Formaten. Prompt-Argumente und Resource-Templates werden ebenfalls gegen die Aufnahme verglichen.
- Validierungsfehler bleiben MCP-Fehler bzw. die bestehenden PageSpeed-Fehlercodes. Der genaue Wortlaut interner Zod-Fehlermeldungen kann sich durch das Major-Upgrade ändern.

Die [offizielle Zod-Migrationsanleitung](https://zod.dev/v4/changelog) wurde für die API- und Verhaltensänderungen herangezogen.

## Defense in Depth und Credential-Prüfung

Die bestehende Express-JSON-Grenze von **100 KiB** ist jetzt explizit für MCP und A2A gesetzt, ohne sie zu erhöhen. Tests prüfen HTTP 413 auf beiden Endpoints. Das SDK begrenzt Tool-Argumente vor der Tool-Schema-Validierung zusätzlich auf **1.000 Object-Member/Array-Elemente insgesamt**, einschließlich unbekannter/nestierter Argumente. A2A verlangt ein Parts-Array mit **1 bis 1.000 Einträgen**, prüft die elementare Part-Struktur und behandelt ungültige/null RPC-Envelopes kontrolliert.

Bestehende Grenzen bleiben: SSRF-Fetches stoppen nach Erreichen von 2 MiB (der letzte Chunk kann darüber liegen), PageSpeed-HTTP-Responses sind auf 8 MiB begrenzt, normalisierte Opportunities/Diagnostics auf je 100 Einträge und History-Ausgaben auf 20 Reports. Der neue Regressionstest belegt bei kleinen übergroßen Arrays/Sets, dass die gepatchte Zod-Version die Größenprüfung vor Item-Refinements ausführt. Das ist kein Lasttest und kein allgemeiner DoS-Nachweis. Provider-Records besitzen weiterhin keine eigene Key-Anzahl-Grenze; ihr HTTP-Body ist begrenzt. Stdio hat hier keine eigene Byte-Grenze für lange Strings; A2A-Taskzahl/History-Speicherung ist weiterhin nicht separat gedeckelt. Ein Dependency-Fix ersetzt diese Betriebsgrenzen nicht.

`git check-ignore -v mcp-registry-key.pem` schlug anfangs fehl: Die genannte Regel war im tatsächlichen Arbeitsbaum nicht vorhanden. `/mcp-registry-key.pem` wurde ergänzt; der anschließende Check bestätigt `.gitignore:9`. `git ls-files --error-unmatch mcp-registry-key.pem` bestätigte, dass der Pfad nicht getrackt ist. Die Datei wurde weder geöffnet noch ausgegeben; eine Prüfung historischer Commits erfolgte nicht.

## Installation und Prüfungen

Ausgeführt unter Node **24.15.0**, Vitest **3.2.7**:

| Prüfung | Ergebnis |
| --- | --- |
| `npm ci --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=10000` | erfolgreich, 163 Pakete; keine Installationsskripte ausgeführt |
| `npm ls cross-spawn zod` und beide `npm explain` | erwartete Versionen; keine ungültigen Peer Dependencies |
| `npm run typecheck` | erfolgreich |
| `npm run build` | erfolgreich |
| `npm test -- --silent` | **192/192 Tests, 12/12 Dateien**, 5,35 s |
| `git diff --check` | erfolgreich |
| JSON-Schema-/lokaler Gateway-Vertrag | Vorher-nachher-Vergleich und Ajv-Prüfung erfolgreich |
| lokale Protokolle | echter stdio-Handshake sowie HTTP-Session-/Owner-Tests erfolgreich |
| SSRF | 58 Tests erfolgreich |
| PageSpeed Connector | 43 Tests mit gemockten Antworten erfolgreich |
| A2A | 13 Tests mit gemockten Fetches erfolgreich |

Vor der abgeschlossenen Migration bestand der initiale Sandbox-Lauf 152 Tests; ein HTTP-Test scheiterte mit localhost-EPERM. Der finale vollständige Lauf wurde mit genehmigter Eskalation ausgeführt. Auch npm Registry-Abfragen erforderten nach DNS-Fehlern die genehmigte Eskalation. Die anschließende reproduzierbare Installation selbst gelang in der Sandbox. Es gibt keinen Installationsblocker und keine offenen Operator-Installationsschritte.

Die Gateway-Prüfung ist eine **lokale JSON-Schema-Vertragsprüfung**, kein Test eines produktiven Gateways. Es wurde kein externes Gateway angesprochen oder verändert. Windows-spezifische Command-Escaping-Exploits wurden auf diesem macOS-System nicht ausgeführt; die Behebung beruht auf verifizierter Patch-Version, Dependency-Baum und aktuellem Audit. Produktionsdeployment, Registry-Publishing und andere Plattformen wurden nicht getestet.

## Geänderte Dateien in dieser Aufgabe

- `package.json`, `package-lock.json`: Zod-Pin, gezieltes cross-spawn-Update und Lockfile-Synchronisierung.
- `.gitignore`: Schlüsseldatei ausschließen.
- `src/validation.ts`: gemeinsame kompatible UUID-/Timestamp-Validatoren.
- `src/server.ts`, `src/pagespeed/mcp.ts`: Zod-Object-Schemas für Registration/Discovery, Collection-Limit, Resource-ID-Validator.
- `src/pagespeed/model.ts`, `src/connectors/pagespeed.ts`: Record-Signaturen und kompatible Scalar-Validatoren/Schema-Metadaten.
- `src/index.ts`, `src/a2a.ts`: explizites HTTP-Limit und defensive A2A-Eingabeprüfungen.
- `src/server.test.ts`, `src/pagespeed/http.test.ts`: Collection- und HTTP-Grenzen.
- Neu: `src/validation.test.ts`, `src/schema-compat.test.ts`, `src/a2a.test.ts`, `src/stdio.test.ts`, `src/fixtures/mcp-zod3-contract.json`.
- `docs/security/`: dieser Bericht und die zwei tatsächlichen Audit-JSON-Dateien.

Vorhandene Änderungen aus früheren Aufgaben wurden erhalten. `dist/` wurde lokal neu gebaut und bleibt ignoriert. Verbleibende Blocker für einen vollständig grünen Security-Audit sind die genannten Vitest-Development-Abhängigkeiten; die vier beauftragten Advisories und die Production-Abhängigkeiten sind nach dem aktuellen npm-Audit bereinigt.
