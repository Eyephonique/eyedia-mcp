# EYEDIA MCP Operations Runbook – Release Candidate 10.12.2026

## Release profile

- Linux AMD64, one application process and one replica.
- MCP Streamable HTTP and stdio, existing A2A surface, website checks, PageSpeed, SQLite and W3C-v00 correlation.
- Image under review: `eyedia-mcp:rc-20261210`; do not treat this local tag as a published release.
- SQLite is local to one process/replica. Do not scale this configuration horizontally or share the file as a coordination mechanism.

## Required configuration

Provide secrets from the deployment secret store, not from a committed `.env` or shell history:

- `API_KEYS`: random high-entropy client credentials; do not start a public production instance in the documented empty-key development mode.
- `PAGESPEED_ENABLED` and `PAGESPEED_API_KEY`: set only when PageSpeed is enabled. Keep the provider key in the existing header-based integration; never put it in a URL or logs.
- `PAGESPEED_STORE_PATH=/app/data/pagespeed.sqlite`: mount durable storage at `/app/data` and keep a single replica.
- `TRACE_GATEWAY_KEY_SHA256`: leave empty until a dedicated Gateway credential is approved. If enabled, add a separate random gateway Bearer credential to `API_KEYS` and configure only its lowercase SHA-256 digest. Never reuse an end-user key. Trace IDs are not credentials.
- `PORT=3000`, `MODE=http` for HTTP service. Use `MODE=stdio` only for local stdio hosting.

Do not pass through `tracestate` or `baggage`, and do not forward a trace to arbitrary websites or Google. The service deliberately creates fresh contexts for public/untrusted requests.

## Network, proxy and health

The Compose template binds the app to `127.0.0.1:3000`; TLS and public ingress are external (existing Caddy/proxy layer). A production operator must verify HTTPS certificate, proxy body/header/time limits, forwarding-header policy, authentication propagation, and shutdown timeouts against PageSpeed's configured budget. These were not tested against a live proxy.

`GET /health` checks local server liveness and does not prove Google API credentials, external website reachability, SQLite restore readiness or Gateway connectivity. It is the container healthcheck only.

Preserve the accepted container controls in the actual runtime configuration:

- UID 1000 (`node`), read-only root filesystem;
- `cap_drop: [ALL]`, `no-new-privileges:true`;
- `/tmp` tmpfs with `noexec,nosuid` and bounded size;
- writable persistent mount limited to `/app/data`;
- SIGTERM grace period long enough for the application's bounded shutdown.

`no-new-privileges` matters because the Debian runtime contains setuid-marked utilities. The app image does not force Docker flags by itself.

## Authentication and limits

MCP discovery is public. HTTP tool execution without an API key is constrained by the existing anonymous rate limit; authenticated HTTP clients use the configured API key and existing rate limiter. The HTTP limiter is in-memory and resets on process restart. PageSpeed adds persisted per-owner rate limits, daily API quota, bounded concurrency, cache and retention. Keep the documented single-replica profile; monitor 429/quota events and avoid retry bursts.

Only the key fingerprint/approved event fields should be logged. Never log `Authorization`, Google API keys, complete tool arguments, full provider bodies or report contents.

## SQLite data and recovery

Reports, URL data, owner identifiers and quota state are sensitive operational data. Configure encrypted backups, access controls and retention. Use SQLite's online backup API while the process is running; do not copy only the active main DB file because WAL may contain committed state. Follow [SQLITE-BACKUP-RESTORE.md](SQLITE-BACKUP-RESTORE.md). Restore into a separate volume first and validate `PRAGMA integrity_check`, report access, owner isolation, quotas, health and shutdown before changing any deployment mount.

The existing external volume `eyedia-pagespeed-data` was not inspected or modified. Permissions, backup schedule, storage capacity and an operator restore drill remain to be accepted in the deployment environment.

## Logging and monitoring

Events are structured JSON and add trace/span/request/event fields to existing categories. Keep high-cardinality IDs as JSON fields, never indexed Loki labels. Example query template:

```logql
{service_name="eyedia-mcp"}
| json
| trace_id = "<trace-id>"
```

No Loki/Alloy/Grafana configuration or live ingestion is included in this repository evidence. The collector must preserve event fields while excluding secrets and must apply access/retention policy appropriate for URLs and operational metadata.

## Deployment and escalation

There is no production deployment authorized by this runbook. Before any future deployment, require the local gates and external acceptance listed in [RELEASE-GATE-STATUS.md](RELEASE-GATE-STATUS.md), a rollback image reference, a volume backup, Gateway integration approval, and explicit release authorization. No commit, tag, image push or production change was performed for this candidate preparation.
