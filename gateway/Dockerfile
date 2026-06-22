# syntax=docker/dockerfile:1
FROM node:20-slim AS build

# node-pty needs a C++ toolchain + python to build from source.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        python3 make g++ git ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install deps first (cache layer). Copy only manifests.
COPY package.json package-lock.json* ./
COPY gateway/package.json gateway/package.json
COPY tsconfig.base.json ./
RUN npm ci --workspace ignis-agent-gateway

# Build the gateway.
COPY gateway/ gateway/
RUN npm run build --workspace ignis-agent-gateway

# --- runtime image ---
FROM node:20-slim AS runtime

# node-pty's spawn-helper is a native binary built in the build stage; copy the
# built module + helper. Keep git + ca-certs for any agent binary install steps
# the user may layer on top, plus a shell for the terminal pane.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates bash \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1001 ignis \
    && useradd --uid 1001 --gid ignis --create-home --shell /bin/bash ignis

WORKDIR /app

# Copy built gateway + its node_modules (with the compiled native addon).
COPY --from=build --chown=ignis:ignis /app/node_modules ./node_modules
COPY --from=build --chown=ignis:ignis /app/gateway/dist ./gateway/dist
COPY --from=build --chown=ignis:ignis /app/gateway/package.json ./gateway/package.json
COPY --from=build --chown=ignis:ignis /app/package.json ./package.json

# Agent binaries are NOT bundled. The user mounts/installs them at deploy time
# (see docker/README.md). Document the expected ones here for clarity:
#   opencode, claude-code, codex  (installed on the host or via a layered image)

ENV NODE_ENV=production \
    PORT=7681 \
    VAULT_DIR=/vaults/ObsidianVault

USER ignis
EXPOSE 7681

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "gateway/dist/index.js"]
