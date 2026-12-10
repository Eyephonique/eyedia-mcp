# EYEDIA Website MCP – Distributed Request Correlation

Implementiert und lokal/containerisiert validiert am **10.12.2026**. Der Server unterstützt jetzt sichere W3C-v00-Korrelation für HTTP, MCP stdio, A2A, Website-Fetches und PageSpeed einschließlich Cache, Quoten und SQLite. Die ursprünglichen **192 Regressionstests bleiben erhalten**; zusammen mit **37 neuen Prüfungen bestehen 229/229 Tests lokal und im Linux-Builder**.

Die validierte reduzierte Container-Runtime, das Dockerfile, package.json und package-lock.json bleiben unverändert. Kein Commit, Push, Production Deployment oder kostenpflichtiger Provider-Aufruf. Die Gateway-Implementierung und eyedia-skills wurden nicht verändert. **Der echte gemeinsame Gateway-E2E-Nachweis steht weiterhin aus**; geprüft wurde ein synthetischer, dedizierter Gateway-Principal.

## 1. Referenz und Bestandsanalyse

Der Arbeitsbaum war zu Beginn bereits umfangreich geändert und enthielt unversionierte Hardening-, PageSpeed-, Test- und Dokumentationsdateien. Es wurde nichts zurückgesetzt. [baseline.json](baseline.json) enthält Git-Status, Versionsreferenzen und die SHA-256-Werte der untersuchten Dateien. Unter [baseline-source](baseline-source) ist der tatsächliche Stand dieser Integrationsdateien vor den Änderungen gesichert, einschließlich Dockerfile und Manifeste. Die `src-*.diff`-Dateien und [.env.example.diff](.env.example.diff) vergleichen gezielt gegen diesen Arbeitsstand, nicht gegen einen älteren Git-Commit.

Tatsächlich verifiziert:

| Komponente | Version / Nachweis |
| --- | --- |
| Lokales Node | **24.15.0**; abweichend von der als Runtime genannten Version |
| Container-Node | **24.24.0**; `process.version` und `process.versions` im finalen Image |
| Installiertes MCP SDK | **1.32.2**, gelesen aus dem installierten Paket |
| SDK-Protokoll / Handshake | **2025-11-25**; tatsächliche Header und bestehende MCP-Events |
| Anwendung / service_version | **1.2.1**, aus dem mitgebauten package.json |
| Ausgangstests | **192/192**, 12 Dateien; [Baseline-Testprotokoll](baseline-tests.log) |

Die Referenz `eyedia-mcp:vulnerability-remediated-20261209` blieb erhalten. Ihre [Image-Metadaten](image-before.json) und der frühere [Security-Abschlussbericht](../../security/remediation-2026-12-09/README.md) bleiben eigenständige Nachweise.

Integrationspunkte:

| Bereich | Bestand und Integration |
| --- | --- |
| src/index.ts / Express | JSON-Parser mit 100-KiB-Limit, Auth und Rate Limits; Trace-Middleware jetzt vor dem Parser, damit auch Parser-/Authfehler einen neuen Kontext erhalten |
| MCP Streamable HTTP | Sessions speichern Transport und Server; Korrelation wird pro HTTP-Request und pro SDK-Nachricht neu gebunden, nie in der Session gespeichert |
| MCP stdio | Eine langlebige Verbindung; jeder eingehende Request erhält einen eigenen lokalen Root-Span |
| A2A | Bestehende Methoden SendMessage, GetTask, CancelTask; dieselben drei Website-Skills, kein neuer PageSpeed-Skill |
| Monitoring | Bestehende Agent-Intelligence-Events, event_id, Kategorien und Schema 1.3 bleiben erhalten; additive Trace-Felder und zwei zusätzliche Eventtypen |
| PageSpeed | Vorhandene separate AccessContext-ALS mit owner/requestId/sessionId; Trace-ALS enthält keine Owner- oder Authdaten |
| Website Fetch / SSRF | Unveränderte DNS/IP-Prüfung, Pinning, Redirect-Revalidierung, TLS, Größen- und Zeitlimits; lokale Mess-Spans ergänzen diese Operationen |
| SQLite | Synchrones ReportRepository, WAL und bestehende Transaktionen; Mess-Spans an Read/History/Write/Reserve/Quota, kein Schema- oder URI-Wechsel |
| Nebenläufigkeit | PageSpeed-Deduplication-Promises behalten den ausführenden Kontext; jeder wartende Request besitzt seine eigene Fortsetzung |
| Hintergrundarbeit | Stundenbereinigung verlässt Trace- und AccessContext-ALS bereits beim Anlegen des Timers und startet bei jedem Lauf einen neuen internen Root-Span |

Es gibt im Bestand keine externe A2A-Clientimplementierung und keinen internen HTTP-Upstream, der Trace-Header benötigt. Es wurde dafür kein neuer Netzwerkclient eingeführt.

## 2. Architektur und Datenfluss

```mermaid
flowchart TD
  HTTP[Öffentlicher HTTP-Request] --> B[Trust Boundary + v00-Prüfung]
  GW[Dedizierter autorisierter Gateway-Principal] --> B
  B --> H[Frischer lokaler HTTP-Span in Trace-ALS]
  H --> A[Bestehende Auth / Rate Limits]
  A --> MCP[Öffentlicher SDK-Transport-Decorator]
  A --> A2A[A2A-Methodenspan]
  STDIO[Lokale stdio-Nachricht] --> S[Neuer lokaler Root-Span je Nachricht]
  S --> MCP
  MCP --> OP[MCP-Methodenspan / Website- oder PageSpeed-Operation]
  A2A --> OP
  OP --> DB[Report / Cache / SQLite / Quoten]
  OP --> OUT[Lokale Fetch-, DNS-, API- und Backoff-Spans]
  OUT --> EXT[Externe Website oder Google: keine Trace-Header]
  TIMER[Abgekoppelter Bereinigungstimer] --> BG[Eigener interner Root-Span]
```

[trace.ts](../../../src/trace.ts) verwendet ausschließlich Node-Bordmittel. Es kapselt Validierung, kryptografische ID-Erzeugung, unveränderliche Context-Objekte, AsyncLocalStorage, Child-Spans, Hintergrund-Traces und begrenzte strukturierte Completion-Events. Express und das SDK sind nur in den getrennten Adaptern [trace-http.ts](../../../src/trace-http.ts) und [trace-transport.ts](../../../src/trace-transport.ts) nötig.

`AsyncLocalStorage.run` bindet einen unveränderlichen Kontext an die jeweilige asynchrone Kette und stellt den Aufruferkontext nach Rückkehr wieder her. Promises und verschachtelte Operationen behalten ihren jeweiligen Kontext. Es gibt kein globales veränderliches „aktueller Request“-Objekt und keine Trace-ID in Session-, Task- oder Reportdaten. Der zweite ALS-Speicher im Transport enthält ausschließlich einen request-lokalen Abschluss-Callback, keinen sessionweiten Request-ID→Trace-Speicher.

## 3. Traceparent-Profil und Trust Boundaries

Referenz: [W3C Trace Context](https://www.w3.org/TR/trace-context/). Dieses Projekt implementiert ein bewusst begrenztes **Version-00-Profil**, keinen allgemeinen Tracing-Exporter:

- Akzeptiert wird exakt `00-<32 lowercase hex>-<16 lowercase hex>-<2 lowercase hex>`, insgesamt 55 Zeichen.
- Trace-ID: 128 Bit; Span-ID: 64 Bit; neue Werte aus `crypto.randomBytes`, All-zero-Ergebnisse werden neu erzeugt.
- Null-IDs, Großbuchstaben, falsche Trennzeichen, zusätzliche Daten, Listen/Arrays und überlange Werte werden verworfen.
- Doppelte Header werden über die unveränderten Node-`rawHeaders` erkannt, einschließlich unterschiedlicher Schreibweise des Namens. Bereits zusammengeführte Kommalisten sind ebenfalls ungültig.
- Unbekannte Versionen und `ff` werden nicht interpretiert; der Request erhält einen neuen lokalen Trace. Fehlerhafte Telemetrie verändert den fachlichen Request nicht.
- Das Sampled-Bit wird beim Parsen per Bitmaske verstanden. Lokale ausgehende Kontexte setzen immer `00`: externe Sampling-/Reservierungsbits ändern weder Eventmenge noch Auth, Quoten oder Provider-Aufrufe.
- Ohne vertrauenswürdigen Kontext entstehen eine neue Trace-ID und eine neue Span-ID. Mit autorisiertem gültigem Kontext werden nur die Trace-ID und der Remote-Parent übernommen; die eigene Span-ID ist immer neu.

Trace-IDs enthalten weder Credentials noch Tenant-/Owner-/Personeninformationen. Eingehende IDs sind nie Authentifizierungs-, Autorisierungs-, Cache-, Quoten- oder Eigentümerschlüssel.

| Eingang | Verhalten |
| --- | --- |
| Direkter öffentlicher MCP-Request | Neue lokale Trace-ID, auch bei syntaktisch gültigem traceparent |
| Normaler authentifizierter API-Client | Ebenfalls neue Trace-ID; eine beliebige gültige API-Berechtigung ist keine Gateway-Rolle |
| Explizit konfigurierter Gateway-Principal | Gültige bestehende Bearer-Berechtigung **und** serverseitig zugeordneter vollständiger SHA-256-Key-Digest erforderlich |
| A2A | Dieselbe HTTP-Trust-Boundary; Standard ist ein neuer Trace, Gateway-Fortsetzung nur mit derselben dedizierten Berechtigung |
| Lokales stdio | Neue lokale Trace-ID pro Nachricht; keine Übernahme aus `_meta`, Tool-Argumenten oder Sessionzustand |
| Interne Stundenbereinigung | Neuer eigener interner Trace, unabhängig vom initialisierenden Request |

`TRACE_GATEWAY_KEY_SHA256` ist standardmäßig leer. Ein fehlender oder fehlerhafter Digest deaktiviert die Übernahme. Der zugehörige Bearer-Schlüssel muss gleichzeitig in `API_KEYS` autorisiert sein. Der Verifier prüft das tatsächliche Secret gegen die bestehende Key-Menge und den konfigurierten Digest; User-Agent, x-eyedia-gateway, traceparent, ein selbst behaupteter Clientname oder Proxy-Header sind kein Identitätsnachweis. Doppelte Authorization-Header erlauben keine Trace-Übernahme. Die bestehende Endpoint-Autorisierung bleibt davon vollständig getrennt und läuft unverändert weiter.

Das ist eine **Credential-basierte Gateway-Rolle**, kein Nachweis der physischen Herkunft eines Prozesses. Jeder Besitzer dieses dedizierten Secrets kann als dieser Principal auftreten. Ein normales Client-Secret darf deshalb nicht als Gateway-Secret wiederverwendet werden. Es wurde keine produktive Vertrauenszuordnung eingerichtet.

## 4. Lebenszyklus, Isolation und unterstützte Schnittstellen

Der SDK-Adapter implementiert die öffentliche `Transport`-Schnittstelle mit `start`, `send`, `close`, `onmessage`, `onerror`, `onclose`, sessionId und optional setProtocolVersion. Er greift weder auf `_onrequest` noch auf private Handler-Maps oder interne Web-Transportfelder zu. JSON-RPC-Messages und Tool-Schemas werden unverändert weitergereicht.

Erfasst werden initialize, tools/list, tools/call, resources/list, resources/read, resources/templates/list, prompts/list und prompts/get sowie ping und die tatsächlich vorhandenen Lifecycle-Notifications. Der bestehende stateless-tools/list-Shortcut läuft ohne SDK-Nachrichtenpfad und wird vom HTTP-Root und dem bestehenden mcp_tools_list-Event erfasst. Unbekannte Methodennamen werden für neue Trace-Operationen auf eine feste Kategorie abgebildet; beliebige Nutzereingaben werden nicht zu neuen Operationsnamen.

MCP-Nachrichten werden am Empfang in ihren Kontext gesetzt; die Promise-Kette des SDK und das Antwort-`send` bleiben darin. Ein Antwortfehler bzw. Tool-isError beendet den Methodenspan als failure. Cancellation und Transport-Close schließen offene Messungen ab. Eine entkoppelte, unref'ed Beobachtungsfrist von **15 Minuten** begrenzt offene Transport-Metadaten; sie ändert keine fachlichen Deadlines und bricht keine Anwendungsvorgänge ab. Sie liegt über dem maximal konfigurierbaren PageSpeed-Gesamtbudget von zehn Minuten. Ein späterer Abschluss erzeugt kein zweites Completion-Event.

HTTP-Roots schließen bei finish bzw. vorzeitigem close. Healthchecks erhalten einen lokalen Kontext/Response-Header, erzeugen aber keine zusätzlichen Trace-Events. Fehler werden ohne Fehlermeldung/Stack/Payload im Trace-Event klassifiziert. Ein nicht abbrechbarer DNS-/Promise-Untervorgang kann nach einer fachlichen Deadline noch zu Ende laufen; seine Fortsetzung behält den ursprünglichen Kontext und erhält niemals den Kontext eines späteren Requests. Es wird kein globales ALS-disable zum „Aufräumen“ verwendet.

Transport-Status, RPC-Status und fachliche Prüfergebnisse sind unterschiedliche Ebenen: Ein erfolgreicher HTTP-200-Tool-Aufruf darf beispielsweise einen blockierten SSRF-Fetch als „unreachable“ melden. Der Fetch-Span ist dann failure, während HTTP und Tool-Semantik wie bisher erfolgreich abgeschlossen sind. Bestehende HTTP-Monitoring-Kategorien werden nicht nachträglich umdefiniert.

## 5. Outbound Requests, PageSpeed und Persistenz

Für beliebige Websites entstehen `website.check_*`, `website.fetch` und `website.dns`. Fetch-Optionen, DNS-Pinning, TLS-Prüfung, manuelle Redirects mit erneuter Validierung und Limits bleiben erhalten. **Es wird kein traceparent, tracestate oder baggage an Websites angehängt.**

Für PageSpeed entstehen `pagespeed.analyze`, `pagespeed.dns`, `pagespeed.api` pro tatsächlichem Versuch und separat `pagespeed.backoff`. API-Spans umfassen den Versuch einschließlich Body/Normalisierung; Backoff liegt außerhalb der API-Messdauer. Google erhält weiterhin ausschließlich die bisherigen Provider-Header, insbesondere X-Goog-Api-Key. API-Key und vollständige Ziel-/Google-URLs werden nicht geloggt. DNS-Validierung wird weiterhin vom bestehenden Gesamtbudget umfasst.

Report-Spans: `report.history`, `report.read`, `report.write`, `report.reserve`, `report.quota`; Stundenbereinigung als eigener Root `report.cleanup`. Cache-HIT-/MISS-, API-, Deduplication-, Rate-Limit- und Report-Created-Events behalten ihre Kategorien und erhalten den gerade aktiven Kontext.

Mobile und Desktop können parallel mit getrennten IDs laufen. Bei identischen in-flight-Anfragen gehört die Provider-Arbeit zum ersten Request. Ein wartender Request erhält seinen eigenen Deduplication-Event und seine eigene Fortsetzung; er übernimmt nicht den Trace des gemeinsam verwendeten Promise-Ergebnisses. Spätere Cache- und Resource-Abrufe haben ebenfalls einen eigenen Kontext.

Trace-Daten werden **nicht** in Report-JSON, SQLite-Spalten, Report-IDs oder Resource-URIs gespeichert. DB-Schema, Owner-Isolation, Quoten, Rate Limits und Report-/Cache-Verträge bleiben erhalten. Die bestehenden Sicherheitsmechanismen werden weder durch Trace-IDs noch durch Flags beeinflusst.

Es gibt derzeit keine internen autorisierten HTTP-Upstreams, daher existiert kein automatisches Forwarding. Für einen zukünftigen internen Upstream müsste der jeweilige Client am festen, autorisierten Ziel explizit einen aus dem aktiven Child-Span serialisierten Header setzen und Redirects zu anderen Origins ausschließen. Es gibt keinen universellen Fetch-Interceptor und keine global gepatchte HTTP-Bibliothek.

## 6. Tatsächliche Header und strukturierte Events

Die [Container-Captures](container-correlation.json) enthalten tatsächliche Request-/Response-Header des lokalen Probes. Authorization-Werte sind darin ersetzt; baggage/tracestate werden nur als verworfen markiert.

| Header | Umgang |
| --- | --- |
| traceparent eingehend | Rohduplikate zählen; genau einen gültigen v00-Wert nur vom autorisierten Gateway übernehmen |
| Authorization | Credential-Prüfung; **kein Secret im Log oder Header-Capture** |
| tracestate, baggage | Nicht geparst, nicht übernommen und nicht weitergeleitet |
| mcp-session-id | Bestehendes SDK-/Sessionrouting; kein Trace- oder Owner-Beweis |
| mcp-protocol-version | Bestehende SDK-Protokollprüfung; im Capture wird 2025-11-25 sichtbar |
| Accept, Content-Type | Unveränderte SDK-/Express-Verarbeitung, inklusive SSE und JSON |
| traceparent in der Antwort | Neuer lokaler HTTP-Span als additive Diagnose-Header-Erweiterung; keine Tool- oder JSON-RPC-Payloadänderung |
| X-Goog-Api-Key ausgehend | Unveränderter Provider-Header; Tests beobachten ihn mit synthetischem Wert und prüfen die Abwesenheit sämtlicher Trace-Header |

Bestehende Agent-Intelligence-Events behalten event_id, source, provider, Kategorien, Sessioninformationen, bekannte Clientzuordnung und Schema-Version **1.3**. Additiv kommen service, service_version, trace_id, span_id, parent_span_id, request_id, operation und transport hinzu. Neue feste Eventtypen sind `trace_request` und `trace_span`. Bestehende Connector-Events erhalten eine erlaubte, begrenzte Feldmenge; Owner, Authorization, URLs, vollständige Argumente, Provider-Antworten oder beliebige zusätzliche Felder werden nicht übernommen. Instantane Connector-Ereignisse erhalten duration_ms=0, gemessene Spans eine monotone Laufzeit. Bestehende gemessene API-Dauern bleiben erhalten.

Ein Span erzeugt höchstens einen Abschlussdatensatz, keine Start-/Polling-/Body-Events. Vorhandene Agent-Intelligence-Events bleiben zusätzliche Ereignisse desselben fachlichen Spans mit eigener event_id; beim Rekonstruieren nach `(trace_id, span_id)` gruppieren, nicht jede Eventzeile als eigenen Span zählen. JSON-Zeilen sind auf 4096 Zeichen begrenzt, und Logging-Ausfälle dürfen die neuen Messungen nicht in Protokollfehler verwandeln. In stdio gehen sämtliche neuen Trace-/Connector-Logs auf **stderr**, nicht auf das JSON-RPC-stdout.

Es wurde keine Loki-/Alloy-/Grafana-Konfiguration im Repository gefunden. Die Anwendung erzeugt JSON-Felder und keine Ingestion-Labels. Der Collector muss IDs als Felder belassen; trace_id, span_id, request_id, event_id, Session-/Report-/Owner-IDs dürfen **nicht als indexierte Labels** konfiguriert werden. Bestehende Dashboards wurden nicht verändert oder live validiert. Abfragen sollten bei ihren bisherigen Eventkategorien bleiben; neue Trace-Events nicht pauschal als Tool- oder Provider-Aufrufe mitzählen.

## 7. Vollständiges tatsächlich aufgezeichnetes Trace-Beispiel

[example-trace.json](example-trace.json) enthält alle sechs strukturierten Datensätze eines Container-Requests: Gateway → HTTP → MCP → Website-Analyse → Fetch → DNS. Der synthetische Loopback-Zugriff wird vom bestehenden SSRF-Schutz blockiert; es gibt keine externe Anfrage.

```text
trace_id: 4bf92f3577b34da6a3ce929d0e0e4736
request_id: d5f55b8c-587c-44b5-a1b1-14a6eaa48244
Eingehend: 00-4bf92f3577b34da6a3ce929d0e0e4736-f9309c2d2146f4bc-01
Antwort:   00-4bf92f3577b34da6a3ce929d0e0e4736-c7171a3f78604ee7-00

Gateway-Parent f9309c2d2146f4bc
  HTTP c7171a3f78604ee7
    MCP tools/call 57acd1b0054b8379
      website.check_llms_txt 551054155ec03220
        website.fetch 5bea0136a8c7adeb
          website.dns b4e369f2ccb829ad
```

Ein tatsächliches Child-Event aus diesem Trace:

```json
{
  "schema_version": "1.3",
  "timestamp": "2026-12-10T00:41:24.555Z",
  "event_id": "66eb1162-8c4e-46be-8e1a-ff8c8636cae4",
  "event_type": "trace_span",
  "service": "eyedia-mcp",
  "service_version": "1.2.1",
  "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
  "span_id": "5bea0136a8c7adeb",
  "parent_span_id": "551054155ec03220",
  "request_id": "d5f55b8c-587c-44b5-a1b1-14a6eaa48244",
  "operation": "website.fetch",
  "transport": "streamable_http",
  "duration_ms": 2,
  "status": "failure"
}
```

Die Requests im Container-Probe teilen bei Bedarf die vom synthetischen Gateway vorgegebene Trace-ID, besitzen aber jeweils neue Gateway-Parent-/HTTP-/Methoden-Spans und request_id. Die zwei zusätzlichen parallelen Requests verwenden ausdrücklich unterschiedliche Trace-IDs; beide wurden separat nachgewiesen. Vollständiger Eventbestand: [container-events.json](container-events.json).

## 8. Integrationsvertrag für das EYEDIA MCP Gateway

1. Betreiber vergeben ein **eigenes** zufälliges Gateway-Bearer-Secret. Dieses muss über die bestehende API_KEYS-Konfiguration autorisiert sein. Keine Endkunden-/Tenant-Schlüssel als Gateway-Principal verwenden.
2. Betreiber konfigurieren ausschließlich dessen vollständigen, kleingeschriebenen SHA-256-Digest in `TRACE_GATEWAY_KEY_SHA256`. Default leer = keine Remote-Trace-Übernahme; fehlerhaft = ebenfalls deaktiviert. Das Beispiel in .env.example enthält kein Secret. Bestehendes Compose lädt diese Einstellung über env_file; es wurde nichts deployt oder produktiv konfiguriert.
3. Das Gateway erzeugt/validiert seine eigenen Traces an seiner Trust Boundary. Es darf ungeprüfte öffentliche Client-Trace-IDs nicht unter seinem vertrauenswürdigen Principal zur Website-MCP-Identität „aufwerten“.
4. Für **jeden tatsächlichen Upstream-Request** erzeugt es einen eigenen Client-Span und sendet genau einen `traceparent: 00-<trace-id>-<gateway-client-span-id>-<flags>` über den authentifizierten HTTPS-Kanal.
5. Website MCP validiert den Header, übernimmt beim konfigurierten Principal die Trace-ID und setzt einen neuen lokalen Span mit `parent_span_id = gateway-client-span-id`. Flags werden lokal auf 00 gesetzt. Es gibt keine Änderung der Tool-Schemas, Argumente oder MCP-Protokollversion.
6. Das Gateway darf den diagnostischen Response-traceparent für die Beobachtung verwenden; er ersetzt weder Gateway-Auth noch MCP-Sessionrouting. Eine Trace-ID ist niemals eine Berechtigung.
7. Tracestate und baggage werden an dieser Boundary verworfen. Zusätzliche Propagationsdaten brauchen einen eigenen validierten, begrenzten Vertrag; es gibt keine automatische Übernahme.
8. Vor produktiver Aktivierung gemeinsam prüfen: getrennte Credentials, TLS, Proxy-Behandlung doppelter Header, eindeutige Parent-Spans, parallele Anfragen/Sessionreuse, abgesicherte Logzugriffe und keine ID-Ingestion-Labels. Secret-Rotation aktualisiert API_KEYS und Digest gemeinsam; es gibt aktuell genau einen konfigurierbaren Gateway-Digest, keine neue Rollen-/Tenantverwaltung.

Die lokale Simulation belegt den serverseitigen Vertrag. Sie beweist weder das Verhalten des echten Gateways noch die produktive Proxy-/TLS-/Collector-Konfiguration. Andere Projekte wurden nicht verändert.

## 9. Testergebnisse und Container-Validierung

| Prüfung | Ergebnis / Nachweis |
| --- | --- |
| Baseline vor Änderungen | **192/192**, 12 Dateien; baseline-tests.log |
| Lokale vollständige Regression | **229/229**, 16 Dateien; [tests.log](tests.log) |
| Linux-Builder / Node 24.24.0 | **229/229**, 16 Dateien, externes Netzwerk aus; [linux-tests.log](linux-tests.log) |
| TypeScript Typecheck und Build | erfolgreich; [typecheck.log](typecheck.log), [build.log](build.log) |
| Finaler Image-/Builder-Build | erfolgreich; [docker-build.log](docker-build.log), [builder-build.log](builder-build.log) |
| MCP HTTP / stdio | echter Handshake, Discovery, Tools, Resources, Templates und Prompt erfolgreich |
| A2A | Karte und SendMessage / bestehende Skills erfolgreich |
| Trust / Trace-Graph | synthetischer autorisierter Gateway-Aufruf, frische direkte Client-Kontexte, korrekte Parent-Kette und parallele verschiedene IDs; [container-correlation.json](container-correlation.json) |
| Runtime-Inventar | Node 24.24.0, **101 Anwendungspakete**, **88 OS-Pakete**, **148 CA-Zertifikate**; kein npm/npx/Corepack/Yarn oder Development-Inhalt; [runtime-inventory.json](runtime-inventory.json) |
| Hardening | UID 1000, read-only Rootfs, keine Capabilities, no-new-privileges, Netzwerk none |
| Health / Persistenz / Owner / Quoten | healthy, gleicher gespeicherter Report und Quoten nach Neuerstellung, fremder Owner abgewiesen; [container-smoke.json](container-smoke.json) |
| Graceful Shutdown | beide bestehenden HTTP-Smoke-Zyklen und neuer Correlation-Container Exit 0, kein OOM |
| SSRF / Body-Limits | Loopback gesperrt, private Redirects blockiert, bestehende 413-Grenzen unverändert |
| Manifest-/Runtime-Baseline | Dockerfile und beide Manifeste byteidentisch; OS-/Anwendungspakete und native Runtime-Versionen stimmen mit dem Remediation-Inventar überein |
| git diff --check / JS-Syntax | erfolgreich |

Neue Testabdeckung:

- v00 gültig/ungültig, Null-IDs, Großbuchstaben, Duplikate, Kommalisten, überlang, unbekannte Versionen und Sampled-/Reserved-Bits;
- fehlender HTTP-Header, nicht vertrauenswürdige Header, dedizierter gültiger Principal, gültiger gewöhnlicher Key, falsche Credentials und deaktivierte/ungültige Konfiguration;
- Child-Parent-Beziehung, 24 parallele asynchrone Root-Kontexte, Wiederherstellung bei Erfolg, Sync-Fehler, Timeout und Hintergrundarbeit;
- Transport-Cancellation/Close/Beobachtungsfrist, mehrere HTTP-Sessions, parallele stdio-Aufrufe und tatsächliches stderr-Logging;
- alle unterstützten MCP-Methoden sowie A2A, unveränderte Auth und Owner-Isolation;
- parallele mobile/desktop-Misses, spätere Cache-Hits, eigenständige Deduplication-Waiter, SQLite-Wiederöffnung, Quotenfehler, API-Retries, Backoff und DNS-Deadline;
- Feld-Allowlist, keine geheimen Header-/Payloadwerte in Logs, keine Trace-Weitergabe an Websites oder Google und unveränderte Redirect-/DNS-Agent-Optionen.

Die alten Testdateien wurden nicht geändert. Alle Provider-Fixtures verwenden injizierte Clients und synthetische Credentials. Container-Prüfungen laufen ohne externes Netzwerk, verwenden ausschließlich eigene benannte Testvolumes und entfernen ihre Testressourcen. Keine Produktionsdaten oder -volumes wurden angefasst.

Bei der Entwicklung wurde eine zu kurze Startup-Wartezeit unter paralleler Build-Last gefunden und für den neuen Test auf zehn Sekunden begrenzt. Die SSE-Prüfung wartet auf die tatsächlichen Completion-Events. Fachliche Assertions der ursprünglichen Tests wurden nicht reduziert. Die Tabelle nennt die erfolgreichen finalen Läufe.

## 10. Security- und Größenvergleich

Neues separates Image: **`eyedia-mcp:correlation-20261210`**, ID `sha256:f71f09c0e2a7375641c50ebc2ccd533428be58f2e3037e570f0ffdddea94c8f2`.

Referenz unverändert: `eyedia-mcp:vulnerability-remediated-20261209`, ID `sha256:b3e4ba0d5bdd7514535ba36d46efe5c65235430302593d2fc631e06d298e6336`.

Beide Images wurden erneut ohne Filter und ohne Netzwerk mit **Trivy 0.77.0** gescannt, Scanner-Digest `sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36`. Verwendet wurden exportierte Image-Archive und das vorhandene Volume `eyedia-trivy-frozen-20261209`, `--skip-db-update --offline-scan --scanners vuln --format json --list-all-pkgs`.

DB-SHA-256: `3690d8660810e6b74ff5378ca3625a512e476049a41572f895065923a24c1d20`. Metadaten/Hash stimmen exakt mit dem früheren Remediation-Nachweis überein: [trivy-db.txt](trivy-db.txt). Kein Docker-Socket wurde im Scanner bereitgestellt.

| Metrik | Referenz | Correlation |
| --- | ---: | ---: |
| Befunde ungefiltert | 204 | 204 |
| Critical / High | 1 / 8 | 1 / 8 |
| Medium / Low / Unknown | 90 / 89 / 16 | 90 / 89 / 16 |
| Befunde mit Fix-Version | 0 | 0 |
| Docker inspect .Size, Byte | 89,819,141 | 89,822,961 |
| Trivy Metadata.Size, Byte | 261,901,312 | 261,916,672 |

Alle Paket/CVE/Version/Severity/Fix-Tupel stimmen exakt überein. Rohreports: [vorher](trivy-before.json), [nachher](trivy-after.json); [Zusammenfassung](security-comparison.json). Es wurde keine neue Ignore-/VEX-/Severity-Filterung angelegt. Der bekannte zlib1g-Critical-Zuordnungsfall und alle früher dokumentierten Restrisiken bleiben ungefiltert sichtbar; die Bewertung aus der Remediation wird nicht als neue CVE-Freiheitsbehauptung ausgeweitet.

## 11. Loki / LogQL

Vorlage für JSON-Feldfilterung zur Abfragezeit, **keine neuen Ingestion-Labels**:

```logql
{service_name="eyedia-mcp"}
| json
| trace_id = "4bf92f3577b34da6a3ce929d0e0e4736"
| line_format "{{.timestamp}} {{.operation}} span={{.span_id}} parent={{.parent_span_id}} request={{.request_id}} {{.status}} {{.duration_ms}}ms"
```

`service_name` ist ein beispielhafter vorhandener Stream-Selector und muss an den tatsächlichen Collector angepasst werden. Bei einem Trace mit mehreren Upstream-Requests zusätzlich nach dem gewünschten `request_id` als JSON-Feld filtern. Diese Abfrage wurde nicht gegen einen echten Loki-/Grafana-Stack ausgeführt; im Repository sind keine Zugangsdaten oder Collector-Konfigurationen vorhanden.

## 12. Reproduktion und bekannte Grenzen

```sh
npm test -- --silent
npm run typecheck
npm run build
docker build --progress=plain -t eyedia-mcp:correlation-20261210 .
docker build --target builder -t eyedia-mcp:correlation-builder-20261210 .
docker run --rm --network none --entrypoint npm eyedia-mcp:correlation-builder-20261210 test -- --silent
node docker/verify-container.mjs eyedia-mcp:correlation-20261210 docs/correlation/2026-12-10/container-smoke.json
node docker/verify-correlation.mjs eyedia-mcp:correlation-20261210 docs/correlation/2026-12-10
```

Für einen wiederholten ungefilterten Scan in eine neue Datei:

```sh
docker save -o /tmp/eyedia-correlation-after.tar eyedia-mcp:correlation-20261210
docker run --rm --network none \
  -v /tmp/eyedia-correlation-after.tar:/scan/image.tar:ro \
  -v eyedia-trivy-frozen-20261209:/frozen \
  aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36 \
  image --cache-dir /frozen --skip-db-update --offline-scan \
  --input /scan/image.tar --scanners vuln --format json --quiet --list-all-pkgs \
  > /tmp/eyedia-correlation-repeat.json
```

Grenzen: Nur **linux/amd64** wurde containerisiert ausgeführt. Es gibt keine OTLP-Exporte, OpenTelemetry-SDK-Integration, Baggage-/Tracestate-Verarbeitung oder behauptete vollständige OpenTelemetry-/Trace-Context-Processor-Konformität. Der Code bietet interoperable v00-IDs mit einer expliziten Trust-/Sampling-Policy. Der Gateway-Principalausweis basiert auf einem dedizierten Secret; mTLS oder signierte Proxy-Attestierungen sind nicht implementiert. Die echte Gateway-/Proxy-/TLS-/Loki-E2E-Prüfung bleibt ein separater gemeinsamer Schritt. Es wurden weder echte Provider-Aufrufe noch produktive Langläufer-/Lasttests ausgeführt. Die Beobachtungsfrist beendet Metadatenmessungen, nicht zugrunde liegende fachliche Arbeit.

HTTP und stdio sind request-scoped; Sessions, Reports und A2A-Tasks sind keine Trace-Träger. Später hinzugefügte detached Jobs müssen ihren Trace explizit mit runBackground beginnen und gegebenenfalls auch ihre separate Auth-ALS verlassen. Spätere interne Provider benötigen eine ausdrücklich autorisierte zielgebundene Propagation; es gibt keinen Freifahrtschein für Header-Forwarding.

## 13. Geänderte Dateien in dieser Aufgabe

Geändert gegenüber dem gesicherten Arbeitsstand:

- `.env.example`: deaktivierte Gateway-Trace-Zuordnung dokumentiert.
- `src/index.ts`: frühe HTTP-Trace-Boundary, Transport-Decorator, gemeinsamer vorhandener Request-ID-Typ.
- `src/server.ts`, `src/a2a.ts`: fachliche und A2A-Methodenspans; keine Tool-Schema-/Argumentänderung.
- `src/monitoring.ts`: additive Trace-Felder und begrenzte Connector-Felder; ursprüngliche Kategorien erhalten.
- `src/ssrf.ts`: lokale Fetch-/DNS-Spans; unveränderte Sicherheitsprüfungen und Outbound-Optionen.
- `src/connectors/pagespeed.ts`: getrennte API-/DNS-/Backoff-Messung, unveränderte Provider- und Retry-Verträge.
- `src/pagespeed/service.ts`, `src/pagespeed/store.ts`: Analyse-/Report-/Quota-Spans und abgekoppelte Bereinigung.
- `README.md`: Verweis auf diese Implementierung und den Gateway-Vertrag.

Neu:

- `src/trace.ts`, `src/trace-http.ts`, `src/trace-transport.ts`.
- `src/trace.test.ts`, `src/trace-http.test.ts`, `src/trace-ssrf.test.ts`, `src/pagespeed/trace.test.ts`.
- `docker/probe-correlation.mjs`, `docker/verify-correlation.mjs`.
- `docs/correlation/2026-12-10/`: Referenz, Diffs, Bericht, Testprotokolle, echte synthetische Container-Events, Inventar und Security-Nachweise.

Unverändert: Dockerfile, .dockerignore, Compose, package.json, package-lock.json, Datenbankschema/Migrationen und alle ursprünglichen Testdateien. Die durch ältere Aufgaben bereits bestehenden Git-Änderungen bleiben bestehen. Die Image-Tags wurden lokal angelegt; kein Git-Commit, Push, Publishing oder Deployment.
