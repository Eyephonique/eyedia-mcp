# Official Node multi-platform index, verified with docker buildx imagetools inspect.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
WORKDIR /app

FROM base AS builder
COPY package.json package-lock.json ./
RUN sha256sum package-lock.json > /tmp/lock.sha256 \
    && npm ci --include=dev --ignore-scripts --no-audit --no-fund \
    && sha256sum --check /tmp/lock.sha256
COPY tsconfig.json tsconfig.build.json ./
COPY src/ ./src/
RUN ./node_modules/.bin/tsc --project tsconfig.build.json \
    && test -s dist/index.js \
    && node --check dist/index.js \
    && node --input-type=module -e 'import { createServer } from "./dist/server.js"; import { DatabaseSync } from "node:sqlite"; const db = new DatabaseSync(":memory:"); db.close(); await createServer().close(); process.exit(0)'

FROM base AS production-dependencies
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN sha256sum package-lock.json > /tmp/lock.sha256 \
    && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && sha256sum --check /tmp/lock.sha256

FROM base AS bootstrap-certificates
RUN node --input-type=module -e 'import { rootCertificates } from "node:tls"; import { writeFileSync } from "node:fs"; writeFileSync("/tmp/ca-certificates.crt", rootCertificates.join("\n") + "\n")'

# Separate OS root: npm/npx/Corepack/Yarn and Node headers never enter runtime layers.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e AS runtime-os
# Bootstrap HTTPS trust from the digest-pinned Node image, without disabling TLS.
COPY --from=bootstrap-certificates /tmp/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
# Immutable repository state, signed Release metadata; expired historical metadata is expected.
RUN rm /etc/apt/sources.list.d/debian.sources \
    && printf '%s\n' \
      'deb [check-valid-until=no] https://snapshot.debian.org/archive/debian/20261209T200000Z bookworm main' \
      'deb [check-valid-until=no] https://snapshot.debian.org/archive/debian/20261209T200000Z bookworm-updates main' \
      'deb [check-valid-until=no] https://snapshot.debian.org/archive/debian-security/20261209T200000Z bookworm-security main' \
      > /etc/apt/sources.list \
    && apt-get -o APT::Update::Error-Mode=any update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libstdc++6 libgcc-s1 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 node \
    && useradd --uid 1000 --gid node --shell /usr/sbin/nologin --create-home node

# Generate Debian's system trust store without inheriting OpenSSL CLI/library layers.
FROM runtime-os AS system-certificates
RUN apt-get -o APT::Update::Error-Mode=any update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates \
    && test -s /etc/ssl/certs/ca-certificates.crt

FROM runtime-os AS runtime
COPY --from=system-certificates /etc/ssl/certs/ /etc/ssl/certs/
COPY --from=system-certificates /usr/share/ca-certificates/ /usr/share/ca-certificates/
COPY --from=system-certificates /etc/ca-certificates.conf /etc/ca-certificates.conf
COPY --from=base /usr/local/bin/node /usr/local/bin/node
RUN node --version && ldd /usr/local/bin/node \
    && ! ldd /usr/local/bin/node | grep 'not found' \
    && node --input-type=module -e 'import { DatabaseSync } from "node:sqlite"; new DatabaseSync(":memory:").close()'
WORKDIR /app
ENV NODE_ENV=production \
    MODE=http \
    PORT=3000 \
    PAGESPEED_STORE_PATH=/app/data/pagespeed.sqlite
COPY --chmod=0644 package.json package-lock.json ./
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --chmod=0644 docker/healthcheck.mjs ./healthcheck.mjs
RUN mkdir -p /app/data && chown node:node /app/data && chmod 0700 /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node", "healthcheck.mjs"]
STOPSIGNAL SIGTERM
CMD ["node", "dist/index.js"]
