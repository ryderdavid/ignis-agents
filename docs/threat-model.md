# Threat model

This is a **single-user homelab** deployment. The threat model is intentionally
narrow.

## What the gateway can do

The gateway runs arbitrary commands (`opencode`, `bash`, …) in a PTY against the
vault directory, with the container's credentials in its environment. Anyone who can
reach the gateway's HTTP/WS ports can run code on the gateway container. This is
inherent to the design — it's the whole point.

## Assumptions

- The gateway runs on a trusted network (the Ignis Compose stack on a home server).
- The only clients are the vault owner's Obsidian instances (Ignis + desktop).
- The gateway is **not** exposed to the public internet.

## Controls

- **Non-root container.** The gateway process runs as a non-root user. PTY children
  inherit that user.
- **No public binding.** The Compose service binds to the Compose network by
  default. Exposing it publicly requires explicit user configuration and is
  discouraged.
- **Credentials stay server-side.** Model-provider API keys live in the gateway
  container's env and are never sent to plugins or logged. The plugins hold only the
  gateway URL.
- **Command allowlist.** `POST /sessions` validates `cmd` against an allowlist of
  installed agent binaries (plus `bash`/`sh` for the terminal pane). Arbitrary
  binaries not on the list are rejected with HTTP 422.
- **Redacted logs.** The logger redacts any env var matching `*_API_KEY`.

## What is NOT defended against

- An attacker who can reach the gateway port can spawn a PTY and run code. Mitigate
  by not exposing the port publicly; put it behind a VPN / Tailscale / ssh tunnel if
  remote access is needed.
- There is no per-client authn. If multiple users share the gateway, they can read
  each other's PTY sessions. Don't share it.
- PTY sessions run as the gateway user and can read the whole vault mount (rw). This
  is the same trust level as a local terminal in the vault — acceptable for the
  owner, not for multi-tenant use.

## If you need stronger isolation

Future work (not v1): add a shared-secret token in the `POST /sessions` header,
bind the gateway to a Unix socket + ssh forwarding, or run per-user gateway
containers. None of this is in scope for the homelab v1.
