# syntax=docker/dockerfile:1

# --- Base Node stage ---
FROM node:26.14.0-alpine AS node-base

# Keep the system trust store current for outbound HTTPS validation.
RUN apk add --no-cache ca-certificates

# --- Stripped Node runtime stage ---
FROM node-base AS node-runtime

RUN cp /usr/local/bin/node /tmp/node \
  && apk add --no-cache binutils \
  && strip --strip-all /tmp/node

# --- Build stage ---
FROM node-base AS build

WORKDIR /app

COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund

COPY index.html svelte.config.js vite.config.js jsconfig.json ./
COPY src ./src
RUN npm run build

# --- Production dependencies stage ---
FROM node-base AS prod-deps

ENV NODE_ENV=production

WORKDIR /app

# Install production dependencies
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund

# --- Minimal runtime stage ---
FROM alpine:3.24 AS runtime

ENV NODE_ENV=production
# This server has a small, bounded working set. Keeping V8's heap below the
# default avoids reserving hundreds of MiB in constrained container hosts.
# Deployments that need a different budget can override NODE_OPTIONS.
ENV NODE_OPTIONS="--max-old-space-size=64 --max-semi-space-size=4"

WORKDIR /app

# Node 26 may require libatomic at runtime (especially on Alpine/musl).
RUN apk add --no-cache ca-certificates libatomic

# Copy only the Node runtime bits needed by the app. npm is intentionally omitted.
COPY --from=node-runtime /tmp/node /usr/local/bin/node
COPY --from=node-base /usr/lib/libstdc++.so.6 /usr/lib/libstdc++.so.6
COPY --from=node-base /usr/lib/libgcc_s.so.1 /usr/lib/libgcc_s.so.1

RUN addgroup -S nodejs && adduser -S nodejs -G nodejs \
  && mkdir -p cache/art config \
  && chown -R nodejs:nodejs /app

COPY --from=prod-deps --chown=nodejs:nodejs /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --chown=nodejs:nodejs server ./server

USER nodejs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["wget", "-q", "-T", "5", "-O", "/dev/null", "http://127.0.0.1:3000/api/health"]

CMD ["node", "server/index.js"]
