# Produktionscontainer – Hardening und Validierung, 2026-12-09

Der Multi-Stage-Produktionscontainer wurde lokal gebaut und geprüft. Er startet direkt `node dist/index.js`, läuft als UID **1000** und enthält ausschließlich die installierten Produktionsabhängigkeiten. **192/192 Regressionstests bestehen sowohl lokal als auch im Linux-Builder.** Der npm-Audit des finalen Produktionsbaums meldet **0 Schwachstellen**. Kein Push, Registry-Publishing oder Production Deployment.

## Vorher und nachher

| Bereich | Bisheriger Arbeitsbaum | Neue Architektur |
| --- | --- | --- |
| Image | veränderliches `node:22-alpine` | offizielles Node 24.23.0 Bookworm Slim, Digest fixiert |
| Installation | `npm ci --omit=dev`, danach `npm install tsx --save-dev` im selben Image | getrennte Builder- und Production-Dependency-Stufen mit `npm ci`; keine spätere Installation |
| Ausführung | TypeScript aus `src/index.ts` über tsx | kompiliertes ESM aus `dist/index.js` |
| Runtime-Dateien | Source, Compilerkonfiguration und nachinstallierte Development-Abhängigkeiten | 17 Anwendungs-JavaScript-Dateien, Manifest/Lockfile, Healthcheck und Produktionspakete |
| Benutzer / Healthcheck | kein `USER`, kein Docker-Healthcheck | `USER node`, HTTP-Liveness über `/health` |
| Persistenz | `/app/data`, bisher ohne vorbereitete Non-Root-Rechte | gleicher Pfad; neues leeres Volume UID 1000, Verzeichnis 0700, SQLite-Dateien weiterhin 0600 |
| Shutdown | keine Anwendungshooks | SIGTERM/SIGINT und stdio-EOF, begrenzte Schließphase |

Die vier Stufen sind `base`, `builder`, `production-dependencies` und `runtime`. Beide Installationsstufen prüfen den SHA-256 des Lockfiles vor/nach `npm ci`; es bleibt unverändert. Installationsskripte sind mit `--ignore-scripts` deaktiviert. Der Builder kompiliert mit `tsconfig.build.json`, prüft den erzeugten Einstiegspunkt, importiert das kompilierte Servermodul und öffnet testweise eine native In-Memory-SQLite-Datenbank. Nur `dist/` und die getrennt installierten Produktionspakete werden übernommen.

`tsconfig.build.json` ergänzt die bestehende Konfiguration um einen festen Source-Root und schließt Tests, Testhelfer und Fixtures aus der Produktionsausgabe aus. Die allgemeine Test-/Typecheck-Konfiguration bleibt erhalten. ESM funktioniert durch das weiterhin benötigte Root-`package.json` mit `type: module`. Dieses Manifest wird außerdem zur Versionsanzeige gelesen. Weitere externe Templates oder statische Dateien werden nicht benötigt; SQL-Migrationen und Textressourcen sind in den kompilierten Modulen enthalten.

## Basisimage, Größe und Inventar

[Offizielles Node-Image](https://hub.docker.com/_/node), mit `docker buildx imagetools inspect node:24.23.0-bookworm-slim` direkt gegen die Registry geprüft und anschließend tatsächlich gebaut:

```text
Node: node:24.23.0-bookworm-slim
Multi-Arch-Index:
sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
Getestetes linux/amd64-Manifest:
sha256:8e12e31d005d7c14673383bdc64449a483168ec397230792c493fce5c28013e8
```

Das final geprüfte lokale Image `eyedia-mcp:hardening-local` hat die von Docker gemeldete ID `sha256:9c3c7de3fceee6461424479b869d99f935abec60efeb31191669bf979b30a1ee` und **86.531.469 Byte (82,52 MiB)** laut `docker image inspect .Size`. Dies ist die Größenangabe dieser Docker-Engine, kein Vergleich von Container-Dateisystemen. Ein belastbarer gemessener Ausgangswert des alten Images liegt nicht vor; eine numerische Größenersparnis wird nicht behauptet.

Tatsächlich installiert: **101 Produktionspakete** einschließlich transitiver Abhängigkeiten. Relevante Versionen:

| Paket | Version im Image |
| --- | --- |
| @modelcontextprotocol/sdk | 1.32.2 |
| express | 5.3.0 |
| node-fetch | 3.3.2 |
| zod | 4.6.7 |
| cross-spawn | 7.1.2 |

Die Paketversionen stammen unverändert aus dem bestehenden Lockfile; kein Dependency-Update durchgeführt. Dateibaum und `npm ls --omit=dev --all` wurden im finalen Image geprüft. **tsx, TypeScript-Compiler, Vitest, Vite, @vitest/mocker und tinypool sind nicht installiert.** Dass Manifest und Lockfile weiterhin Development-Deklarationen enthalten, bedeutet keine Installation dieser Pakete.

Nachweise: [Image-Metadaten](container-image-2026-12-09.json), [vollständiges Runtime-Inventar](container-runtime-inventory-2026-12-09.json), [Production-Audit im Image](container-npm-audit-2026-12-09.json).

## Sicherheitsgrenzen und Shutdown

Die `.dockerignore` arbeitet jetzt als Allowlist: Nur Manifeste, TypeScript-Buildkonfiguration, Source und der ausgewählte Healthcheck gelangen in den Build-Kontext. Git-Metadaten, lokale Datenbanken, `.env` und PEM-Dateien sind ausgeschlossen. Die Runtime enthält weder `src/`, Testdateien, Testhelfer, Git-Metadaten, `.env` noch `mcp-registry-key.pem`; dies wird vom Inventarskript geprüft. Schlüsselmaterial wurde nicht geöffnet. Secrets werden ausschließlich zur Laufzeit über die bestehende Konfiguration bereitgestellt.

Runtime-Code und Abhängigkeiten sind root-owned; nur das Datenverzeichnis gehört dem Anwendungsbenutzer. Manifest und Healthcheck erhalten explizite Leserechte. Der Healthcheck verwendet Nodes eingebautes `fetch`, prüft nur die lokale `/health`-Antwort und löst keine Tool- oder Provider-Aufrufe aus. Standard: 30 Sekunden Intervall, 5 Sekunden Timeout, 10 Sekunden Startphase, drei Fehlversuche. Für stdio wird kein HTTP-Healthcheck benötigt; der dokumentierte Start nutzt `--no-healthcheck`.

Compose erhält `init`, ein schreibgeschütztes Root-Dateisystem, `cap_drop: ALL`, `no-new-privileges`, ein begrenztes `/tmp`-tmpfs und 30 Sekunden Stop-Frist. Die vorhandene Loopback-Portbindung, eine Replik und der externe Volume-Name bleiben erhalten. Compose wurde mit deaktivierter `.env`-Auflösung validiert; vorhandene Secrets wurden nicht geladen.

Die notwendige Runtime-Änderung beschränkt sich auf den Lebenszyklus: HTTP nimmt beim Stoppen keine neuen Verbindungen an, MCP-Transporte werden geschlossen, laufende PageSpeed-Arbeiten abgewartet und Connector/SQLite geschlossen. Nach 20 Sekunden beendet eine Deadline den Prozess mit Exit 1; erfolgreiche Schließung ergibt Exit 0. Der Shutdown initialisiert keinen bisher ungenutzten PageSpeed-Service. stdio reagiert zusätzlich auf EOF. Öffentliche Tool-, Resource- und Prompt-Verträge bleiben unverändert.

## Tatsächlich ausgeführte Prüfungen

| Prüfung | Ergebnis |
| --- | --- |
| vollständige lokale Regression, Node 24.15.0 / Vitest 5.1.2 | **192/192**, 12 Dateien; 2,00 s |
| vollständige Regression im Linux-Builder, Node 24.23.0 | **192/192**, 12 Dateien; 7,88 s; externes Netzwerk deaktiviert |
| `npm run typecheck`, `npm run build` | erfolgreich |
| Multi-Stage-Image-Build und Artefakt-/ESM-/SQLite-Prüfung | erfolgreich |
| Image-Dateibaum / Runtime-Inventar / `npm ls` | erfolgreich; keine genannten Development-Pakete |
| npm Production-Audit im finalen Image | **Exit 0, 0 Schwachstellen** |
| `git diff --check` | erfolgreich |
| Compose-Konfiguration ohne `.env`-Auflösung | erfolgreich |
| Container-Healthcheck | `healthy` in zwei Zyklen; Testintervall auf 1 Sekunde verkürzt |
| MCP initialize, Session- und Stateless-`tools/list` | erfolgreich, vier Tools |
| Resources / Templates / Prompt Discovery und Abruf | erfolgreich; 1 Resource, 3 Templates, 1 Prompt |
| owner-geschützter Report / latest / history | erfolgreich; fremder Owner abgewiesen |
| MCP stdio im Runtime-Image | tatsächlicher Handshake, Discovery und Resource-Abruf erfolgreich |
| A2A-Karte / SendMessage | erfolgreich; bestehende drei Skills |
| SSRF / HTTP-Body-Limits | Loopback-Fetches blockiert; MCP und A2A liefern HTTP 413 bei übergroßen Requests |
| Persistenz nach Container-Neuerstellung | identische Report-ID und gespeicherte Rate-/Tagesquotenzähler in beiden Zyklen |
| SIGTERM | beide HTTP-Testcontainer Exit 0, kein OOM-Kill |

Die Runtime-Smoke-Tests laufen als UID 1000 mit schreibgeschütztem Root-Dateisystem, ohne Capabilities und **ohne externes Netzwerk**. Ein eigener Fixture-Prozess speichert genau einen künstlichen Report über einen Fake-Connector. Die Anwendung liest danach nur diesen Cache. Der Container wird gestoppt, entfernt und mit demselben Testvolume neu erstellt. Provider-Events belegen keine API-Versuche; es werden keine echten Google-Schlüssel verwendet. Der Ergebnisnachweis steht in [container-smoke-2026-12-09.json](container-smoke-2026-12-09.json). Alle temporären Testcontainer und Testvolumes wurden entfernt; keine produktiven Volumes angefasst.

Während der Umsetzung wurden geerbte 0600-Rechte des lokalen Manifests und ein nicht durchsuchbares implizites Healthcheck-Zielverzeichnis gefunden und im Dockerfile korrigiert. Ein Fixture-Hilfsprozess benötigte einen expliziten Exit wegen eines importierten Monitoring-Intervalls. Die oben genannten Ergebnisse stammen erst aus den erfolgreichen Abschlussläufen.

## Reproduktion und Betriebshinweise

Erforderliche Befehle in einer für Docker freigegebenen Operator-Shell im Repository:

```sh
npm test -- --silent
npm run typecheck
npm run build
docker build --progress=plain -t eyedia-mcp:hardening-local .
node docker/verify-container.mjs eyedia-mcp:hardening-local
docker run --rm -i --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=32m -e npm_config_cache=/tmp/npm-cache --entrypoint node eyedia-mcp:hardening-local --input-type=module < docker/inventory-container.mjs
docker run --rm --read-only --tmpfs /tmp:rw,noexec,nosuid,size=32m -e npm_config_cache=/tmp/npm-cache --entrypoint npm eyedia-mcp:hardening-local audit --omit=dev --json
docker compose --env-file /dev/null -f compose.pagespeed.yaml config --no-env-resolution --no-interpolate --quiet
```

Optional dieselbe vollständige Suite im Builder:

```sh
docker build --target builder -t eyedia-mcp:builder-verification .
docker run --rm --network none --entrypoint npm eyedia-mcp:builder-verification test -- --silent
```

stdio-Start ohne HTTP-Port und Healthcheck:

```sh
docker run --rm -i --no-healthcheck -e MODE=stdio eyedia-mcp:hardening-local
```

Der Docker-Socket war in der Sandbox gesperrt; Build und Containerprüfungen wurden nach Freigabe außerhalb dieser Sandbox erfolgreich ausgeführt. Es bleibt kein lokaler Build-/Testblocker.

**Vor einem späteren Deployment:** Das bestehende externe Volume `eyedia-pagespeed-data` wurde nicht untersucht oder migriert. Alte, vom bisherigen Root-Container erzeugte Daten benötigen passende Eigentümer-/Zugriffsrechte für UID/GID 1000. Das muss im geplanten Wartungsfenster mit Backup und gestoppter Anwendung geprüft und gegebenenfalls angepasst werden. Bei `docker run` ohne Compose müssen die dokumentierten Read-only-/Capability-Grenzen separat gesetzt werden; das Image allein erzwingt sie nicht.

Der npm-Audit ist kein OS-/Baseimage-CVE-Scan; ein solcher Scan wurde nicht durchgeführt. Der Digest ist unveränderlich, muss für spätere Sicherheitsupdates aber bewusst erneuert werden. Die Installation ist durch Digest, Lockfile und Integritätsprüfungen reproduzierbar festgelegt; bitidentische Build-Ausgaben werden nicht behauptet. Nur linux/amd64 wurde ausgeführt, nicht ARM64/ppc64le. Der Healthcheck prüft Liveness, keine Provider-Konfiguration. Der SIGTERM-Test verwendet abgeschlossene Cache-Requests; Last-/lange Provider-Requests wurden nicht produktiv getestet und können die 20-Sekunden-Deadline erreichen.

## Geänderte Dateien

- `Dockerfile`, `.dockerignore`, `compose.pagespeed.yaml`: Build- und Runtime-Härtung.
- `tsconfig.build.json`: isolierte Produktionsausgabe.
- `src/shutdown.ts`, `src/index.ts`, `src/pagespeed/service.ts`: geordneter, begrenzter Lebenszyklus.
- `src/pagespeed/http.test.ts`: bestehende Regression um Exitcode-Prüfung ergänzt; keine Assertions entfernt.
- `docker/healthcheck.mjs`: einzige neue Hilfsdatei im Runtime-Image.
- `docker/verify-container.mjs`, `docker/probe-container.mjs`, `docker/seed-pagespeed.mjs`, `docker/inventory-container.mjs`: lokale Operator-Prüfungen; werden nicht ins Image kopiert.
- `docs/security/container-*.json` und dieser Bericht: tatsächliche Abschlussnachweise.

`package.json`, `package-lock.json` und die Projektversion wurden in dieser Aufgabe nicht verändert. Vorhandene Änderungen aus früheren Aufgaben bleiben erhalten. Die beiden lokalen Images stehen zur Überprüfung bereit; keine Registry-Veröffentlichung und kein Production Deployment.
