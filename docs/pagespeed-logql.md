# EYEDIA Connector Intelligence – PageSpeed: LogQL

Vorlagen, nicht gegen einen echten Loki-Stack ausgeführt. `{service_name="eyedia-mcp"}` durch den bestehenden Stream-Selector ersetzen. Keine bestehende Alloy-/Loki-Konfiguration ist im Repository enthalten. Nur feste Werte wie Service/Container/Umgebung als Ingestion-Labels verwenden; Request-, Session-, Eigentümer- und Report-IDs sowie vollständige URLs niemals als Labels konfigurieren.

Die Queries extrahieren gezielt wenige Felder statt alle JSON-Felder in Labels umzuwandeln. Connector- und Provider-Felder sind getrennt: `provider` bezeichnet den MCP-Client; Google steht in `connector_source`.

## Connector Calls, Reports und Lese-/Prompt-Anfragen

```logql
sum(count_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector"
  | connector="google_pagespeed" | event_type="connector_called" [5m]))
```

Für die anderen Zähler den Event-Filter ersetzen:

| Kennzahl | Event |
| --- | --- |
| Neue gespeicherte Reports (nicht automatisch unabhängige Provider-Messläufe) | `pagespeed_report_created` |
| Deduplizierte Mitläufer | `connector_request_deduplicated` |
| Ressourcen gelesen | `mcp_resource_read` |
| Prompt abgerufen | `mcp_prompt_get` |
| Connector-Fehler inklusive Zugriff/Validierung | `connector_error` |
| Lokal begrenzte Anfragen | `connector_rate_limited` |
| Template Discovery (bestehender HTTP-Logger) | `mcp_resource_template_list` – hier Connector-Filter weglassen |

## API Calls, Erfolg, Fehler und Quota-Schätzung

```logql
sum(count_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector"
  | connector="google_pagespeed" | event_type=~"connector_api_(success|error)" [5m]))
```

Nur Erfolg: `event_type="connector_api_success"`; nur Fehler: `event_type="connector_api_error"`. Ein Retry ist ein eigener API-Versuch. Die Events enthalten `quota_units=1`; ihre Anzahl ist eine Schätzung, keine Google-Abrechnungsbestätigung.

API Error Rate (0–1, Nenner bei ausbleibendem Traffic ggf. No Data):

```logql
sum(count_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector"
  | connector="google_pagespeed" | event_type="connector_api_error" [5m]))
/
sum(count_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector"
  | connector="google_pagespeed" | event_type=~"connector_api_(success|error)" [5m]))
```

Für tatsächliche vom Anbieter abgewiesene Rate-/Quota-Anfragen:

```logql
sum(count_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", error_category="error_category"
  | event_type="connector_api_error" | error_category="api_quota_exceeded" [5m]))
```

403 (`api_forbidden_or_quota`) ist nicht eindeutig einer Rate- oder Quota-Ursache zuordenbar und wird separat gezählt. Das persistente UTC-Tagesbudget ist in SQLite maßgeblich; ein rollierendes Loki-24h-Fenster ist nicht dasselbe wie ein UTC-Kalendertag.

## Cache Hit Rate

```logql
sum(count_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector"
  | connector="google_pagespeed" | event_type="connector_cache_hit" [5m]))
/
sum(count_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector"
  | connector="google_pagespeed" | event_type=~"connector_cache_(hit|miss)" [5m]))
```

Deduplizierte Mitläufer erzeugen `connector_called` und nach erfolgreichem gemeinsamem Lauf `connector_request_deduplicated`, aber weder einen weiteren Cache Miss noch einen weiteren Google-Aufruf. Cache-Misses, die anschließend lokal limitiert werden, werden als Miss gezählt.

## API-Latenz in Millisekunden

P95 über API-Versuche, einschließlich fehlgeschlagener Versuche:

```logql
quantile_over_time(0.95,
  {service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector", duration_ms="duration_ms"
  | connector="google_pagespeed" | event_type=~"connector_api_(success|error)"
  | unwrap duration_ms | __error__="" [5m]) by ()
```

Für P50 und P99 `0.95` durch `0.50` beziehungsweise `0.99` ersetzen. Gesamte Tool-Laufzeit mit Retries/Backoff ist davon verschieden und steht im bestehenden HTTP-Request-Event.

Durchschnitt pro API-Versuch, als Gesamtdauer geteilt durch Versuchszahl:

```logql
sum(sum_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector", duration_ms="duration_ms"
  | connector="google_pagespeed" | event_type=~"connector_api_(success|error)"
  | unwrap duration_ms | __error__="" [5m]))
/
sum(count_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector"
  | connector="google_pagespeed" | event_type=~"connector_api_(success|error)" [5m]))
```

## Nutzung nach Strategie und MCP-Client-Provider

```logql
sum by (strategy, provider) (count_over_time({service_name="eyedia-mcp"}
  | json event_type="event_type", connector="connector", strategy="strategy", provider="provider"
  | connector="google_pagespeed" | event_type="connector_called" [1h]))
```

Empfohlene neue Dashboard-Panels: Connector Calls, API Calls/Success/Error, Reports, Cache Hit Rate, Error Rate, lokal/Google-limitierte Requests, durchschnittliche API-Latenz, P50/P95/P99, Mobile/Desktop, Nutzung nach Client-Provider, Resource Reads, Template Discovery, Prompt Requests und Quota-Versuchsschätzung. Vorhandene Dashboards und Panels bleiben unberührt.

## Tool-Aufrufe sind keine unabhängigen Messläufe

`connector_called` zählt Aufrufe, Cache-/Dedup-Events zählen Datenwiederverwendung,
`connector_api_*` zählen API-Versuche und `pagespeed_report_created` zählt gespeicherte
Reports. Keiner dieser Zähler allein belegt eine verifizierte unabhängige Stichprobe.
Dafür müssen Report-ID, Provider-`measurement_at`, Rückgabeherkunft, Strategie und
Vergleichbarkeit anhand der zugriffsgeschützten Report-Daten geprüft werden.
Report-IDs und Messzeitpunkte dafür nicht als Loki-Ingestion-Labels anlegen.
