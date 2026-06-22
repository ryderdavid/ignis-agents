# Security

This is a **single-user homelab** deployment. See [`docs/threat-model.md`](./threat-model.md)
for the full model. This page is the operator-facing summary.

## Where keys live

Model-provider API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, …) live **only**
in the gateway container's environment, supplied via the Compose `.env` file.
They are:

- Never sent to the Obsidian plugins (plugins hold only the gateway URL).
- Never written to disk by the gateway.
- Never logged (the logger redacts any env var matching `*_API_KEY`/`SECRET`/
  `TOKEN`/`PASSWORD`/`CREDENTIAL`).

Do **not** put keys in plugin settings — there are no key fields there.

## Network exposure

The gateway binds to `127.0.0.1` only by default. A reachable gateway port is
effectively remote code execution (a PTY endpoint), so:

- Don't expose the port to the public internet.
- For remote access, tunnel over SSH, Tailscale, or a VPN — not a public port
  forward.

## Container hardening

- Runs as a non-root user (`ignis`, uid 1001). PTY children inherit that user.
- Vault is mounted read-write (agents edit notes); nothing else on the host is
  accessible.
- The image ships no agent binaries — you mount/install only the ones you trust.

## Command allowlist

`POST /sessions` validates `cmd` against `ALLOWED_AGENTS` (default:
`opencode,claude-code,codex,bash,sh`). Arbitrary binaries are rejected with HTTP
422. Tighten this list in the Compose env to only what you use.

## What is NOT defended against

- Anyone who can reach the gateway port can spawn a PTY and run code as the
  `ignis` user. Mitigate by not exposing the port.
- No per-client authn. Don't share the gateway across users — they'd see each
  other's PTY sessions and the shared vault.
- PTY sessions run as the gateway user and can read/write the whole vault mount.
  Same trust level as a local terminal in the vault.
