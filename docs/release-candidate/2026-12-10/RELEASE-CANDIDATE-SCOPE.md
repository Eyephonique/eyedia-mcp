# Release Candidate Scope – 10.12.2026

## Git-Baseline

HEAD: `f2d59e76fd241b41c8bb0c46050247395dc558cd`; Branch: `main`; Index: leer. Die vormals dokumentierten 155 Statuszeilen plus der seitdem erstellte Release-Readiness-Bericht ergeben beim Start dieser Vorbereitung 156 Zeilen (13 geändert, 143 unversioniert). Kein vorhandener Pfad wurde zurückgesetzt oder gestaged.

Alle folgenden Pfade stammen aus diesem Start-Snapshot. Die vollständigen Statuscodes, Einzelhashes und aktuellen Statuszeilen stehen in [GIT-REVIEW.json](GIT-REVIEW.json). Alle Dateien bleiben außerhalb des Container-Runtime-Images, sofern die Tabelle sie nicht ausdrücklich als Runtime-Datei nennt.

## Abgrenzung

- Produktcode umfasst bestehende Website-Tools, A2A, PageSpeed, SSRF, SQLite, Shutdown und Trace Context. Tests und Fixtures bleiben im Repository, werden aber durch den Multi-Stage-Build ausgeschlossen.
- Konfiguration umfasst Build-/Runtime-Manifeste, Compose, `.env.example` und Ignore-Regeln. Das Beispiel enthält nur Platzhalter; echte `.env`-/PEM-Dateien sind nicht Bestandteil des Kandidaten.
- Dokumentation und historische Evidenz bleiben bytegenau erhalten. `.DS_Store`-Dateien, absolute Entwicklerpfade in Logs/Berichten, Scanner-Cache/DB, Docker-Archive und temporäre Dateien sind nicht Teil eines zu veröffentlichenden Release-Pakets.
- Die drei `.DS_Store`-Dateien sind lokale Artefakte und ausdrücklich ausgeschlossen. Vier historische Correlation-Testlogs sowie der Readiness-Bericht enthalten den lokalen Benutzerpfad; sie werden nicht überschrieben. Vor externer Verteilung nur separat sanitierte Kopien verwenden.
- `trivy-website-mcp-report.json` bleibt als ursprünglicher Sicherheitsreport erhalten, ist Evidenz und wird nicht in das Runtime-Image kopiert.

## Vollständiger Status-Scope

| Status | Kategorie | Pfad | Kandidatenentscheidung |
| --- | --- | --- | --- |
| ` M` | configuration / manifest | `.env.example` | candidate config; review values; do not include local secrets |
| ` M` | configuration / manifest | `.gitignore` | candidate config; review values; do not include local secrets |
| ` M` | configuration / manifest | `Dockerfile` | candidate config; review values; do not include local secrets |
| ` M` | other | `README.md` | manual release review required |
| ` M` | configuration / manifest | `package-lock.json` | candidate config; review values; do not include local secrets |
| ` M` | configuration / manifest | `package.json` | candidate config; review values; do not include local secrets |
| ` M` | product code / fixture | `src/a2a.ts` | candidate source; fixture retained for contract regression |
| ` M` | product code / fixture | `src/index.ts` | candidate source; fixture retained for contract regression |
| ` M` | tests | `src/monitoring.test.ts` | retain in repository; not copied to runtime image |
| ` M` | product code / fixture | `src/monitoring.ts` | candidate source; fixture retained for contract regression |
| ` M` | product code / fixture | `src/server.ts` | candidate source; fixture retained for contract regression |
| ` M` | tests | `src/ssrf.test.ts` | retain in repository; not copied to runtime image |
| ` M` | product code / fixture | `src/ssrf.ts` | candidate source; fixture retained for contract regression |
| `??` | local artifact | `.DS_Store` | exclude from release; Finder metadata |
| `??` | configuration / manifest | `.dockerignore` | candidate config; review values; do not include local secrets |
| `??` | other | `MCP_SERVER_GRUNDLAGEN.md` | manual release review required |
| `??` | configuration / manifest | `compose.pagespeed.yaml` | candidate config; review values; do not include local secrets |
| `??` | operator validation tooling | `docker/analyze-trivy.py` | retain for reproducible local acceptance; not copied to runtime image |
| `??` | runtime healthcheck | `docker/healthcheck.mjs` | included in runtime image |
| `??` | operator validation tooling | `docker/inventory-container.mjs` | retain for reproducible local acceptance; not copied to runtime image |
| `??` | operator validation tooling | `docker/probe-container.mjs` | retain for reproducible local acceptance; not copied to runtime image |
| `??` | operator validation tooling | `docker/probe-correlation.mjs` | retain for reproducible local acceptance; not copied to runtime image |
| `??` | operator validation tooling | `docker/seed-pagespeed.mjs` | retain for reproducible local acceptance; not copied to runtime image |
| `??` | operator validation tooling | `docker/verify-container.mjs` | retain for reproducible local acceptance; not copied to runtime image |
| `??` | operator validation tooling | `docker/verify-correlation.mjs` | retain for reproducible local acceptance; not copied to runtime image |
| `??` | local artifact | `docs/.DS_Store` | exclude from release; Finder metadata |
| `??` | historical evidence | `docs/correlation/2026-12-10/.env.example.diff` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | documentation | `docs/correlation/2026-12-10/README.md` | repository documentation; not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/SHA256SUMS` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-image.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/.env.example` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/Dockerfile` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/package-lock.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/package.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/src/a2a.ts` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/src/connectors/pagespeed.ts` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/src/index.ts` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/src/monitoring.ts` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/src/pagespeed/service.ts` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/src/pagespeed/store.ts` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/src/server.ts` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-source/src/ssrf.ts` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline-tests.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/baseline.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/build.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/builder-build.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/container-correlation.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/container-correlation.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/container-events.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/container-smoke.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/container-smoke.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/docker-build.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/example-trace.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/frozen-db-volume.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/http-trace-tests.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/image-after.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/image-before.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/linux-tests.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/regression-first.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/runtime-inventory.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/security-comparison.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/security-validation.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/src-a2a.ts.diff` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/src-connectors-pagespeed.ts.diff` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/src-index.ts.diff` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/src-monitoring.ts.diff` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/src-pagespeed-service.ts.diff` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/src-pagespeed-store.ts.diff` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/src-server.ts.diff` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/src-ssrf.ts.diff` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/tests.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/trivy-after.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/trivy-before.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/trivy-db.txt` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/typecheck.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/correlation/2026-12-10/validation.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | documentation | `docs/pagespeed-connector-v1.md` | repository documentation; not runtime image |
| `??` | documentation | `docs/pagespeed-logql.md` | repository documentation; not runtime image |
| `??` | documentation | `docs/release-readiness-2026-12-10.md` | repository documentation; not runtime image |
| `??` | local artifact | `docs/security/.DS_Store` | exclude from release; Finder metadata |
| `??` | documentation | `docs/security/container-hardening-2026-12-09.md` | repository documentation; not runtime image |
| `??` | historical evidence | `docs/security/container-image-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/container-npm-audit-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/container-runtime-inventory-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/container-smoke-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | documentation | `docs/security/dependency-remediation-2026-12-09.md` | repository documentation; not runtime image |
| `??` | historical evidence | `docs/security/npm-audit-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/npm-audit-production-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/npm-audit-vitest-after-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/npm-audit-vitest-before-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/npm-audit-vitest-production-after-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/npm-audit-vitest-production-before-2026-12-09.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | documentation | `docs/security/remediation-2026-12-09/README.md` | repository documentation; not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/SHA256SUMS` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/after-findings.csv` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/after-findings.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/after-groups.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/applicability-package-content.txt` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/before-findings.csv` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/before-findings.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/before-groups.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/comparison.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/container-smoke.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/docker-build.log` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/live-security-update-check.txt` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/original-global-tools.txt` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/original-image.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/original-package-content.txt` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/os-package-diff.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/perl-package-content.txt` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/remaining-assessments.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/remediated-image.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/removed-global-package-inventory.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/runtime-inventory.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/runtime-linkage.txt` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/trivy-after.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/trivy-before.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/trivy-db-after.txt` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/trivy-db.txt` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | historical evidence | `docs/security/remediation-2026-12-09/validation.json` | preserve byte-for-byte; evidence only, not runtime image |
| `??` | documentation | `docs/security/vitest-migration-2026-12-09.md` | repository documentation; not runtime image |
| `??` | documentation | `docs/tool-definition-quality.md` | repository documentation; not runtime image |
| `??` | tests | `src/a2a.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/connectors/base.ts` | candidate source; fixture retained for contract regression |
| `??` | product code / fixture | `src/connectors/pagespeed.ts` | candidate source; fixture retained for contract regression |
| `??` | product code / fixture | `src/fixtures/mcp-zod3-contract.json` | candidate source; fixture retained for contract regression |
| `??` | product code / fixture | `src/pagespeed/config.ts` | candidate source; fixture retained for contract regression |
| `??` | tests | `src/pagespeed/connector.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/pagespeed/context.ts` | candidate source; fixture retained for contract regression |
| `??` | tests | `src/pagespeed/fixture.test-helper.ts` | retain in repository; not copied to runtime image |
| `??` | tests | `src/pagespeed/http.test.ts` | retain in repository; not copied to runtime image |
| `??` | tests | `src/pagespeed/mcp.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/pagespeed/mcp.ts` | candidate source; fixture retained for contract regression |
| `??` | product code / fixture | `src/pagespeed/migrations.ts` | candidate source; fixture retained for contract regression |
| `??` | product code / fixture | `src/pagespeed/model.ts` | candidate source; fixture retained for contract regression |
| `??` | tests | `src/pagespeed/monitoring.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/pagespeed/security.ts` | candidate source; fixture retained for contract regression |
| `??` | tests | `src/pagespeed/service.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/pagespeed/service.ts` | candidate source; fixture retained for contract regression |
| `??` | product code / fixture | `src/pagespeed/store.ts` | candidate source; fixture retained for contract regression |
| `??` | tests | `src/pagespeed/trace.test.ts` | retain in repository; not copied to runtime image |
| `??` | tests | `src/schema-compat.test.ts` | retain in repository; not copied to runtime image |
| `??` | tests | `src/server.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/shutdown.ts` | candidate source; fixture retained for contract regression |
| `??` | tests | `src/stdio.test.ts` | retain in repository; not copied to runtime image |
| `??` | tests | `src/trace-http.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/trace-http.ts` | candidate source; fixture retained for contract regression |
| `??` | tests | `src/trace-ssrf.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/trace-transport.ts` | candidate source; fixture retained for contract regression |
| `??` | tests | `src/trace.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/trace.ts` | candidate source; fixture retained for contract regression |
| `??` | tests | `src/validation.test.ts` | retain in repository; not copied to runtime image |
| `??` | product code / fixture | `src/validation.ts` | candidate source; fixture retained for contract regression |
| `??` | historical source report | `trivy-website-mcp-report.json` | preserve original; evidence only, not runtime image |
| `??` | configuration / manifest | `tsconfig.build.json` | candidate config; review values; do not include local secrets |
| `??` | configuration / manifest | `vitest.config.ts` | candidate config; review values; do not include local secrets |

## Kandidatenhashes

| Datei | SHA-256 |
| --- | --- |
| `package.json` | `9f81202c42e15a7c6678fd979da56aef38c4cf622207adbc8f073bda52fee8da` |
| `package-lock.json` | `e7f10c2705c4af47e2f9dd8a2dc2588e989fb349b941e9e07fb84b00898a8806` |
| `Dockerfile` | `f552203d8edb163a8519aeba8385982a88f091b67dafa89d8b9cd7ce53903fb1` |
| `src/index.ts` | `c6c7127ef467039a3f8442020bd48ec95b953ad3a7225f8ed2fce82b76b64ace` |
| `src/server.ts` | `d450b4ca26c35e239a067fd02ab824ff9c7db8c97fa9b389e237d95b4b68bce2` |
| `src/trace.ts` | `a428aaf4f59555f10e52c86e4d8d8178c2ad7db19d92be4a373fdec8939603d9` |
| `src/trace-http.ts` | `fbcbfe156cb523e26c965f6203701295be4aed01512326b8c7618427843b71ce` |

Das vollständige Hashmanifest der geprüften Kandidatenquellen liegt in [SOURCE-MANIFEST.sha256](SOURCE-MANIFEST.sha256). Diese Scope-Dokumentation grenzt Dateien ab; sie verändert weder Git-Index noch Release-Auswahl automatisch.

## In dieser Vorbereitung erzeugte lokale Zusatzartefakte

Die Regression erzeugte zwei rohe Logs mit dem lokalen Workspace-Pfad. Sie bleiben zur lokalen Nachvollziehbarkeit erhalten, sind aber **nicht** Teil der weiterzugebenden Evidenz. Verwende ausschließlich `regression-local.sanitized.log` und `regression-local-verified.sanitized.log`. Die vier historischen Logs aus dem Correlation-Verzeichnis und der Readiness-Bericht bleiben ebenfalls unverändert und dürfen nur über separat erzeugte, sanitierte Kopien weitergegeben werden. Ein Credential-Musterscan über die geänderten/unversionierten Dateien fand keine echten Schlüssel oder privaten Schlüsselmarker; die Beispielwerte in `.env.example`/README sind Platzhalter.

Das ursprüngliche Statusinventar bei Beginn dieser Vorbereitung umfasst die oben dokumentierten 156 Pfade. Die während der Vorbereitung erzeugten Evidence-Dateien, einschließlich der Testhilfen, sind zusätzlich im aktuellen Abschnitt von [GIT-REVIEW.json](GIT-REVIEW.json) erfasst. Container-Archive und Trivy-DB/Cache liegen außerhalb des Repositories und sind keine Kandidaten-Dateien.
