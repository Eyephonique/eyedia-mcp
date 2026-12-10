# EYEDIA Website MCP – Container Vulnerability Remediation, 09.12.2026

Die Runtime wurde unabhängig vom Node-Buildimage aufgebaut, Node von **24.23.0 auf 24.24.0** aktualisiert und **16 Debian-Binärpakete** mit Sicherheitsupdates versorgt. Ergebnis: **283 → 204 ungefilterte Befunde**, **46 → 8 High**, **79 → 0 Befunde mit Fix-Version**. Alle 79 zuvor behebbaren Paket/CVE-Kombinationen sind entfernt; keine neuen Kombinationen hinzugekommen. Die **101 Anwendungsabhängigkeiten bleiben unverändert**. Die Regression besteht mit **192/192 Tests lokal und im Linux-Builder**.

Der verbleibende Critical-Treffer **CVE-2023-45853** ist für das tatsächlich installierte `zlib1g` anhand Debian-Tracker und Paketinhalten nicht relevant. Er wird weiterhin im unveränderten Scannergebnis ausgewiesen. Es gibt keine Ignore-Datei, Severity-Filterung oder CVE-Unterdrückung.

Kein Git Push, Registry-Publishing oder Production Deployment. Das ursprüngliche Image und der ursprüngliche Report bleiben erhalten. Vorbestehende Änderungen des Arbeitsbaums wurden nicht zurückgesetzt.

## Vergleichsmethode und vollständige Auswertung

Scanner für beide erneuten Scans: **Trivy 0.77.0**, fixiert auf
`aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36`.

Die vorhandene Datenbank wurde in das lokale Volume `eyedia-trivy-frozen-20261209` kopiert. Datenbank-Metadaten: `UpdatedAt=2026-12-09T19:19:53.61263495Z`, `DownloadedAt=2026-12-09T21:45:54.282337035Z`, Schema 2. SHA-256 der DB:
`3690d8660810e6b74ff5378ca3625a512e476049a41572f895065923a24c1d20`.
Die Hashes vor und nach den Scans stimmen überein: [vorher](trivy-db.txt), [nachher](trivy-db-after.txt).

Beide Scans liefen ohne Netzwerk mit `--skip-db-update --offline-scan --scanners vuln --format json --list-all-pkgs`. Kein Docker-Socket wurde in den Scanner gemountet; Eingabe waren separat exportierte Image-Archive. Alle **283** Tupel aus Paket, Paketpfad, installierter Version, CVE, Severity und Fix-Version des erneuten Baselinescans stimmen exakt mit dem Originalreport überein. Damit wird derselbe ursprüngliche Befundstand reproduziert.

Der Originalreport [trivy-website-mcp-report.json](../../../trivy-website-mcp-report.json) bleibt byteidentisch:
`ea6306bf2f378c8a6aab7aa7a3129e302263fd98247a78a9bab03fd2fd6c055d`.

Vollständige maschinenlesbare Analyse aller Befunde:

- [Vorher: Rohreport](trivy-before.json), [Nachher: Rohreport](trivy-after.json).
- [Vorher: alle Befunde als CSV](before-findings.csv), [Nachher: alle Befunde als CSV](after-findings.csv); jeweils inklusive Herkunft, Paketpfad, Paket, CVE, Severity, installierter Version, Fix-Version, Status, Quelle und Titel.
- [Vorher: Gruppierungen](before-groups.json), [Nachher: Gruppierungen](after-groups.json): vollständige Gruppen nach Paket, CVE, Severity, Fix-Version und Herkunft. Leere Fix-Version wird als `(none)` gruppiert, nicht als gefixt interpretiert.
- [Vergleich](comparison.json): entfernte/neue Kombinationen und sämtliche verbleibenden Befunde ohne Fix.
- [Einzelbewertung aller verbleibenden Befunde](remaining-assessments.json): begründete Nichtbetroffenheit nur für konkret geprüfte Paket/CVE-Kombinationen; alle anderen bleiben offen.

Mehrere Binärpakete können derselben Quellpaket-CVE zugeordnet sein. Die 283 bzw. 204 Befunde sind deshalb keine ebenso große Zahl unterschiedlicher CVEs. `UNKNOWN` wird unverändert beibehalten; eine fehlende Severity oder Fix-Version bedeutet keine Entwarnung.

| Metrik | Vorher | Nachher |
| --- | ---: | ---: |
| Befunde | 283 | 204 |
| Unterschiedliche CVE-IDs | 155 | 114 |
| Critical | 1 | 1 |
| High | 46 | 8 |
| Medium | 121 | 90 |
| Low | 99 | 89 |
| Unknown | 16 | 16 |
| Mit Fix-Version | 79 | 0 |
| Ohne Fix-Version | 204 | 204 |
| Debian | 255 | 204 |
| Globale npm-Installation | 28 | 0 |
| Anwendungsabhängigkeiten | 0 | 0 |

**Herkunft:** OS-Pakete werden über `Class=os-pkgs` erkannt. Die 28 Sprachpaketbefunde liegen ausschließlich unter `usr/local/lib/node_modules/npm/node_modules/`: `tar@7.5.22` (23), `glob@13.0.6` (3), `minimatch@10.2.5` (2). Es gibt keine Treffer unter `/app/node_modules`. Zusätzlich wurden alle 102 dort von Trivy erkannten Manifest-Tupel (Name/Version/Pfad) vor und nach dem Build exakt verglichen: unverändert. Ein eingebettetes Benchmark-Manifest erklärt die Abweichung zum Dateibauminventar mit 101 tatsächlich installierten Paketen. Node selbst ist ein aus dem offiziellen Image übernommenes natives Binary, kein Debian-`nodejs`-Paket. Seine Version und eingebetteten Komponenten stehen im [Runtime-Inventar](runtime-inventory.json). Aus fehlenden Trivy-Treffern wird keine vollständige CVE-Freiheit des Node-Binarys abgeleitet.

## Runtime-Architektur und entfernte Pakete

Die Anwendung startet bereits direkt mit `node dist/index.js`. Healthcheck, MCP HTTP/stdio, A2A, SSRF, SQLite und Shutdown benötigen keinen Paketmanager. Die Source-Suche ergab keine produktiven npm/npx/Corepack/Yarn-Aufrufe; npm-Skripte dienen der lokalen Entwicklung und dem Build.

Der alte Runtime-Parent enthielt **npm 11.21.3**, **npx**, **Corepack**, **Yarn 1.22.22 / yarnpkg**, deren eingebettete Abhängigkeiten sowie Node-Header. Der [tatsächliche Ausgangsbestand](original-global-tools.txt) ist gesichert. Diese Bäume und Befehle gelangen jetzt gar nicht in die finalen Layer:

- `/usr/local/lib/node_modules/npm` einschließlich `tar`, `glob`, `minimatch` und sämtlicher weiterer npm-interner Pakete;
- `/usr/local/lib/node_modules/corepack`;
- `/opt/yarn-v1.22.22`;
- die ausführbaren Links `npm`, `npx`, `corepack`, `yarn`, `yarnpkg` und die Node-Buildheader.

Es wurden keine Debian-Basispakete und keine EYEDIA-Abhängigkeiten entfernt. Die [vollständige Liste der entfernten globalen Manifest-Einträge](removed-global-package-inventory.json) enthält 146 von Trivy erkannte Einträge aus npm, Corepack und Yarn einschließlich transitiver Pakete. Eine vollständige Liste aller von Trivy erkannten Pakete steht im Baselinereport; das finale Inventar listet die **88 Debian-Pakete** und **101 Anwendungsabhängigkeiten**. Das Inventarskript prüft die tatsächliche Abwesenheit sämtlicher Paketmanager-Kommandos und der globalen Paket-/Header-Verzeichnisse.

Die Stufen `builder` und `production-dependencies` behalten npm und alle nötigen Build-Werkzeuge; `npm ci` nutzt dasselbe unveränderte Lockfile mit Integritätsprüfung und deaktivierten Installationsskripten. Nur Node-Binary, `dist`, Produktionsabhängigkeiten, Manifeste und Healthcheck werden übernommen. Ein separater, digestfixierter Debian-Root übernimmt die Runtime. Es werden keine npm-Dateien aus bereits geerbten Node-Layern gelöscht.

Der Systemzertifikatsspeicher wird in `system-certificates` aus Debian `ca-certificates=20250419~deb12u2` erzeugt. Nur `/etc/ssl/certs`, `/usr/share/ca-certificates` und `/etc/ca-certificates.conf` werden kopiert: **148 parsebare CA-Zertifikate** sind nachgewiesen. OpenSSL-CLI und die allein dafür benötigte `libssl3` werden nicht übernommen. `ca-certificates` ist deshalb kein installiertes dpkg-Paket in der Runtime, sondern ein explizit übernommenes Datenartefakt. Node enthält außerdem seinen eigenen Root-Truststore und seine eingebettete TLS-Implementierung; TLS-Prüfungen werden nicht deaktiviert.

Zum HTTPS-Bootstrap der Debian-Stufe wird der Root-Truststore direkt aus dem digestfixierten Node-Binary extrahiert. Der finale Debian-Truststore ersetzt anschließend dieses Bootstrap-Bundle. `ldd` prüft die notwendigen dynamischen Bibliotheken, zusätzlich wird natives SQLite geöffnet. Kein nicht benötigtes `libatomic1` wird hinzugefügt; auf der tatsächlich getesteten Plattform linux/amd64 ist es keine dynamische Node-Abhängigkeit.

Non-Root UID/GID 1000, Datenverzeichnis 0700, Volume-Pfad, Healthcheck, SIGTERM und direkter Node-Start bleiben erhalten. Runtime-Code und Abhängigkeiten bleiben root-owned. Der Non-Root-Benutzer hat jetzt zusätzlich `/usr/sbin/nologin` als Shell. Read-only-Root, keine Capabilities und `no-new-privileges` wurden in den Smoke-Tests unverändert verwendet.

## Basisimage und Debian-Sicherheitsupdates

Die Registry wurde direkt mit `docker buildx imagetools inspect` geprüft. Der aktuelle Bookworm-Slim-Root ist weiterhin der Stand 23.11.2026; ein bloßer erneuter Pull würde die anschließend erschienenen Sicherheitsupdates nicht einspielen. Der aktuelle Node-24-Tag liefert dagegen Node 24.24.0. Festgelegt sind:

| Quelle | Fixierter Multiarch-Index |
| --- | --- |
| `node:24.24.0-bookworm-slim` | `sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8` |
| `debian:bookworm-slim` | `sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e` |

Die Runtime bleibt ABI-kompatibel auf Debian 12 / glibc. APT bezieht Bookworm, Bookworm Updates und Bookworm Security ausschließlich aus dem unveränderlichen Snapshot **20261209T200000Z**. HTTPS und Debian-Release-Signaturen bleiben aktiv. `check-valid-until=no` erlaubt die spätere Reproduktion historischer Snapshot-Metadaten; es deaktiviert weder Signaturen noch TLS. `APT::Update::Error-Mode=any` verhindert, dass ein fehlgeschlagenes Indexupdate unbemerkt akzeptiert wird.

Das [vollständige Buildprotokoll](docker-build.log) zeigt **16 aktualisierte Pakete** und anschließend **0 ausstehende Updates**. Ein zusätzlicher [Abgleich mit den Live-Debian-Repositories](live-security-update-check.txt) in einem kurzlebigen separaten Prüfcontainer bestätigt ebenfalls **0 ausstehende Updates**. Dieser Live-Abgleich verändert weder Image noch Snapshot-Konfiguration.

| Binärpaket | Vorher | Nachher |
| --- | --- | --- |
| `bsdutils` | `1:2.38.1-5+deb12u3` | `1:2.38.1-5+deb12u4` |
| `libblkid1` | `2.38.1-5+deb12u3` | `2.38.1-5+deb12u4` |
| `libc-bin` | `2.36-9+deb12u14` | `2.36-9+deb12u15` |
| `libc6` | `2.36-9+deb12u14` | `2.36-9+deb12u15` |
| `libmount1` | `2.38.1-5+deb12u3` | `2.38.1-5+deb12u4` |
| `libpam-modules` | `1.5.2-6+deb12u2` | `1.5.2-6+deb12u3` |
| `libpam-modules-bin` | `1.5.2-6+deb12u2` | `1.5.2-6+deb12u3` |
| `libpam-runtime` | `1.5.2-6+deb12u2` | `1.5.2-6+deb12u3` |
| `libpam0g` | `1.5.2-6+deb12u2` | `1.5.2-6+deb12u3` |
| `libsmartcols1` | `2.38.1-5+deb12u3` | `2.38.1-5+deb12u4` |
| `libuuid1` | `2.38.1-5+deb12u3` | `2.38.1-5+deb12u4` |
| `libzstd1` | `1.5.4+dfsg2-5` | `1.5.4+dfsg2-5+deb12u1` |
| `mount` | `2.38.1-5+deb12u3` | `2.38.1-5+deb12u4` |
| `util-linux` | `2.38.1-5+deb12u3` | `2.38.1-5+deb12u4` |
| `util-linux-extra` | `2.38.1-5+deb12u3` | `2.38.1-5+deb12u4` |
| `zlib1g` | `1:1.2.13.dfsg-1` | `1:1.2.13.dfsg-1+deb12u1` |

Die 51 OS-Befunde mit Fix-Version verschwinden vollständig; die 28 npm-Befunde verschwinden mit den globalen Paketmanagern. Die übrigen 204 Paket/CVE-Kombinationen entsprechen exakt dem ursprünglichen Bestand ohne Fix-Version. Statusverteilung: **133 affected**, **57 fix_deferred**, **14 will_not_fix**. Es wurden weder Pakete aus Testing/Unstable gemischt noch eigene ungetestete Distributionspatches eingebaut.

Digest, Snapshot, Lockfile und Integritätshashes legen die Eingaben fest. Ein bitidentischer Build wird wegen Zeitstempeln/Buildmetadaten nicht behauptet. Künftige Sicherheitsupdates benötigen ein bewusstes Update von Digest bzw. Snapshot; der eingefrorene Stand aktualisiert sich nicht selbst.

## CVE-2023-45853 und weitere überprüfte Zuordnungen

Der [Debian Security Tracker für CVE-2023-45853](https://security-tracker.debian.org/tracker/CVE-2023-45853) unterscheidet Quell- und Binärpakete. Bookworm `src:zlib` wird weiter als vulnerable/ignored geführt, weil der betroffene Code unter `contrib/minizip` in dieser Version **nicht gebaut und nicht als Binärpaket ausgeliefert wird**. MiniZip wird separat aus `src:minizip` gebaut. Eine Aktualisierung von `zlib1g` beseitigt deshalb den quellenbasierten Scannerhinweis nicht.

Das tatsächlich installierte `zlib1g` enthielt vorher `libz.so.1.2.13`, dessen Symlink und Dokumentation; dieselbe Inhaltsart liegt nach dem Update vor. Es enthält keine MiniZip-Bibliothek und kein MiniZip-Werkzeug. Weder MiniZip/pyminizip-Pakete noch entsprechend benannte Dateien wurden im Runtime-Baum gefunden. Damit fehlt der betroffene MiniZip-Einstiegspunkt `zipOpenNewFileInZip4_64` für dieses Debian-Paket. Nachweise: [ursprünglicher Paketinhalt](original-package-content.txt), [finaler Paketinhalt und Node-Linkage](runtime-linkage.txt), [Paketinventar](runtime-inventory.json). Bewertung: **nicht betroffen für das geprüfte zlib1g-Binärpaket**, keine pauschale Freigabe beliebiger zlib-/MiniZip-Versionen.

Weitere eng begrenzte Bewertungen:

| CVE / Paket | Bewertung und Beleg |
| --- | --- |
| CVE-2026-16742 / libsystemd0, libudev1 | [Tracker](https://security-tracker.debian.org/tracker/CVE-2026-16742): betroffen ist systemd-homed. Weder systemd-homed noch homectl sind enthalten; die Bibliothekspakete liefern den Dienst nicht. Für diese beiden Pakete nicht relevant. |
| CVE-2025-69720 / libtinfo6, ncurses-base | [Tracker](https://security-tracker.debian.org/tracker/CVE-2025-69720): Fehler in infocmp. Die beiden Pakete enthalten das Binary nicht. **ncurses-bin enthält infocmp und bleibt ausdrücklich offen**; die Anwendung ruft es nicht auf. |
| CVE-2026-9538 / perl-base | [Tracker](https://security-tracker.debian.org/tracker/CVE-2026-9538): betroffen ist das Modul Archive::Tar. Das installierte perl-base enthält es nicht; die Suche im installierten Baum findet kein Archive/Tar.pm. Für dieses Paket nicht relevant. |

Belege: [Systemd-/Ncurses-Paketinhalt](applicability-package-content.txt), [Perl-Paketinhalt](perl-package-content.txt). Diese sechs Paket/CVE-Zuordnungen werden ausschließlich dokumentiert; die Rohzählung bleibt **204**. Die verbleibenden 198 Befunde werden ohne zusätzliche Einzelfallbelege nicht als irrelevant erklärt. Kein VEX- oder Ignore-Filter wird auf Trivy angewandt.

Die acht High-Befunde im Rohscan sind:

| Paket | CVE | Umgang |
| --- | --- | --- |
| `gzip` | CVE-2026-41992 | Keine Fix-Version; offen |
| `libacl1` | CVE-2026-54369 | Keine Fix-Version; offen |
| `libsystemd0` | CVE-2026-16742 | Betroffene Komponente nicht installiert; siehe Einzelbewertung |
| `libtinfo6` | CVE-2025-69720 | Betroffenes Binary liegt in ncurses-bin; dort weiterhin offen |
| `libudev1` | CVE-2026-16742 | Betroffene Komponente nicht installiert; siehe Einzelbewertung |
| `ncurses-base` | CVE-2025-69720 | Betroffenes Binary liegt in ncurses-bin; dort weiterhin offen |
| `ncurses-bin` | CVE-2025-69720 | Keine Fix-Version; offen |
| `perl-base` | CVE-2026-9538 | Betroffene Komponente nicht installiert; siehe Einzelbewertung |

Gzip-, ACL- und infocmp-Risiken sowie die übrigen ungeklärten Befunde bleiben als Restrisiken bestehen. Die getesteten Anwendungsendpunkte rufen diese Werkzeuge nicht auf; daraus folgt keine generelle Nichtbetroffenheit bei künftig anderem Code oder einer vorausgehenden Codeausführung. OS-Mindestbestand wird nicht nur für eine niedrigere Scannerzahl entfernt. SSRF, Owner-Isolation, Quoten und Body-Limits bleiben unverändert.

## Image-Größe und Identität

Es werden zwei tatsächlich gemessene Metriken angegeben, weil Docker Desktop und Trivy unterschiedliche Größenwerte liefern. Die Reduktion der Befunde bedeutet nicht automatisch eine Reduktion jeder Größenmetrik.

| Messwert (Byte) | Vorher | Nachher | Änderung |
| --- | ---: | ---: | ---: |
| `docker image inspect .Size` | 86,531,469 | 89,819,141 | +3,287,672 (+3.80 %) |
| `Trivy Metadata.Size` | 266,068,480 | 261,901,312 | -4,167,168 (-1.57 %) |

Die Engine-Metrik steigt also um rund 3,29 MB; Trivys Größenwert fällt um rund 4,17 MB. Sicherheitsupdates erzeugen zusätzliche Debian-Layer; diese enthalten weiterhin ältere Dateien aus dem fixierten Basislayer. Die Node-/Paketmanager-Layer werden dagegen vollständig vermieden. Es wird keine allgemeine Größenersparnis behauptet.

Ausgangstag: `eyedia-mcp:hardening-local`, ID `sha256:9c3c7de3fceee6461424479b869d99f935abec60efeb31191669bf979b30a1ee`.

Neuer separater Tag: **`eyedia-mcp:vulnerability-remediated-20261209`**, ID `sha256:b3e4ba0d5bdd7514535ba36d46efe5c65235430302593d2fc631e06d298e6336`.

Vollständige Metadaten: [vorher](original-image.json), [nachher](remediated-image.json). Der Ausgangstag wurde nicht überschrieben.

## Validierung

| Prüfung | Ergebnis |
| --- | --- |
| Vollständige lokale Regression | **192/192**, 12 Dateien; unveränderte Tests |
| Regression im neuen Linux-Builder, Node 24.24.0 | **192/192**, 12 Dateien; `--network none` |
| Typecheck und TypeScript-Build | erfolgreich |
| Docker-Build | erfolgreich; kompiliertes ESM, Node-Syntax, Serverimport, natives SQLite |
| Node-Linkage | alle dynamischen Bibliotheken auflösbar |
| Runtime-Inventar | UID 1000, 101 Anwendungspakete, 88 OS-Pakete, 148 CA-Zertifikate; keine globalen Paketmanager oder Development-Pakete |
| Healthcheck | healthy in beiden Startzyklen |
| MCP HTTP | initialize, Tools, Resources, Templates, Prompt, Cache-Abruf und Owner-Isolation erfolgreich |
| MCP stdio | echter Handshake, Discovery, Resource- und Tool-Aufruf erfolgreich |
| A2A | Karte und SendMessage erfolgreich |
| SSRF und HTTP-Body-Limits | Loopback-Aufrufe blockiert, übergroße Requests mit 413 abgewiesen |
| Persistenz | gleicher Report und persistierte Quoten nach Container-Neuerstellung |
| Graceful Shutdown | beide HTTP-Zyklen Exit 0, kein OOM-Kill |
| Trivy vorher/nachher | gleiche Version und identischer Datenbankhash; keine Filter; 79 behebbare Befunde verschwunden |
| Live-APT-Abgleich | 0 ausstehende Updates |
| `git diff --check` | erfolgreich |

Nachweise: [Smoke-Ergebnisse](container-smoke.json), [Runtime-Inventar](runtime-inventory.json), [Validierungszusammenfassung](validation.json), [Buildprotokoll](docker-build.log).

Die Smoke-Tests liefen mit read-only Root, UID 1000, ohne Capabilities, mit `no-new-privileges` und ohne externes Netzwerk. Eigene Fixture-Daten wurden ausschließlich in einem temporären Testvolume gespeichert; Testcontainer und Testvolume wurden entfernt. Reale Provider-Schlüssel und produktive Volumes wurden nicht verwendet. Ein erster lokaler Testlauf innerhalb der Sandbox hatte 191/192 mit einem HTTP-Child-Exit-Fehler; derselbe unveränderte Test bestand anschließend außerhalb der Sandbox und im Linux-Builder.

Grenzen: Ausgeführt wurde linux/amd64. Die gepinnten Images bieten weitere Plattformen, für die hier kein Ausführungsnachweis behauptet wird. Die Provider-Kommunikation wird durch Fixtures ersetzt; keine Live-PageSpeed-Aufrufe. Graceful Shutdown ist für abgeschlossene Cache-Requests geprüft, nicht für produktive Langläufer. Healthcheck ist Liveness. Native Node-Bibliotheken und nicht von Trivy erkannte oder noch unbekannte Schwachstellen bleiben außerhalb einer Garantie der CVE-Freiheit.

## Reproduktion

```sh
npm test -- --silent
npm run typecheck
npm run build
docker build --progress=plain -t eyedia-mcp:vulnerability-remediated-20261209 .
docker build --target builder -t eyedia-mcp:remediation-builder-20261209 .
docker run --rm --network none --entrypoint npm eyedia-mcp:remediation-builder-20261209 test -- --silent
node docker/verify-container.mjs eyedia-mcp:vulnerability-remediated-20261209 docs/security/remediation-2026-12-09/container-smoke.json
docker run --rm -i --network none --read-only --entrypoint node eyedia-mcp:vulnerability-remediated-20261209 --input-type=module < docker/inventory-container.mjs
```

Für einen erneuten Nachscan mit der aufbewahrten lokalen DB, in eine separate neue Datei:

```sh
docker save -o /tmp/eyedia-remediation-after.tar eyedia-mcp:vulnerability-remediated-20261209
docker run --rm --network none \
  -v /tmp/eyedia-remediation-after.tar:/scan/image.tar:ro \
  -v eyedia-trivy-frozen-20261209:/frozen \
  aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36 \
  image --cache-dir /frozen --skip-db-update --offline-scan \
  --input /scan/image.tar --scanners vuln --format json --quiet --list-all-pkgs \
  > /tmp/eyedia-trivy-after-repeat.json
python3 docker/analyze-trivy.py \
  docs/security/remediation-2026-12-09/trivy-before.json \
  /tmp/eyedia-trivy-after-repeat.json /tmp/eyedia-trivy-comparison
```

Die eingefrorene DB bleibt zur Reproduktion im lokalen Volume; sie wird nicht ins Repository oder Runtime-Image kopiert. Ohne dieses Volume lässt sich der exakte Datenbankstand nicht allein aus einem späteren Download rekonstruieren. Die ursprüngliche `trivy-cache`-DB wurde nicht verändert. Image-Archive liegen unter `/tmp/eyedia-remediation-before.tar` und `/tmp/eyedia-remediation-after.tar`.

Ein npm-Audit der Anwendung kann weiterhin in der Production-Dependency-Stufe durchgeführt werden. Im finalen Image ist npm absichtlich nicht verfügbar; das Inventar prüft die installierten Paketdateien direkt.

## Geänderte Dateien in dieser Aufgabe

- `Dockerfile`: neues digestfixiertes Node-Image, separates Debian-Runtime-OS, Snapshot-Sicherheitsupdates und getrennte Zertifikatserzeugung; ausschließlich benötigte Artefakte in der Runtime.
- `docker/inventory-container.mjs`: Inventar ohne Runtime-npm; Abwesenheitsprüfung für Paketmanager/Buildheader, OS-Inventar, Node-Komponenten und CA-Validierung.
- `docker/verify-container.mjs`: optionaler dritter Parameter für den Ergebnisdateipfad, damit frühere Nachweise erhalten bleiben.
- `docker/analyze-trivy.py`: vollständige wiederholbare Normalisierung/Gruppierung und Vergleich von Trivy-Reports.
- `docs/security/remediation-2026-12-09/`: dieser Bericht und die verlinkten Originalmessungen, Gruppierungen, Einzelbewertungen und Nachweise.

Keine Änderung an Anwendungsquellcode, Tests, `package.json` oder `package-lock.json`. Ihre unveränderten SHA-256-Werte stehen in [validation.json](validation.json). Die älteren Hardening-Dokumente sind historische Nachweise; die dortige Runtime mit npm wird durch die hier dokumentierte Architektur abgelöst.

## Paketübersicht aller Befunde

Diese Tabelle fasst sämtliche Pakete mit ursprünglichen oder verbleibenden Befunden zusammen. Die vollständige Aufteilung nach CVE, Severity, Fix-Version und Herkunft bleibt in den CSV-/JSON-Dateien erhalten. Fix-Versionen sind die Angaben des **ursprünglichen** Reports; kein Eintrag bedeutet keine ausgewiesene Fix-Version.

| Herkunft / Paket | Vorher | Nachher | Ausgewiesene Fix-Versionen vorher |
| --- | ---: | ---: | --- |
| global-package-manager / `glob` | 3 | 0 | 14.0.2, 13.0.7; 14.0.6 |
| global-package-manager / `minimatch` | 2 | 0 | 11.0.1; 11.0.8 |
| global-package-manager / `tar` | 23 | 0 | 7.5.24; 8.0.0; 8.0.2 |
| operating-system / `apt` | 1 | 1 | — |
| operating-system / `bash` | 1 | 1 | — |
| operating-system / `bsdutils` | 7 | 3 | 2.38.1-5+deb12u4 |
| operating-system / `coreutils` | 5 | 5 | — |
| operating-system / `dash` | 2 | 2 | — |
| operating-system / `diffutils` | 1 | 1 | — |
| operating-system / `dpkg` | 1 | 1 | — |
| operating-system / `gcc-12-base` | 7 | 7 | — |
| operating-system / `gpgv` | 5 | 5 | — |
| operating-system / `gzip` | 2 | 2 | — |
| operating-system / `libacl1` | 2 | 2 | — |
| operating-system / `libapt-pkg6.0` | 1 | 1 | — |
| operating-system / `libattr1` | 1 | 1 | — |
| operating-system / `libblkid1` | 7 | 3 | 2.38.1-5+deb12u4 |
| operating-system / `libbz2-1.0` | 1 | 1 | — |
| operating-system / `libc-bin` | 34 | 30 | 2.36-9+deb12u15 |
| operating-system / `libc6` | 34 | 30 | 2.36-9+deb12u15 |
| operating-system / `libgcc-s1` | 7 | 7 | — |
| operating-system / `libgcrypt20` | 2 | 2 | — |
| operating-system / `libgnutls30` | 9 | 9 | — |
| operating-system / `liblzma5` | 3 | 3 | — |
| operating-system / `libmount1` | 7 | 3 | 2.38.1-5+deb12u4 |
| operating-system / `libp11-kit0` | 2 | 2 | — |
| operating-system / `libpam-modules` | 5 | 3 | 1.5.2-6+deb12u3 |
| operating-system / `libpam-modules-bin` | 5 | 3 | 1.5.2-6+deb12u3 |
| operating-system / `libpam-runtime` | 5 | 3 | 1.5.2-6+deb12u3 |
| operating-system / `libpam0g` | 5 | 3 | 1.5.2-6+deb12u3 |
| operating-system / `libseccomp2` | 7 | 7 | — |
| operating-system / `libsmartcols1` | 7 | 3 | 2.38.1-5+deb12u4 |
| operating-system / `libstdc++6` | 7 | 7 | — |
| operating-system / `libsystemd0` | 6 | 6 | — |
| operating-system / `libtasn1-6` | 1 | 1 | — |
| operating-system / `libtinfo6` | 3 | 3 | — |
| operating-system / `libudev1` | 6 | 6 | — |
| operating-system / `libuuid1` | 7 | 3 | 2.38.1-5+deb12u4 |
| operating-system / `libzstd1` | 1 | 0 | 1.5.4+dfsg2-5+deb12u1 |
| operating-system / `login` | 3 | 3 | — |
| operating-system / `mount` | 7 | 3 | 2.38.1-5+deb12u4 |
| operating-system / `ncurses-base` | 3 | 3 | — |
| operating-system / `ncurses-bin` | 3 | 3 | — |
| operating-system / `passwd` | 3 | 3 | — |
| operating-system / `perl-base` | 6 | 6 | — |
| operating-system / `sysvinit-utils` | 1 | 1 | — |
| operating-system / `tar` | 5 | 5 | — |
| operating-system / `util-linux` | 7 | 3 | 2.38.1-5+deb12u4 |
| operating-system / `util-linux-extra` | 7 | 3 | 2.38.1-5+deb12u4 |
| operating-system / `zlib1g` | 3 | 1 | 1:1.2.13.dfsg-1+deb12u1 |
