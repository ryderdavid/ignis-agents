# ignis-agents

Server-side agent gateway + browser-safe Obsidian plugins for running CLI agents
(`opencode`, `claude-code`, `codex`) under **Ignis-hosted Obsidian**.

Ignis runs Obsidian as a browser app, so plugins can't `child_process.spawn()` a
local agent. This repo solves that with a **sidecar gateway** that owns the vault
mount, the API keys, and the agent runtimes, plus two browser-only Obsidian plugins
that talk to the gateway over WebSocket.

## Components

```
Ignis browser tab (Obsidian)
   ├─ agent-chat pane   ── ws://gateway:7681/acp/<id>   ──┐
   └─ terminal pane     ── ws://gateway:7681/term/<id>   ──┤
                                                            v
                         ignis-agent-gateway (Docker sidecar)
                           /vaults/ObsidianVault  (rw, shared with Ignis)
                           env: ANTHROPIC_API_KEY, OPENAI_API_KEY, …
                           installed: opencode, claude-code, codex
                           ├─ /acp   → ACP JSON-RPC bridged to agent stdio
                           └─ /term  → raw PTY bytes over WebSocket
```

- **`gateway/`** — Node service (`ws`, `node-pty`, `child_process`). HTTP control
  plane (`GET /health`, `POST /sessions`) + two WebSocket transports.
- **`plugins/terminal-pane/`** — Obsidian plugin. xterm.js leaf that streams a
  server-side PTY over WebSocket. Ships first; independently useful.
- **`plugins/agent-chat-remote/`** — Fork of an upstream ACP chat plugin whose
  `child_process.spawn()` transport is swapped for `RemoteWsTransport`.

## Deploy shape

One Docker Compose service beside Ignis. See
[`docker/README.md`](./docker/README.md) for the copy-paste snippet.

## Quick start

See [`docs/quickstart.md`](./docs/quickstart.md).

## Security

Single-user homelab threat model. See [`docs/security.md`](./docs/security.md).

## License

MIT.
