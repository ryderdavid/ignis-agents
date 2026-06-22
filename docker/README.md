# Deploying the gateway beside Ignis

The `ignis-agent-gateway` is one Docker Compose service you drop next to Ignis.

## 1. Add the service to your Ignis stack

Copy [`docker-compose.yml`](./docker-compose.yml) into your Ignis Compose project,
or merge the `ignis-agent-gateway` service into your existing
`docker-compose.yml`.

Then edit the two things that must match your setup:

- **Vault path** — the `volumes:` bind-mount source must point at the same
  Obsidian vault directory Ignis uses. Keep the target as
  `/vaults/ObsidianVault` (that's what the gateway expects via `VAULT_DIR`).
- **Credentials** — copy `docker/.env.example` to `docker/.env` and fill in
  your model-provider keys:
  ```sh
  cp .env.example .env
  # edit .env: ANTHROPIC_API_KEY=sk-ant-..., OPENAI_API_KEY=sk-...
  ```
  The service reads `${ANTHROPIC_API_KEY}` / `${OPENAI_API_KEY}`. Do not
  commit the real `.env`.
## 2. Make agent binaries available in the container

The image ships **no** agent binaries — it only has the gateway runtime. Install
the agents you want on the host and bind-mount them read-only, e.g.:

```yaml
    volumes:
      - /path/to/your/ObsidianVault:/vaults/ObsidianVault:rw
      - /usr/local/bin/opencode:/usr/local/bin/opencode:ro
      - /usr/local/bin/claude-code:/usr/local/bin/claude-code:ro
```

Or build a derived image that `npm i -g` them. Whatever you choose, every binary
in `ALLOWED_AGENTS` must resolve on the container's `PATH` or `POST /sessions`
returns 422.

## 3. Bring it up

```sh
docker compose up -d ignis-agent-gateway
curl http://127.0.0.1:7681/health
# {"status":"ok","version":"0.1.0","agents":["opencode","claude-code","codex","bash","sh"]}
```

The gateway should be healthy within ~10s of container start.

## 4. Point the Obsidian plugins at it

In both plugins' settings, set `gatewayUrl` to `ws://127.0.0.1:7681` (or, from
inside another container on the same Compose network,
`ws://ignis-agent-gateway:7681`).

## Notes

- The service binds to `127.0.0.1` only by default. For remote access, tunnel
  over SSH or Tailscale — don't expose the port directly to the internet (a PTY
  endpoint is effectively remote code execution; see
  [`docs/security.md`](../docs/security.md)).
- The container runs as a non-root user (`ignis`, uid 1001). PTY children inherit
  that user, so they can read/write the vault but not root.
