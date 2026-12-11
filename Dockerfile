# Multi-stage Cloudron-compatible Dockerfile for HOI
FROM node:22-bookworm-slim AS builder

WORKDIR /build

COPY package.json package-lock.json* ./
COPY server/package.json ./server/
COPY web/package.json ./web/

RUN npm ci || npm install

COPY server ./server
COPY web ./web

RUN npm run build

# Install production-only server dependencies into a clean layer
FROM node:22-bookworm-slim AS prod-deps

WORKDIR /deps

COPY package.json package-lock.json* ./
COPY server/package.json ./server/
COPY web/package.json ./web/

RUN npm ci --omit=dev --workspace=server || npm install --omit=dev --workspace=server

# =============================================================================
# Production Runtime (Read-Only Rootfs Compatible for Cloudron)
# =============================================================================
FROM node:22-bookworm-slim AS runtime

LABEL org.opencontainers.image.source="https://github.com/patattzel/hoi"
LABEL org.opencontainers.image.description="HOI — Calm self-hosted email & calendar app for Cloudron"
LABEL org.opencontainers.image.licenses="MIT"

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    gosu \
    curl \
 && rm -rf /var/lib/apt/lists/* \
 && if ! id -u cloudron >/dev/null 2>&1; then \
      usermod -l cloudron -d /home/cloudron -m node && \
      groupmod -n cloudron node; \
    fi

WORKDIR /app/code

COPY package.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
COPY --from=prod-deps /deps/node_modules ./node_modules
COPY --from=builder /build/server/dist ./server/dist
COPY --from=builder /build/web/dist ./web/dist
COPY start.sh /app/code/start.sh

RUN chmod +x /app/code/start.sh && mkdir -p /app/data && chown -R cloudron:cloudron /app/code /app/data

EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000
ENV HOI_DATA_DIR=/app/data

CMD ["/app/code/start.sh"]
