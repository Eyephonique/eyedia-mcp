# EYEDIA PageSpeed Connector v1 – technischer Abschlussbericht

Stand: 9. Dezember 2026. Implementierung im Repository; **kein Production Deployment und kein echter Google-API-Smoke-Test ausgeführt**. Die Erreichbarkeit neuer Funktionen unter `https://mcp.eyedia.de/mcp` wurde nicht geprüft.

## Repository-Analyse und Entscheidungen

| Bereich | Befund / Integration |
| --- | --- |
| Sprache, Server | TypeScript ESM, Express 5, MCP SDK 1.32.x; bestehendes `createServer` erweitert |
| Protokoll | Installiertes SDK: aktuell 2025-11-25; außerdem 2025-06-18, 2025-03-26, 2024-11-05, 2024-10-07; SDK handelt Version aus |
| Capabilities | Bisher Tools; jetzt zusätzlich Resources und Prompts, durch SDK-Registrierung |
| Bestehende Tools | `check_ard`, `check_llms_txt`, `check_ai_readiness`: Signaturen und Antworten erhalten |
| Persistenz / Cache | Keine vorhandene Datenbank, Redis-Instanz, ORM oder Migrationen im Repository |
| Authentifizierung | Bestehende `API_KEYS`-Allowlist; neu: voller SHA-256-Digest des validierten Schlüssels als interner Report-Eigentümer; bisheriger 12-stelliger Monitoring-Fingerprint bleibt erhalten |
| Rate Limiting | Bestehende HTTP-Limits bleiben; PageSpeed ergänzt persistente Limits pro Eigentümer und globales UTC-Tagesbudget |
| Monitoring | Bestehende strukturierte JSON-Logs, Schema 1.3, Client-Provider-Klassifizierung und Session-Informationen wiederverwendet |
| Grafana / Loki | Im Repository keine Deployment-, Alloy-, Loki- oder Dashboard-Konfiguration vorhanden; Queries unten müssen an reale Stream-Labels angepasst werden |
| Docker | Node 22 Alpine, Quellcode mit tsx; persistentes `/app/data`-Volume ergänzt |
| Discovery | Generierte Server Card, `/.well-known/mcp.json`, `/llms.txt` aktualisiert; `/llms-full.txt` ergänzt |
| Weitere Discovery | Keine vorhandenen AI-Catalog-/SKILL.md-Dateien; keine künstlichen Fähigkeiten hinzugefügt. `server.json` ist ein Registry-Verweis auf Production und bleibt bis zur freigegebenen Veröffentlichung unverändert |
| A2A | `/a2a` und Agent Card behalten ihre drei bisherigen Skills. PageSpeed wird in v1 ausschließlich über MCP angeboten |
| Tests | Vorhandenes Vitest erweitert. Monitoring-Mock an bereits vorhandenes `res.getHeader` und Schema 1.3 angepasst |

**Abweichung vom Python-/PostgreSQL-Vorschlag:** Die bestehende Architektur ist TypeScript und besitzt keine Datenbank. Verwendet wird eingebettetes SQLite über `node:sqlite` statt eines neuen PostgreSQL-Dienstes. Node >=22.13 ist erforderlich; das Modul kann je nach Node-Version eine Experimental-Warnung ausgeben. Keine neue npm-Abhängigkeit, kein Redis, kein zusätzlicher Prozess. SQLite bietet Transaktionen, Indizes und persistente Quota-Zähler. PostgreSQL/JSONB bleibt eine spätere Repository-Adapter-Option, sobald diese Infrastruktur verfügbar ist.

V1 ist für **einen Serverprozess / eine Replica** vorgesehen. Gleichzeitige Requests und Deduplizierung werden pro Prozess gesteuert. Mehrere Replicas benötigen gemeinsame Locks, Cache und Concurrency-Steuerung; eine gemeinsam gemountete SQLite-Datei allein reicht dafür nicht.

## Architektur und Dateien

```mermaid
flowchart TD
  C[MCP Client] --> M[Bestehender MCP Server]
  M --> T[Performance Tool]
  M --> R[Resources und Templates]
  M --> P[Audit Prompt: nur Nachrichten]
  T --> S[PageSpeed Service: ACL, Cache, Limits, Deduplizierung]
  S --> DB[(SQLite Reports und Quota)]
  R --> DB
  S --> G[Wiederverwendbarer PageSpeed Connector]
  G --> API[Offizielle Google PSI API]
  S --> L[Strukturierte Events für Alloy und Loki]
  G --> L
```

Neu erstellt:

- `src/connectors/base.ts`: schlankes Connector-Interface und sichere Fehlercodes.
- `src/connectors/pagespeed.ts`: wiederverwendbarer asynchroner Connector, Keep-Alive-Client, Google-Response-Validierung und Normalisierung.
- `src/pagespeed/config.ts`, `context.ts`, `security.ts`, `model.ts`: Konfiguration, Request-Kontext, URL-Sicherheit und Zod-Schemas.
- `src/pagespeed/migrations.ts`, `store.ts`: Migration 1 und SQL-Repository.
- `src/pagespeed/service.ts`: Cache aus gespeicherten Reports, Deduplizierung, Concurrency und Kontingente.
- `src/pagespeed/mcp.ts`: Tool, Resources, Templates, Metrik-Dokumentation und Prompt.
- `src/pagespeed/connector.test.ts`, `service.test.ts`, `mcp.test.ts`, `http.test.ts`, `monitoring.test.ts`, `fixture.test-helper.ts`: Tests und illustrative Fixtures.
- `compose.pagespeed.yaml`: optionale Vorlage für eine Replica mit externem, fest benanntem SQLite-Volume.
- `.dockerignore`: schließt Secrets, private Schlüssel und Report-Daten aus dem Build-Kontext aus.
- Dieses Dokument und `docs/pagespeed-logql.md`.

Geändert: `src/server.ts`, `src/index.ts`, `src/monitoring.ts`, `src/ssrf.ts`, die bestehenden Monitoring-/SSRF-Tests, `.env.example`, `.gitignore`, `Dockerfile`, `package.json`, `package-lock.json`, `README.md`. Keine Änderungen an `src/a2a.ts`. Bereits vorhandene unversionierte Dateien und Schlüssel wurden nicht gelesen oder verändert.

## Google API und Datenvertrag

Offizieller Endpoint: `GET https://www.googleapis.com/pagespeedonline/v5/runPagespeed`.

Verwendete Parameter: `url`, `strategy=mobile|desktop`, wiederholtes `category` für `performance`, `accessibility`, `best-practices`, `seo`. Google würde ohne explizite Kategorien nur Performance ausführen und ohne Strategie Desktop verwenden; das Tool verwendet ausdrücklich Mobile als Default. Der API-Key wird als `X-Goog-Api-Key`-Header übertragen, nicht als URL-Query-Parameter.

Scores werden von 0–1 auf 0–100 normalisiert. Lab Data umfasst LCP, CLS, FCP, TBT, Speed Index und optional den älteren Server-Response-Time-Audit. Fehlende Werte sind JSON `null` und bedeuten **nicht verfügbar**, niemals gemessene Null. Tatsächlich gemessene Null bleibt 0.

`field_data.url` und `field_data.origin` sind getrennte Objekte mit `available`, `scope`, `metrics` und `core_web_vitals`. PSI-Feldmetriken: `LARGEST_CONTENTFUL_PAINT_MS`, `CUMULATIVE_LAYOUT_SHIFT_SCORE` (Hundertstel, durch 100 geteilt), `INTERACTION_TO_NEXT_PAINT`, `FIRST_CONTENTFUL_PAINT_MS`, `EXPERIMENTAL_TIME_TO_FIRST_BYTE`. CWV wird nur bei vorhandenen LCP-, CLS- und INP-p75-Werten bewertet; es ist eine abgeleitete Bewertung dieser Messwerte. Fehlende URL-Daten werden nicht mit Origin-Daten aufgefüllt.

Google kündigt die Entfernung von CrUX-Daten aus PSI an, nennt in der geprüften Startdokumentation aber keinen festen Abschalttermin. Vorhandene Felder werden optional verarbeitet. Es gibt keinen zusätzlichen CrUX-Aufruf und keinen erfundenen Field-Data-Ersatz. Der normalisierte Scope-Vertrag ermöglicht später einen separaten CrUX-Provider.

Audits werden anhand tatsächlich gelieferter IDs und Details ausgewählt, einschließlich neuer `*-insight`-Audits. `opportunities` enthält bis zu 100 auffällige Audits, Titel, Audit-Score (0–1), explizit gelieferte Zeit-/Byte-Einsparungen und `metric_savings`. Dessen Einheiten entsprechen der jeweiligen Metrik: Zeitmetriken in ms, CLS einheitenlos. Legacy-`overallSavingsMs`, `overallSavingsBytes` und Insight-`debugData.wastedBytes` werden unterstützt; Savings werden nicht addiert oder aus anderen Werten erfunden. `diagnostics` enthält bis zu 100 kompakte Tabellen-/Listen-/Debug-Audits mit numerischem Wert und Einheit, sofern geliefert. Ressourcenlisten, Screenshots, HTML, vollständige Provider-Antworten und darin enthaltene Drittanbieter-URLs werden nicht gespeichert.

Quellen, am 9. Dezember 2026 geprüft:

- [Google PSI Einstieg und angekündigter CrUX-Wegfall](https://developers.google.com/speed/docs/insights/v5/get-started)
- [Google PSI runPagespeed Parameter und Response](https://developers.google.com/speed/docs/insights/v5/reference/pagespeedapi/runpagespeed)
- [Google API-Systemparameter einschließlich API-Key-Header](https://docs.cloud.google.com/apis/docs/system-parameters)
- [Lighthouse-Scoring](https://developer.chrome.com/docs/lighthouse/performance/performance-scoring)
- [Web Vitals und p75-Schwellenwerte](https://web.dev/articles/vitals)
- [Lighthouse Audit Result einschließlich metricSavings](https://github.com/GoogleChrome/lighthouse/blob/main/types/lhr/audit-result.d.ts)
- [Lighthouse Render Blocking Insight](https://github.com/GoogleChrome/lighthouse/blob/main/core/audits/insights/render-blocking-insight.js)

## MCP Tool

Name: `check_website_performance`.

```json
{
  "type": "object",
  "properties": {
    "url": {"type": "string", "description": "Public HTTP or HTTPS website URL"},
    "strategy": {"type": "string", "enum": ["mobile", "desktop"], "default": "mobile"},
    "force_refresh": {"type": "boolean", "default": false}
  },
  "required": ["url"]
}
```

Annotations: `readOnlyHint=true`, `destructiveHint=false`, `openWorldHint=true`, `idempotentHint=false`. Read-only bezieht sich auf die externe Website. Das Tool speichert interne Reports, übermittelt öffentliche URLs an Google und verbraucht API-Kontingent. Es verändert keine Website.

Das SDK liefert `outputSchema`, `structuredContent`, zusätzlich denselben Report als JSON-Text für einfachere Clients und einen `resource_link`. Die zustandslose `tools/list`-Abkürzung nutzt dieselben Zod-Schemas für das neue Tool. Die vollständige Analyse ist ohne Resource-Unterstützung nutzbar.

Erfolg enthält `delivery` (Herkunft dieser Antwort), `measurement_at` (Lighthouse-Messzeitpunkt oder `null`), `status`, UUID `report_id`, `url`, `url_key`, `strategy`, `source=google_pagespeed_insights`, UTC `analyzed_at` und `expires_at`, `cached`, Scores, Lab/Field Data, Opportunities, Diagnostics, Lighthouse-Version und `resource_uri`.

Fehler: `isError=true`, JSON-Text mit sicherem `code`, gegebenenfalls `retry_after_seconds`. Keine Google-Fehlertexte, Stacktraces, Request-URLs oder Schlüssel. Beispiele: `authentication_required`, `invalid_public_url`, `connector_not_configured`, `connector_rate_limited`, `connector_busy`, `daily_api_budget_exhausted`, `api_quota_exceeded`, `api_forbidden_or_quota`, `api_unavailable`, `api_transport_error`, `invalid_api_response`.

## Messläufe statt Tool-Aufrufe zählen

Die Zählregel des Performance-Audit-Prompts lautet ausdrücklich:

> Count independent measurement runs, not tool invocations or repeated reads of the same cached report. Verify report identifiers, measurement timestamps and cache status before calculating statistics.

Die Antwort enthält zusätzliche, additive Metadaten:

| `delivery.kind` | `delivery.new_measurement` | Bedeutung |
| --- | --- | --- |
| `new_measurement` | `true` | Dieser Aufruf hat erfolgreich eine Google-Analyse angestoßen und einen Report gespeichert |
| `cache_hit` | `false` | Derselbe gespeicherte Report wird aus dem TTL-Cache verwendet |
| `deduplicated` | `false` | Dieser Aufruf teilt den laufenden API-Aufruf eines anderen Requests; kein zusätzlicher Messlauf |
| `stored_report` | `false` | Report-/Latest-/History-Resource liest ausschließlich gespeicherte Daten |

`cached` bleibt kompatibel erhalten: `true` bezeichnet einen TTL-Cache Hit des Tools. `false` allein beweist keine neue Messung, insbesondere bei Deduplizierung oder Resource Reads. `delivery` beschreibt die aktuelle Rückgabe und wird nicht in den Messdatensatz geschrieben; beim Resource Read wird es neu als `stored_report` gesetzt. Historische Report-Zeilen behalten ihre bisherigen Felder und erhalten ergänzend Messzeit, Lighthouse-Version, Lab Data und Rückgabeherkunft.

`measurement_at` stammt ausschließlich aus einem gültigen `lighthouseResult.fetchTime` und wird in UTC normalisiert. `analyzed_at` bleibt der Speicher-/Verarbeitungszeitpunkt. Eine fehlende oder ungültige Provider-Messzeit wird niemals durch die aktuelle Uhrzeit ersetzt. Vorhandene ältere JSON-Reports ohne das neue Feld werden mit `measurement_at=null` gelesen; keine Datenumschreibung und keine weitere Datenbankmigration sind erforderlich.

Drei Tool-Aufrufe, die dieselbe Report-ID zurückgeben, sind ein Messlauf. Auch ein Cache-Report kann diesen einen bereits vorhandenen Messlauf repräsentieren; sein erneutes Lesen fügt keinen hinzu. Drei unterschiedliche Report-UUIDs mit derselben Provider-Messzeit belegen ebenfalls keine drei unabhängigen Läufe: Google kann dieselben zugrunde liegenden Daten liefern. `delivery.new_measurement=true` bezeichnet den erfolgreichen frischen Connector-Ablauf, ist aber für sich allein kein Beweis statistischer Unabhängigkeit. Unterschiedliche Provider-Zeitpunkte und Report-IDs sind notwendig; vergleichbare Messbedingungen und Website-Zustände müssen zusätzlich berücksichtigt werden.

Der Prompt fordert bei ausreichendem autorisiertem Budget mindestens **drei vergleichbare, verifizierte Labormessläufe pro Strategie**. Vorhandene zugängliche Reports werden zuerst geprüft. Ein aktueller Messwiederholungs-Satz wird getrennt von historischen Trends betrachtet. URL, Strategie, Provider, bekannte Lighthouse-Version, Messzeitraum und bekannte Website-/Konfigurationsänderungen müssen zueinander passen. Unbekannte Vergleichbarkeit und fehlende Messzeitpunkte werden offengelegt und nicht stillschweigend in eine verifizierte Stichprobe aufgenommen. Bei `include_history=false` erfolgt kein Zugriff auf historische Resources.

Für fehlende Läufe kann der Client gezielt `force_refresh=true` verwenden, soweit erlaubt und budgetiert. Refreshes werden sequenziell ausgeführt: identische parallele Refreshes teilen bewusst einen Lauf. Es gibt keine Erhöhung oder Umgehung der bestehenden Limits. Ein erstmaliger Mobile-/Desktop-Aufruf benötigt zwei Analysen; drei Läufe je Strategie können sechs frische Analysen und mehrere Minutenfenster benötigen. Bei nicht ausreichendem Zeit-/API-Budget, Rate Limit, Quota, Berechtigung oder Vergleichbarkeit muss der Audit stoppen und die tatsächliche verifizierte Anzahl `n` pro Strategie nennen. Ein unbegrenztes Nachfordern von Messungen ist untersagt.

Vor Lab-Statistiken werden Report-IDs und Provider-Messzeitpunkte innerhalb jeder vergleichbaren Gruppe dedupliziert. Der Audit nennt IDs, Zeitpunkte, Cache-/Herkunftsstatus, `n`, Median und Spannweite je verfügbarer numerischer Labormetrik; fehlende Werte werden ausgeschlossen und das jeweilige Metrik-`n` angegeben. Weniger als drei verifizierte Läufe dürfen nicht als stabile Dreier-Baseline dargestellt werden. Kleine Stichproben belegen keine formale statistische Signifikanz. Wiederholt gelieferte aggregierte CrUX-Daten sind keine unabhängigen Labormessungen. Statistik und Tool-Orchestrierung erfolgen durch den MCP-Client; der Server berechnet hier keine automatische Stichprobenstatistik und `prompts/get` führt weiterhin keine Analysen aus.

## Resources, Templates und Prompt

| URI / Template | Inhalt | Zugriff |
| --- | --- | --- |
| `pagespeed://metrics` | Metrik-Erklärung, Interpretation und Grenzen; `text/markdown` | Öffentlich |
| `pagespeed://reports/{report_id}` | Vollständiger gespeicherter Report; `application/json` | Eigentümer |
| `pagespeed://latest/{url_key}/{strategy}` | Letzter nicht abgelaufener Report dieser URL/Strategie | Eigentümer |
| `pagespeed://history/{url_key}/{strategy}` | Höchstens 20 aktuelle Messpunkte mit Scores und Report-Links | Eigentümer |

`url_key` ist der hexadezimale SHA-256-Digest der normalisierten vollständigen URL und wird vom Tool geliefert. Er ist nicht rückwärts auflösbar: Der SQL-Index löst ihn innerhalb des Eigentümers auf. Scheme, Pfad, Slash und Groß-/Kleinschreibung des Pfads bleiben relevant; es gibt keine Zusammenfassung aller URLs einer Domain. WHATWG URL normalisiert Host, IDN, Default-Port und den leeren Pfad zu `/`. Query-Strings und Fragmente sind in v1 ausgeschlossen.

`resources/list` zeigt ausschließlich die statische Dokumentationsresource. `resources/templates/list` zeigt drei Templates, keine Report-Instanzen. `resources/read` führt niemals einen Google-Aufruf aus. Fremde, unbekannte, abgelaufene und ungültige IDs liefern einheitlich `Report unavailable` (`InvalidParams`). Keine globale Report-Suche oder Auflistung.

Prompt: `website_performance_audit`. Argumente sind MCP-kompatible Strings: `url` erforderlich; `strategy=mobile|desktop|both` optional, Default `mobile`; `include_history=true|false` optional, Default `true`; `language` optional, Default `de`. Andere Enum-Werte werden abgewiesen. `prompts/get` bereitet nur Nachrichten vor und greift weder auf Google noch auf Reports zu. Der Client führt anschließend die beschriebenen Tools/Resources aus. Der Prompt verlangt die zehn gewünschten Report-Abschnitte, priorisierte Maßnahmen, getrennte Datenquellen und transparente Datenlücken.

## Persistenz, Migration und Datenschutz

Migration 1 (`src/pagespeed/migrations.ts`) läuft beim ersten Zugriff auf den Service innerhalb einer Transaktion gegen die neue konfigurierte Datenbank. Sie erzeugt ausschließlich:

- `pagespeed_reports`: UUID, Eigentümer-Digest, vollständige normalisierte URL, Domain, URL-Key, Strategie, vier Scores, Provider, Lighthouse-Version, UTC-Zeitstempel sowie den normalisierten JSON-Report mit Lab/Field Data, Opportunities und Diagnostics.
- Indizes für Eigentümer/URL-Key/Strategie/Zeit, Eigentümer/normalisierte URL/Strategie/Zeit und Ablaufzeit.
- `pagespeed_daily_quota` sowie `pagespeed_rate_limits`.
- SQLite `user_version=1`. Höhere Versionen werden abgewiesen; keine destruktiven Migrationen.

SQLite verwendet JSON-Text mit `json_valid` statt PostgreSQL-JSONB. SQL-Abfragen sind parametrisiert. WAL, `synchronous=FULL` und `BEGIN IMMEDIATE` schützen persistente Zähler. Die Datenbankdatei erhält Modus 0600, neu erstellte Verzeichnisse 0700. Dateisystem-/Volume-Zugriff bleibt Aufgabe des Betriebs.

Retention: Default 90 Tage. Abgelaufene Reports sind sofort nicht mehr lesbar, werden beim Service-Start und danach stündlich gelöscht. Bei gestopptem Server läuft keine Bereinigung. `secure_delete` ist aktiviert; WAL-Dateien, Snapshots und Backups benötigen zusätzlich eine eigene Aufbewahrungspolitik. Maximale Reportanzahl begrenzt das Datenwachstum; bei Erreichen wird neue Analyse abgewiesen. Ein Cache Hit erzeugt keinen weiteren historischen Messpunkt.

Gespeichert werden bewusst nur öffentliche Ziel-URL und kompakte normalisierte Messdaten. Keine API-Schlüssel, vollständigen Google-Antworten, Audit-Detailtabellen, Cookies oder Screenshots. Provider-Titel bleiben untrusted Text; bekannte Google-Key-Vorkommen werden zusätzlich redigiert.

## Sicherheit und Zugriffspolitik

HTTP: PageSpeed-Analysen, Force Refresh und dynamische Reports erfordern einen **bei jedem Request validierten** Bearer-Schlüssel aus `API_KEYS`, auch wenn die bisherigen Tools ohne konfigurierte Keys im Dev-Modus offen bleiben. Anonyme Nutzer erhalten neue Discovery, Prompt und Metrik-Dokumentation, aber keine Analysen oder gespeicherten URLs. `force_refresh` ist für authentifizierte Eigentümer erlaubt und unterliegt denselben Limits; es existiert keine zusätzliche Rollenverwaltung.

Besitz wird nicht aus einem mitgeschickten Hash, einer IP oder Session-ID abgeleitet. AsyncLocalStorage transportiert den aktuellen Request-Kontext durch das SDK. Ein anderer API-Key in derselben MCP-Session erhält keinen Zugriff. Alle Nutzer eines gemeinsamen API-Keys teilen bewusst einen Eigentümer; für Mandantentrennung unterschiedliche Keys verwenden. Key-Rotation erzeugt einen neuen Eigentümer und erfordert bei gewünschter Historienübernahme eine gesondert geprüfte Migration. Local stdio verwendet den lokalen Eigentümer `local-stdio`; dieser Modus ist eine vertrauenswürdige lokale Administrationsgrenze und darf nicht als anonymer HTTP-Gateway betrieben werden.

Nur vollständige HTTP(S)-URLs mit Standard-Ports sind erlaubt. Zugangsdaten, alle Query-Strings, Fragmente, Steuerzeichen, Backslashes, localhost-/local-/internal-Namen und private DNS-Antworten werden abgewiesen. IPv4, IPv6, Loopback, unspecified, Link-Local, ULA, Multicast, Azure-Plattformadressen und IPv4-mapped IPv6 werden behandelt. Alle aufgelösten DNS-Adressen müssen zulässig sein. Der bestehende SSRF-Client wurde um Credentials-, Multicast-/Site-Local-Schutz und korrektes IPv6-Bracket-/Normalisierungsverhalten ergänzt.

Der Connector lädt die Zielwebsite **nicht selbst**. Er verbindet sich nur über HTTPS mit dem festen Google-Endpoint, folgt dort keinen Redirects und begrenzt die entpackte Provider-Response auf 8 MiB. Bestehende direkte Website-Checks verwenden weiterhin DNS-Pinning und Redirect-Validierung an jedem Hop. Google führt Ziel-DNS-Auflösung und Ziel-Redirects selbst durch; dessen Netzwerk-Sicherheitsgrenze kann der Connector nicht kontrollieren. Auch scheinbar öffentliche Pfade können vertrauliche Inhalte enthalten: Nutzer dürfen nur für eine öffentliche Google-Analyse geeignete URLs einreichen.

## Cache, Limits und Risiken

| Einstellung | Default | Bedeutung |
| --- | --- | --- |
| `PAGESPEED_ENABLED` | `true` | `false` sperrt neue Analysen; gespeicherte Reports bleiben per ACL lesbar |
| `PAGESPEED_API_KEY` | leer | Google API-Key; ohne Key keine Analyse, auch keine anonymen Google-Aufrufe |
| `PAGESPEED_TIMEOUT_SECONDS` | 120 | Timeout pro API-Versuch, maximal 300; zusätzlich gilt das Gesamtbudget |
| `PAGESPEED_TOTAL_TIMEOUT_SECONDS` | 180 | Gesamtbudget für DNS, API-Versuche und Backoff; maximal 600 |
| `PAGESPEED_CACHE_TTL_SECONDS` | 3600 | Wiederverwendung desselben Eigentümer/URL/Strategie-Reports, maximal 86400 |
| `PAGESPEED_MAX_RETRIES` | 2 | 0–5 zusätzliche Versuche |
| `PAGESPEED_RATE_LIMIT_PER_MINUTE` | 2 | Neue Analysen pro Eigentümer; Cache und Resource Reads verbrauchen kein Connector-Limit |
| `PAGESPEED_REPORT_RETENTION_DAYS` | 90 | 1–365 Tage |
| `PAGESPEED_MAX_CONCURRENT_REQUESTS` | 2 | Laufende Analysen pro Prozess; keine unbeschränkte Warteschlange |
| `PAGESPEED_DAILY_API_BUDGET` | 100 | Globale maximale ausgehende Versuche pro UTC-Tag, einschließlich Retries |
| `PAGESPEED_MAX_REPORTS` | 10000 | Globale maximale gespeicherte Reports |
| `PAGESPEED_STORE_PATH` | `./data/pagespeed.sqlite` | Container: `/app/data/pagespeed.sqlite` |

Positive Ganzzahlkonfigurationen sind begrenzt; ungültige Werte führen zu einem sicheren Konfigurationsfehler. Exponentieller Backoff: 1s, 2s, 4s …; bei 429 wird Retry-After (Sekunden oder HTTP-Datum) berücksichtigt. Mehr als 30s angeforderte Wartezeit wird als Fehler mit Retry-Hinweis zurückgegeben, statt einen langen Request zu halten. 403 wird nicht automatisch wiederholt; der Fehlercode fasst Berechtigungs- und Quota-Ursachen zusammen, ohne Provider-Texte auszugeben. 5xx und Transportfehler sind begrenzt wiederholbar. Identische parallele Requests desselben Eigentümers teilen einen Messpunkt; verschiedene Eigentümer teilen keine Cache-Daten.

Das Tagesbudget zählt konservativ Versuche, nicht von Google bestätigte Abrechnungseinheiten; auch Netzwerkfehler können eine Einheit reservieren. Google-Projektquoten können durch andere Anwendungen schon vorher ausgeschöpft sein. Zwei Strategien bedeuten zwei Analysen; der Default von zwei neuen Analysen pro Minute ermöglicht ein Mobile-/Desktop-Paar, sofern das aktuelle Fenster noch nicht belegt ist. Frühere Aufrufe, reduzierte Limits, Concurrency oder erschöpfte Quota können weiterhin einen Teilvergleich verursachen. Der Prompt verlangt dann einen transparenten Hinweis und das Respektieren von Retry-After. Retries erhöhen Kontingentverbrauch und Gesamtlatenz; das neue Gesamtbudget begrenzt DNS-Prüfung, API-Versuche und Backoff zusammen auf standardmäßig 180 Sekunden. Laufende HTTP-Requests und Backoff werden abgebrochen, nach Ablauf wird kein weiterer API-Versuch reserviert. Der sichere Fehlercode lautet `analysis_deadline_exceeded`. Betriebssystemseitige DNS-Auflösung kann intern noch auslaufen; der Connector wartet nach dem Deadline nicht darauf und startet dafür keinen Google-Aufruf. Synchrone Validierung, SQLite-Zugriffe und Transport benötigen zusätzlich geringe Laufzeitreserve. Ohne Gesamtbudget wären drei volle API-Timeouts plus Backoff über sechs Minuten möglich gewesen. Google-Quoten zusätzlich im Cloud-Projekt begrenzen; keine Kostenfreiheit oder verfügbare Projektquota wird zugesichert. Das Budget darf nicht durch Löschen der Datenbank oder ein flüchtiges Volume zurückgesetzt werden.

## Monitoring und Grafana

Bestehende Events bleiben erhalten. Neu: `connector_called`, `connector_api_success`, `connector_api_error`, `connector_cache_hit`, `connector_cache_miss`, `connector_request_deduplicated`, `connector_rate_limited`, `connector_error`, `connector_storage_error`, `pagespeed_report_created`, `mcp_resource_read`, `mcp_prompt_get`. HTTP `resources/templates/list` wird als `mcp_resource_template_list` klassifiziert. Bestehende allgemeine HTTP-Events für Resource-/Prompt-Methoden laufen parallel weiter.

Connector-Events verwenden `event_type`, `source=mcp`, `connector=google_pagespeed` und `connector_source=google_pagespeed_insights`. `provider` bezeichnet weiterhin den MCP-Client (etwa Anthropic oder mcptry), nicht Google. Vorhandene Session-Client-Informationen werden wiederverwendet; `request_id`, `mcp_session_id`, Report-ID und Laufzeit stehen nur als JSON-Felder. API-Events enthalten gemessene Versuchsdauer und `quota_units=1` als Schätzung. Fehlende Client-Identität bleibt `unknown`. Stdio schreibt Connector-Events nach stderr, HTTP nach stdout.

[LogQL-Abfragen für EYEDIA Connector Intelligence – PageSpeed](pagespeed-logql.md) liefern Calls, Fehler, Cache-Rate, Zeitverteilungen, Strategie-/Provider-Verteilung und Quota-Schätzungen. Keine URL-, Report-ID-, Request-ID-, Session-ID- oder Eigentümer-Labels anlegen. Es wurde kein bestehendes Dashboard verändert und kein Dashboard live installiert. Loki-Ingestion und Panel-Ergebnisse sind **nicht ausgeführt / nicht verifiziert**.

## Validierung und Abnahme

Automatisierte Tests verwenden illustrative Messwerte und gemockte Google-Responses. Der HTTP-Test startet einen lokalen Server mit temporärer SQLite-Datenbank und vorbereiteten Reports; er verbraucht keine Google-Quota. Der MCP-InMemory-Test prüft SDK-Handshake einschließlich Initialized-Notification, bestehende Tool-Discovery, neues Tool samt Output-Schema/Link, Resource-Templates, Report-/Latest-/History-Reads, Eigentümertrennung und Prompt ohne zusätzliche Analyse.

Connector-/Security-Tests prüfen beide Strategien, alle Kategorien, fehlende Field Data, getrennte Scopes, gemessene Null vs. fehlend, Score-Normalisierung, alte/neue Audit-IDs, Savings, fehlerhafte Responses, fehlenden Key, Timeouts/Transportfehler, 403/429/500, Retry-After, begrenzte Retries, Key-Redaction, URL-Schemata, Credentials, private IPv4/IPv6-/Metadata-Ziele und gemischte DNS-Antworten. Service-Tests prüfen Cache Hit/Miss, Request-Deduplizierung, Cache-Ablauf, Force-Refresh-Limits, Owner-/Strategietrennung, Concurrency, begrenzte Historie, persistente Reports und Rate-/Quota-Zähler nach Wiederöffnung sowie Retention.

Der echte HTTP-Test prüft Bearer-Validierung mit wechselndem Eigentümer und anonymem Request innerhalb derselben Session, Cache-Nutzung, Resource-ACL, unerlaubten Force Refresh, Template-/Prompt-Aufrufe und unveränderte A2A-Skill-Discovery. Er prüft keine produktive A2A-Website-Analyse; bestehende SSRF-/Monitoring-Regressionstests laufen weiterhin.

Ausgeführte Prüfungen und abschließende Testanzahl werden vor Abschluss dieser Änderung im Abschnitt „Ergebnis“ unten festgehalten. Neue Regressionstests prüfen die Unterscheidung von frischem Lauf, Cache, Deduplizierung und Resource Read; drei Cache-Rückgaben zählen einmal, drei sequenzielle Refreshes bewahren separate IDs/Provider-Zeitpunkte, und unterschiedliche UUIDs können denselben Provider-Zeitpunkt enthalten. Der MCP-Test prüft die verbindliche Zählregel im Prompt und fehlende Provider-Zeitpunkte bleiben unbekannt. Weitere Regressionstests prüfen das Gesamtdeadline während DNS, HTTP und Retry-After sowie ein erlaubtes Mobile-/Desktop-Paar mit begrenztem drittem Request. Nicht ausgeführt: echter Google-Smoke-Test, produktiver MCP-/A2A-E2E-Test, Container-Build/-Start, Multi-Replica-Test, Lasttest, echte Grafana-/Loki-Ingestion. Keine Aussagen über erfolgreiche produktive Integration.

## Deployment und Rollback

1. Änderungen prüfen; Node >=22.13, einen Prozess/eine Replica, sicheres persistentes Volume und genügend Speicher bereitstellen. Keine Produktionsdatenbank als `PAGESPEED_STORE_PATH` verwenden.
2. Google PSI API im vorgesehenen Projekt aktivieren, geeigneten Key mit API-/Serverbeschränkung als Secret setzen. Bestehende `API_KEYS` weiterverwenden, getrennte Mandanten mit getrennten Schlüsseln betreiben.
3. `.env.example` in sichere Umgebungsverwaltung übernehmen. Node lädt `.env` nicht automatisch durch `npm start`; beispielsweise lokal `node --env-file=.env --import tsx/esm src/index.ts` verwenden. Secrets nicht in Git, Screenshots oder Shell-History schreiben.
4. `npm ci`, `npm run typecheck`, `npm test -- --silent`, `npm run build` lokal/CI ausführen. Docker optional bauen; das ist hier nicht ausgeführt.
5. Nach ausdrücklicher Deployment-Freigabe genau eine Replica mit persistentem `/app/data` starten, etwa mit den folgenden Befehlen. Diese Befehle wurden nicht gegen Production ausgeführt.

```sh
docker build -t eyedia-mcp:pagespeed-v1 .
docker volume create eyedia-pagespeed-data
docker run --name eyedia-mcp-pagespeed -p 3000:3000 \
  --env-file .env \
  -v eyedia-pagespeed-data:/app/data \
  eyedia-mcp:pagespeed-v1
```

Die additive Migration wird beim ersten Service-Zugriff angewandt. Discovery funktioniert auch ohne Google-Key. Initiale Fehler und Dateiberechtigungen im Staging prüfen; erst danach einen echten Google-Smoke-Test mit eigener Freigabe und geeignetem Key ausführen. Registry-Metadaten bei tatsächlicher Veröffentlichung separat aktualisieren.

Rollback: `PAGESPEED_ENABLED=false` sperrt neue Analysen sofort nach Neustart; vorhandene Reports bleiben zugriffsgeschützt lesbar. Für vollständigen Code-Rollback das vorherige Image mit unveränderter bestehender Konfiguration starten. Das neue Datenvolume aufbewahren und nicht löschen; der alte Code verwendet es nicht. Keine Down-Migration nötig. Vor Datenbank-/Volume-Backups den Dienst geordnet stoppen und die gesamte Datenbank einschließlich vorhandener WAL-Dateien konsistent sichern, oder ein geprüftes SQLite-Backup-Verfahren verwenden. Bei späterer Wiederherstellung Budget-Zähler auf Aktualität prüfen.

## Abgestimmte Timeouts für Caddy und MCP-Clients

Der Connector hat zwei Grenzen: 120 Sekunden pro Google-Versuch und 180 Sekunden für die gesamte Analyse. Zwei Retries sind ein Maximum, keine Zusage, dass drei volle 120-Sekunden-Versuche laufen. Nach Ende des Gesamtbudgets wird keine weitere Analyse fortgesetzt. Caddy und der konkrete MCP-Client benötigen bei diesen Defaults mindestens 210 Sekunden Reserve pro Tool-Aufruf. Ein kombinierter sequenzieller Audit kann zwei solche Aufrufe enthalten; ein separater Client-Workflow-Timeout muss entsprechend größer sein. Beim Parallelaufruf greift zusätzlich die globale Concurrency von zwei.

Geprüfte [Caddy-Transportparameter](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy): `response_header_timeout` begrenzt das Warten auf Response-Header, `read_timeout` das Warten auf weitere Daten vom Upstream. Diese Parameter ersetzen kein Gesamtbudget. Folgendes ist ein zu prüfendes Beispiel für einen auf demselben Host veröffentlichten Docker-Port; bestehende Caddy-Konfiguration und andere Routen nicht ungeprüft überschreiben:

```caddyfile
mcp.eyedia.de {
  @mcp_post {
    method POST
    path /mcp
  }
  handle @mcp_post {
    reverse_proxy 127.0.0.1:3000 {
      transport http {
        dial_timeout 5s
        response_header_timeout 210s
        read_timeout 210s
      }
    }
  }
  handle {
    reverse_proxy 127.0.0.1:3000
  }
}
```

Die Timeout-Regeln gelten hier ausschließlich für MCP-POSTs. Bestehende langlebige GET/SSE-Verbindungen bleiben im Fallback. Caddy in einem eigenen Container braucht stattdessen eine passende interne Netzwerkadresse. Weitere Proxies, Load Balancer und globale Server-Timeouts dürfen den Request nicht früher beenden. Caddy-Validierung und Live-Verhalten sind hier nicht ausgeführt.

Im vorhandenen TypeScript MCP SDK lassen sich Request-Timeouts pro Aufruf setzen (Signatur lokal in `client/index.d.ts` und `shared/protocol.d.ts` geprüft):

```typescript
await client.callTool(
  { name: "check_website_performance", arguments: { url: "https://eyedia.de", strategy: "mobile" } },
  undefined,
  { timeout: 210_000, maxTotalTimeout: 210_000, resetTimeoutOnProgress: false },
);
```

Das Beispiel verändert keine Claude-Desktop-Einstellungen. Ob und wie ein konkreter Client sein Timeout anpassen lässt, muss vor dem Deployment geprüft werden; der Server kann das Client-Timeout nicht erhöhen. Unterstützt ein Client höchstens 60 Sekunden, muss das Connector-Gesamtbudget kleiner sein, etwa 45 Sekunden mit 30 Sekunden pro Versuch. Längere Messungen schlagen dann kontrolliert fehl. Ein Timeout garantiert nicht, dass Google einen bereits erhaltenen Auftrag ebenfalls beendet; dessen Quota kann bereits verbraucht sein.

## Dauerhaftes Volume und Container-Neuerstellung

Die Compose-Vorlage `compose.pagespeed.yaml` verwendet `eyedia-pagespeed-data` als externes Volume und setzt den DB-Pfad explizit auf `/app/data/pagespeed.sqlite`, unabhängig vom relativen Pfad in `.env`. Der feste externe Name ist nicht vom Compose-Projektnamen abhängig. Laut [Docker-Dokumentation](https://docs.docker.com/reference/compose-file/volumes/) wird ein fehlendes externes Volume nicht automatisch angelegt; der Start wird stattdessen abgewiesen. Das verhindert einen stillen Wechsel auf ein frisches Volume. Eine versehentliche manuelle Löschung oder ein Wechsel des Docker-Hosts wird dadurch nicht verhindert; konsistente Backups bleiben erforderlich.

Nach Deployment-Freigabe einmalig das Volume anlegen und anschließend immer dieselbe Vorlage verwenden:

```sh
docker volume create eyedia-pagespeed-data
docker compose -f compose.pagespeed.yaml up -d --build
```

Kein Start dieser Befehle wurde hier ausgeführt. Eine reine Syntax-/Modellprüfung ohne Lesen der Secret-Datei ist möglich:

```sh
docker compose -f compose.pagespeed.yaml config --no-env-resolution --quiet
```

Die Dockerfile-Anweisung `VOLUME` allein genügt nicht für verlässliche Container-Neuerstellung: Ohne explizites Mount kann ein neues anonymes Volume verwendet werden. Das gesamte Verzeichnis mounten, damit Datenbank, WAL und SHM zusammenbleiben. Gleichbleibende `API_KEYS` sind ebenfalls nötig, um vorhandene Reports ihrem Eigentümer zuzuordnen. Kein `docker volume rm`, Volume-Pruning oder Wechsel auf einen anderen Datenträger beim regulären Update.

Manuelle Staging-Abnahme, noch nicht ausgeführt:

1. Einen gemockten oder ausdrücklich freigegebenen echten Report erzeugen; UUID, History und aktuelle Tagesquota notieren.
2. Mit `docker inspect` verifizieren, dass `/app/data` das Volume `eyedia-pagespeed-data` verwendet.
3. `docker compose -f compose.pagespeed.yaml restart` ausführen und Report/History mit demselben API-Key erneut lesen. Reads dürfen keine API-Aufrufe erzeugen; Quota-Zähler müssen im selben UTC-Tag erhalten bleiben.
4. `docker compose -f compose.pagespeed.yaml up -d --force-recreate` ausführen und dieselben Prüfungen wiederholen. Innerhalb des Minutenfensters muss auch der Rate-Limit-Zähler erhalten bleiben. Die SQLite-Zähler direkt lesend prüfen, ohne neue API-Aufrufe auszulösen.
5. Kontrollieren, dass vor und nach beiden Vorgängen dieselbe Mount-Quelle verwendet wird. Backup und Restore in einem separaten Staging-Volume prüfen.

Ein Wiederöffnungs-Test derselben SQLite-Datei für Reports, Rate Limits und Tagesbudget besteht bereits; er ersetzt keine reale Docker-Neuerstellungsprüfung.

## Manuelle MCP-Testbefehle

Nur gegen den lokalen/Staging-Server ausführen. Ein `tools/call` ohne Cache verbraucht Google-Quota und setzt eine gesonderte Smoke-Test-Freigabe voraus. `EYEDIA_BEARER` über die sichere lokale Umgebung setzen. Antworten können SSE sein; daher `-N`. Der Platzhalter für die Session-ID stammt aus dem Initialize-Response-Header, nicht aus einer erfundenen ID.

```sh
curl -i -N http://localhost:3000/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $EYEDIA_BEARER" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"manual-test","version":"1"}}}'

# EYEDIA_SESSION auf den erhaltenen mcp-session-id Header setzen.
curl -N http://localhost:3000/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $EYEDIA_BEARER" -H "Mcp-Session-Id: $EYEDIA_SESSION" \
  -d '{"jsonrpc":"2.0","method":"notifications/initialized"}'

curl -N http://localhost:3000/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $EYEDIA_BEARER" -H "Mcp-Session-Id: $EYEDIA_SESSION" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

Für die folgenden Requests dieselben Header verwenden:

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"check_website_performance","arguments":{"url":"https://eyedia.de","strategy":"mobile","force_refresh":false}}}
{"jsonrpc":"2.0","id":4,"method":"resources/list"}
{"jsonrpc":"2.0","id":5,"method":"resources/templates/list"}
{"jsonrpc":"2.0","id":6,"method":"resources/read","params":{"uri":"pagespeed://metrics"}}
{"jsonrpc":"2.0","id":7,"method":"resources/read","params":{"uri":"pagespeed://reports/REPORT_UUID_AUS_TOOL_RESPONSE"}}
{"jsonrpc":"2.0","id":8,"method":"resources/read","params":{"uri":"pagespeed://latest/URL_KEY_AUS_TOOL_RESPONSE/mobile"}}
{"jsonrpc":"2.0","id":9,"method":"resources/read","params":{"uri":"pagespeed://history/URL_KEY_AUS_TOOL_RESPONSE/mobile"}}
{"jsonrpc":"2.0","id":10,"method":"prompts/list"}
{"jsonrpc":"2.0","id":11,"method":"prompts/get","params":{"name":"website_performance_audit","arguments":{"url":"https://eyedia.de","strategy":"both","include_history":"true","language":"de"}}}
```

Resource-/Prompt-Aufrufe dürfen keine neuen `connector_api_*`-Events erzeugen. Einen bekannten Report mit anderem oder fehlendem Bearer-Key abrufen und generischen Zugriffsausschluss prüfen. Bei wiederholten Tests bestehende HTTP-Limits berücksichtigen.

## Beispiele für Claude Desktop

Voraussetzung nach Deployment: MCP-Verbindung mit persönlichem Bearer-Key; Google-Key bleibt ausschließlich serverseitig.

- „Analysiere die mobile Performance von https://eyedia.de mit dem EYEDIA MCP Server.“
- „Vergleiche die mobile und Desktop-Performance von eyedia.de und identifiziere die größten Unterschiede.“
- „Vergleiche die aktuellen Performance-Ergebnisse von eyedia.de mit den bisher gespeicherten Reports.“
- „Verwende den EYEDIA Website Performance Audit Prompt und erstelle einen priorisierten Optimierungsplan für eyedia.de.“

Der Assistent soll fehlendes Scheme zu `https://` ergänzen, historische Daten nur bei Zugriff verwenden und bei belegtem Minutenfenster das konfigurierte Rate Limit respektieren. Der Default lässt zwei frische Strategie-Tests pro Minute zu.

## Ergebnis

Abschließend ausgeführt:

| Prüfung | Ergebnis |
| --- | --- |
| `npm run typecheck` | Erfolgreich |
| `npm test -- --silent` | **144 Tests in 7 Dateien erfolgreich** |
| `npm run build` | Erfolgreich |
| `git diff --check` | Erfolgreich |
| `docker compose -f compose.pagespeed.yaml config --no-env-resolution --quiet` | Erfolgreich; kein Containerstart, keine Secret-Datei gelesen |

Der Testlauf erfolgte lokal am 9. Dezember 2026 unter Node 24.15.0. Der erste HTTP-Testversuch in der Sandbox wurde durch `EPERM` für localhost blockiert. Der vollständige Testlauf wurde anschließend mit Freigabe außerhalb dieser Sandbox auf demselben lokalen Rechner ausgeführt. Alle Google-Antworten waren gemockt; der HTTP-Prozesstest verwendete vorbereitete Cache-Reports. Temporäre Testdatenbanken wurden anschließend entfernt. Der MCP-Protokolltest verwendet den echten Connector mit gemockter HTTP-Grenze und prüft dadurch auch Normalisierung und Speicherung im vollständigen Tool-Ablauf.

Die minimale Node-Version 22.13 wurde nicht separat ausgeführt. Docker-Build/-Start, echte Google-Aufrufe, produktive MCP-/A2A-Analysen, Live-Monitoring, Last- und Multi-Replica-Tests sind **nicht ausgeführt**. Production wurde nicht verändert. Bestehende MCP-Tool-Schemas und A2A-Skills bleiben erhalten; die Regressionstests und A2A-Skill-Discovery sind erfolgreich geprüft.
