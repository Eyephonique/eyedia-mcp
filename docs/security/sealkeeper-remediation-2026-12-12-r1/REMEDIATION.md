# SealKeeper – minimale Sicherheitskorrekturen, 12. Dezember 2026

**Technische Prüfungen bestanden. Keine Produktionsfreigabe.** Die Source-Identität steht in `CURRENT-CANDIDATE.sha256`; lokale Rohdaten und `remediation-summary.json` belegen die folgenden Ergebnisse.

## Korrekturen

- Zod von 3.25.76 auf exakt 4.6.7 aktualisiert. Das SDK unterstützt Zod 4. Zusätzlich werden die betroffenen Arrays vor der SDK-Validierung begrenzt: höchstens 16 Initialize-Icons und 8 Größenangaben je Icon. Übergroße Metadaten erhalten HTTP 400 / JSON-RPC `-32602`, bevor eine MCP-Session oder ein SDK-Server erzeugt wird. Normale Initialize-Anfragen bleiben gültig. Authentifizierung und bestehende Rate Limits bleiben unverändert.
- Die Grenze schließt den konkret nachgewiesenen Fehlerakkumulationspfad ein; sie behauptet keine allgemeine DoS-Freiheit. Die neue Grenze gilt am öffentlichen HTTP-MCP-Einstieg. Lokales stdio wird dadurch nicht mit einer neuen HTTP-Policy versehen.
- Den kompatiblen transitiven cross-spawn-Eintrag im Lockfile von 7.0.6 auf 7.1.2 aktualisiert. Damit sind auch die Windows-spezifischen Advisories nicht mehr im Dependency-Audit enthalten; keine Plattform-Ausnahme wird dafür benötigt.
- Vitest von 3.2.7 auf exakt 5.1.2 aktualisiert; die beanstandeten alten Testwerkzeuge sind damit ersetzt. Notwendige kleine Testanpassungen betreffen Zods Record-Signatur, den sicheren `res.end()`-Aufruf und einen von Mock-Resets unabhängigen Zähler für den bereits vorhandenen Listen-Stub. Keine fachliche Assertion wurde gestrichen.
- Vitest sucht explizit alle `src/**/*.test.ts`. Alte kompilierte Kopien in `dist` sind historische Buildausgaben und keine weiteren maßgeblichen Tests. Alle ursprünglichen 147 Quelltests bleiben enthalten; 14 zusätzliche Fälle prüfen die neuen Eingabegrenzen und den tatsächlichen HTTP-Handler. Es wird kein Quelltest übersprungen.
- tsx bleibt auf 4.23.15, wird aber korrekt als Laufzeitabhängigkeit deklariert. Der Docker-Build verwendet ausschließlich das Lockfile mit `npm ci`; kein nachträgliches `npm install` verändert mehr den Runtime-Dependency-Graphen.
- Docker erhält eine minimale Laufzeitstufe auf derselben Alpine-Familie und mit derselben Node-22-Laufzeit. Node- und Alpine-Basis sind per Digest fixiert. Nur Node, benötigte Systembibliotheken, Produktionsabhängigkeiten und die sieben tatsächlichen Produktions-Quelldateien werden übernommen. npm, Vitest, TypeScript, tinypool und Testquellen werden nicht mit ausgeliefert. Standardbenutzer ist `1000:1000` statt root.

Es gibt keine neuen Features, Telemetrie-Arbeiten oder Infrastrukturänderungen.

## Nachweise

| Prüfung | Ergebnis |
|---|---|
| Gesamte Quelltests, Node 24 | 161/161 bestanden |
| Gesamte Quelltests, Node 22.24.0 | 161/161 bestanden |
| Gesamte Quelltests, getrenntes Node-22-Alpine-Testimage | 161/161 bestanden |
| TypeScript Typecheck auf Node 22 und 24 | jeweils Exit 0 |
| Compilerbuild in neuem isoliertem Ausgabepfad | Exit 0 |
| Vollständiger npm-Audit inkl. Entwicklungsabhängigkeiten | 0 Befunde, Exit 0 |
| Produktiver npm-Audit | 0 Befunde, Exit 0 |
| Vollständiger Runtime-Image-Scan, OS und Libraries, ungefiltert | 0 Befunde, Exit 0 |
| Echter Serverstart unter Node 22/Linux als UID 1000 | bestanden |
| Gültiges MCP-Initialize einschließlich Icon-Metadaten | HTTP 200, bestanden |
| Öffentliches Initialize mit 4096 ungültigen Icons | vor SDK-Verarbeitung HTTP 400 / `-32602`, bestanden |
| A2A-Card 0.3.0, `message/send`, ungültiger Bearer | bestanden |
| Runtime ohne npm/Testwerkzeuge; Lockfile identisch zum Repository | bestanden |

Neues Runtime-Image: `eyedia-mcp:sealkeeper-secfix-20261212-r1`, Identität `sha256:767a4b44febe709e288b697110b7aaf099e6cc45de265fb95c328f729ec1daef`.

Die Linux-Tests laufen bewusst in einem getrennten Testimage mit Entwicklungsabhängigkeiten. Die tatsächliche Produktionslaufzeit wurde separat aus dem bereinigten Image gestartet. Alle Container waren eigene kurzlebige Testressourcen, ohne externes Netzwerk, Host-Ports, bestehende Volumes oder Docker-Socket. Die Dateisysteme liefen schreibgeschützt mit eigenem begrenztem temporärem Speicher. Es gab keine Produktions- oder externen Audit-Anfragen.

Der Scanner ist derselbe vorhandene Trivy 0.77.0 wie beim Vorher-Nachweis. Die Datenbank wurde bytegleich in einen eigenen neuen Cache kopiert. Somit stehen **59 ungefilterte Vorher-Meldungen gegen 0 Nachher-Meldungen mit derselben Datenbank**. Alle Schweregrade und ungefixten Befunde wurden geprüft; keine Ignore-Datei, Severity-Ausnahme oder VEX-Unterdrückung wurde eingeführt. Der Scan inventarisiert 19 Alpine- und 106 Node-Pakete. Sein Hinweis zur fehlenden Alpine-3.25-EOL-Metadatenliste bleibt in den Rohdaten erhalten. Null Scannerbefunde sind keine Behauptung absoluter Sicherheitsfreiheit.

## Ehrliche Zwischenstände und Evidence

Der erste Testlauf nach Vitest 5 sammelte zusätzlich unveränderte historische `dist`-Tests ein. Außerdem zeigte sich eine veränderte Mock-Zählerbehandlung. Die kanonische Testkonfiguration und die typisierten Fixtures wurden entsprechend korrigiert, ohne alte Buildausgaben zu überschreiben oder echte Quelltests zu deaktivieren.

Die ersten Linux-Runner-Versuche scheiterten an schreibgeschützten Standardpfaden für Vitests neuen Sicherheits-Token bzw. seinen JSON-Reporter. Der endgültige Lauf verwendet den eigenen temporären XDG-Zustand und eine explizite temporäre Ergebnisdatei. Token-Inhalte wurden weder gelesen noch exportiert; es wurde keine Authentifizierung abgeschaltet. Die erfolglosen Versuche bleiben als getrennte Logs erhalten und werden nicht als bestandene Tests ausgegeben.

Vor Änderungen wurden die betroffenen ursprünglichen Quellen, Paketdateien und der Dockerfile unter `before/` bytegleich gesichert. Historische Berichte, Scannerbefunde, alte Images und ursprüngliche Test-JSONs wurden nicht überschrieben. Frühere Source-Hashes gehören weiterhin zum damaligen Stand und sind über die Snapshots rekonstruierbar; die neuen Hashes gehören ausschließlich zur Sicherheitskorrektur. Das zuvor vorbereitete Release-Patch und dessen Quellmanifest sind damit historisch und dürfen nicht als aktueller Kandidat verwendet werden.

## Übergabe und noch notwendiger Betriebsschritt

Die bereits autorisierten Git-Schritte werden auf einem separaten Integrationsbranch vorbereitet; ein separater lokaler Delivery-Nachweis hält den tatsächlich erstellten Commit und Push fest. Main und Produktion werden dadurch nicht stillschweigend aktualisiert. Rohdaten, historische Snapshots, Scanner-Caches, Download-Artefakte und Finder-Dateien gehören nicht zum vorgesehenen Commit. Für das Review genügen die aktuellen Source-/Lockfile-Änderungen, dieser bereinigte Bericht und das aktuelle Quellmanifest.

Der geschützte Release-Kandidat und der ältere SealKeeper-Worktree bleiben unangetastet. Unbekannte AWS-Staging-Ressourcen wurden weder enumeriert noch verändert. Da kein separater Staging-Pfad identifiziert ist, wird keine eigenständige Identitätsprüfung unbekannter Staging-Arbeit behauptet.

**Weiterhin erforderlich vor Produktion:** das tatsächliche Betreiberverfahren mit eindeutigem Ziel sowie der bisherige freigegebene Image-Digest und der dazugehörige Rollback-Befehl. Diese Angaben wurden in den lesend erreichbaren Quellen nicht gefunden. Es werden keine Produktions-Secrets oder `.env`-Inhalte benötigt. Ohne diese Betriebsdaten erfolgt weder ein erfundenes Deployment noch eine eigenmächtige Produktionsfreigabe.
