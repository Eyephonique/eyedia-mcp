# Security Assessment – Release Candidate 10.12.2026

## Scan results

Candidate image: `eyedia-mcp:rc-20261210`, ID `sha256:76a21a76bf5f35608cd84591ce428847d6b7ba47e5d17d1df81e2eea0e53c06a`.

| Scan | Scanner / database | Critical | High | Medium | Low | Unknown | Total | Fix version |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Frozen comparison | Trivy 0.77.0; DB SHA-256 `3690d8660810e6b74ff5378ca3625a512e476049a41572f895065923a24c1d20` | 1 | 8 | 90 | 89 | 16 | 204 | 0 |
| Current DB | Trivy 0.77.0; network-enabled scan with a new cache; a fresh DB download from `mirror.gcr.io/aquasec/trivy-db:2` completed at 2026-12-10 13:23:39Z | 1 | 8 | 90 | 89 | 16 | 204 | 0 |

Raw, unfiltered reports: [frozen](trivy-frozen.json) and [current DB](trivy-current.json). The [exact tuple comparison](security-tuple-comparison.json) confirms the frozen scan matches the prior Correlation baseline in package/CVE/version/severity/fix/status tuples; the current-DB scan also has the same 204-finding tuple set as the frozen scan. There are 114 unique CVE IDs. No ignore rules, VEX, severity filters or package-database edits were used.

The current DB scan used a newly created cache volume and completed successfully at approximately 13:17Z. A separate fresh DB download completed at 13:23:39Z. A follow-up attempt to export database metadata/hash lost its Docker daemon connection after download; therefore the exact DB hash for the scan is **not recorded**. The report and download log are preserved. The temporary cache volume is outside the repository; its removal could not be confirmed after the Docker daemon stopped responding. The reproducible historical comparison remains complete because its exact frozen DB hash is recorded and unchanged.

All 204 Trivy findings are OS-package findings. The npm audit for application and Development dependencies is separately 0/0. The image retains 101 production npm packages, 88 Debian packages, Node 24.24.0, UID 1000, no global package managers and a read-only runtime in acceptance tests.

## Critical and High findings

There are eight High finding rows across five unique High CVEs. Exact installed package paths are in the raw reports and [runtime package inventory](runtime-inventory.json).

| CVE / severity | Installed package(s) | Debian/runtime assessment | Official fix status |
| --- | --- | --- | --- |
| CVE-2023-45853 / Critical | `zlib1g 1:1.2.13.dfsg-1+deb12u1` | **Not affected by the reported MiniZip code path.** Package content contains libz and documentation, not MiniZip/pyminizip; Debian Bookworm notes MiniZip is not built from this zlib source and marks this issue ignored. The application does not call MiniZip. | Debian Bookworm `src:zlib` finding ignored; MiniZip is separately fixed in `1.1-8+deb12u1`. Trivy still reports the installed zlib package as Critical; it is not suppressed. [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2023-45853) |
| CVE-2026-54369 / High | `libacl1 2.3.1-3` | **Affected package/library is present.** `/usr/lib/x86_64-linux-gnu/libacl.so.1.1.2301` exists. The reviewed Node executable does not link to libacl; `/usr/bin/cp` does, but `cp` is not setuid and is not launched by application code. Source review found no ACL API use or child-process invocation. The vulnerable API is thus not on an identified HTTP/PageSpeed request path. Runtime exploitability still depends on a local caller of the vulnerable path functions; do not mark the image not affected. The image contains setuid tools, so the hardened runtime's `no-new-privileges` requirement is material and was enabled in the acceptance run and Compose template. | Debian Bookworm `acl 2.3.1-3` is marked vulnerable and postponed; no Bookworm backport is listed. Debian unstable `acl 2.4.0-1` contains the upstream fix. [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2026-54369) |
| CVE-2026-41992 / High | `gzip 1.12-1` | **Affected executable is present.** The bug is in gzip's LZH decompression when crafted formats are processed together. The MCP application does not execute `gzip` or pass user website data to its CLI. No direct request path was found; local command execution would change the exposure. | Debian Bookworm is postponed; `gzip 1.13-1+deb13u1` is listed fixed in Trixie and `1.14-1` in unstable. [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2026-41992) |
| CVE-2026-16742 / High | `libsystemd0`, `libudev1` | **Vulnerable component absent.** The CVE affects `systemd-homed`/`homectl`; prior package-content inspection found both `/usr/lib/systemd/systemd-homed` and `/lib/systemd/systemd-homed` absent. The application does not use this service. | Debian Bookworm `systemd` is postponed; fixes are listed in newer upstream/unstable releases. [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2026-16742) |
| CVE-2025-69720 / High | `ncurses-bin`, `libtinfo6`, `ncurses-base` | **Affected `infocmp` executable is present** at `/usr/bin/infocmp`; the overflow is in that CLI's parsing of terminfo. The MCP application does not invoke `infocmp` or process user-controlled terminal databases. `libtinfo6`/`ncurses-base` are source/package associations; the vulnerable component is `infocmp`. | Debian Bookworm is `no-dsa`; fixed versions are listed in newer ncurses releases, not Bookworm. [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2025-69720) |
| CVE-2026-9538 / High | `perl-base 5.36.0-7+deb12u4` | **Vulnerable module absent.** The issue is in `Archive::Tar`; package-content inspection found no `Archive/Tar.pm` under `/usr`, `/opt` or `/app`. The runtime has no such module or application call path. | Debian Bookworm is postponed; newer Perl/Archive::Tar releases include the fix. [Debian tracker](https://security-tracker.debian.org/tracker/CVE-2026-9538) |

The Debian Security Tracker describes CVE-2026-54369 as symlink traversal in pathname-based ACL APIs before acl 2.4.0. Its Bookworm entry explicitly remains vulnerable/postponed, with the fix first listed for unstable. The runtime package is therefore **package-affected**, even though no direct application entrypoint was identified. A security owner must decide whether this residual OS-package exposure meets release policy; this report does not accept that risk.

For `systemd-homed` and `Archive::Tar`, installed source packages trigger scanner findings but the vulnerable components are absent from this image. For `infocmp` and `gzip`, the vulnerable CLI tools are present, but not invoked by application code. For `libacl1`, the vulnerable shared library and a non-setuid linking utility are present. For zlib/MiniZip, the vulnerable MiniZip content is absent and Debian tracks the Bookworm issue as ignored. No application-level exploit test was performed.

## Runtime hardening relevant to these findings

The final container acceptance used UID 1000, read-only root filesystem, all capabilities dropped, `no-new-privileges`, no network except loopback checks, and only the data volume writable. The image includes setuid-marked Debian utilities; `no-new-privileges` prevents those permission bits from granting additional privileges in the tested container. Production must preserve these runtime options. The image tag itself does not enforce them when started with arbitrary Docker flags.

## Decision

The frozen and current database scans show no finding-count increase, but 1 Critical and 8 High remain. Package-level applicability is confirmed for `libacl1`, `gzip`, and `infocmp`; vulnerable service/module code is absent for `systemd-homed`, `Archive::Tar`, and MiniZip. This is **not a clean security bill**. Release risk acceptance remains an external gate owned by the responsible security/release authority.
