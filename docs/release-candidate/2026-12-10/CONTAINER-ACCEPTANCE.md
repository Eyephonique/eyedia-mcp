# Container Release Candidate Acceptance – 10.12.2026

## Image identity

- Tag: `eyedia-mcp:rc-20261210` (separat; historische Tags blieben unberührt)
- Image ID / RepoDigest: `sha256:76a21a76bf5f35608cd84591ce428847d6b7ba47e5d17d1df81e2eea0e53c06a`
- Platform: `linux/amd64`
- Docker image size: **89,822,961 bytes**
- Exported archive (stored outside the repository): SHA-256 `541837b497ff2e5e864e70fe86634c955241db18256a26526657163e4a449ab5`
- Runtime: Node **24.24.0**, UID **1000** (`node`)
- Healthcheck: `node healthcheck.mjs`; StopSignal: SIGTERM
- Manifests in the image match the candidate: `package.json` SHA-256 `9f81202c42e15a7c6678fd979da56aef38c4cf622207adbc8f073bda52fee8da`, `package-lock.json` SHA-256 `e7f10c2705c4af47e2f9dd8a2dc2588e989fb349b941e9e07fb84b00898a8806`.

## Runtime inventory and provenance

[runtime-inventory.json](runtime-inventory.json) was collected by executing the inventory script inside the image. It reports 101 production npm packages, 88 Debian packages and 148 valid CA certificates. npm, npx, Corepack, Yarn and test/build packages are absent. Source, tests, `.env`, Git metadata and PEMs are absent from runtime.

The compiled JavaScript was freshly built from the candidate sources using `tsconfig.build.json`. All **20** `.js` file hashes match the files extracted from the saved candidate-image archive; the image's `package.json` and lockfile hashes match the working candidate. See [container-source-match.json](container-source-match.json), [source-dist-hashes.txt](source-dist-hashes.txt) and [image-dist-hashes.txt](image-dist-hashes.txt). The archive was kept outside the repository at `/tmp/eyedia-rc-20261210.tar`.

## Runtime controls and acceptance

The acceptance containers were started with network `none`, read-only root filesystem, all Linux capabilities dropped, `no-new-privileges`, and a writable isolated `/app/data` volume. The image runs as non-root UID 1000. These run flags are deployment requirements; the image alone cannot force Docker runtime security options.

| Check | Result | Evidence |
| --- | --- | --- |
| Linux image build | passed | [docker-build.log](docker-build.log) |
| Linux builder build | passed | [linux-builder-build.log](linux-builder-build.log) |
| HTTP Healthcheck | healthy on both restarts | [container-smoke.json](container-smoke.json) |
| MCP HTTP | initialize, tools, resources, templates, prompt, report read/cache | [container-acceptance.log](container-acceptance.log) |
| MCP stdio | handshake, discovery, resource read, tool call | [container-smoke.json](container-smoke.json) |
| A2A | Agent Card and SendMessage | [container-smoke.json](container-smoke.json) |
| SSRF | loopback denied over MCP and A2A; no external network | [container-smoke.json](container-smoke.json) |
| Persistence / owner / quotas | report ID and counters survive container removal/recreation; foreign owner denied | [container-smoke.json](container-smoke.json) |
| Trace trust | trusted synthetic principal inherits trace ID and parent; untrusted input starts new trace; parallel IDs remain distinct | [correlation acceptance](correlation-acceptance.log) |
| Graceful shutdown | Exit 0; no OOM | container and correlation acceptance logs |
| npm/yarn/build tool removal | passed by inventory assertions | [runtime-inventory.json](runtime-inventory.json) |

No real Google/PageSpeed or other paid-provider request was performed. Candidate tag and historical image tags were preserved separately. The candidate image was not pushed or deployed.
