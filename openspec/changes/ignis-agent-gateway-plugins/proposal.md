## Why

Browser-hosted Obsidian (Ignis) cannot spawn CLI agents — the plugin runs in a
browser tab with no Node `child_process`. Today, every "bring Claude Code / Codex /
Gemini CLI inside Obsidian" plugin breaks under Ignis for exactly this reason, while
API-only plugins like Copilot work because they make `fetch` calls instead of
spawning subprocesses. We need a way to run real CLI agent runtimes (opencode,
claude-code, codex) against the vault from inside Ignis-hosted Obsidian, with the
vault and API keys kept server-side and the agent process lifecycle owned by a
sidecar — not the browser tab.

## What Changes

- Add `ignis-agent-gateway`: a Docker Compose sidecar service, mounted beside Ignis,
  that owns the vault directory, model-provider credentials, and the agent runtimes.
  It exposes two transport surfaces — an ACP JSON-RPC bridge (`/acp/:id` over
  WebSocket) and a raw PTY byte stream (`/term/:id` over WebSocket) — plus a minimal
  HTTP control plane (`GET /health`, `POST /sessions`).
- Add `obsidian-agent-chat-remote`: a fork of an existing ACP chat plugin (e.g.
  `obsidian-agent-client`) whose only substantive change is replacing the
  `child_process.spawn()` transport with a `RemoteWsTransport` that speaks
  ACP-over-WebSocket to the gateway. The original stdio transport is retained for
  non-Ignis desktop use and selected via config.
- Add `obsidian-terminal-pane`: a new Obsidian plugin that opens a leaf containing
  an `xterm.js` terminal wired to the gateway's PTY service over WebSocket. The
  shell/TUI runs server-side in a `node-pty` PTY; the pane is a renderer and input
  forwarder. Supports arbitrary commands (default: `opencode`, fallback: `bash`)
  with resize and kill control messages.
- Both plugins are browser-safe — no Node native modules, no `child_process` in the
  tab — so they load under Ignis. Both also work in desktop Obsidian pointed at a
  localhost gateway.
- **BREAKING** (for the forked chat plugin only): the default transport changes from
  stdio to remote-WebSocket when a gateway URL is configured. Users who relied on
  local stdio spawning must explicitly select `StdioTransport` in settings.

## Capabilities

### New Capabilities
- `agent-gateway`: The server-side sidecar — HTTP control plane (`/health`,
  `/sessions`) and two WebSocket transports (`/acp/:id` for ACP JSON-RPC bridged to
  agent stdio, `/term/:id` for raw PTY bytes). Owns vault mount, API keys, agent
  process lifecycle, session registry, reconnect/keepalive behavior.
- `agent-chat-remote`: The Obsidian chat plugin fork — ACP client UI unchanged
  upstream of a new `Transport` abstraction; adds `RemoteWsTransport` (WebSocket to
  gateway) alongside the retained `StdioTransport`. Settings, session lifecycle,
  reconnect/backpressure, and error surfacing.
- `terminal-pane`: The Obsidian terminal-pane plugin — xterm.js leaf view, WebSocket
  to gateway `/term/:id`, bidirectional byte forwarding, framed control messages
  (resize, sigint, kill), command palette entries, settings, and lifecycle.

### Modified Capabilities
<!-- None — this is a greenfield repo; no existing specs in openspec/specs/. -->

## Impact

- **New code**:
  - `gateway/` — Node service (`ws`, `node-pty`, `child_process`). New package,
    Dockerfile, Compose service definition.
  - `plugins/agent-chat-remote/` — fork of upstream ACP chat plugin; transport layer
    refactored behind an interface.
  - `plugins/terminal-pane/` — new Obsidian plugin; deps `@xterm/xterm`,
    `@xterm/addon-fit`, `@xterm/addon-web-links`.
- **Existing code**: none in this repo (greenfield). Upstream chat plugin will be
  forked in-tree; its transport call site is the single change point.
- **APIs**: the gateway exposes a new, small HTTP+WS surface (see `agent-gateway`
  spec). No external API changes.
- **Dependencies**: `ws`, `node-pty` (gateway); `@xterm/xterm` and addons (terminal
  plugin). Agent binaries (`opencode`, `claude-code`, `codex`) are installed in the
  gateway image, not bundled.
- **Systems**: Ignis Docker Compose stack gains one sidecar service with a vault
  bind-mount and credential env vars. Browser-tab plugins gain outbound WebSocket
  connections to the gateway (configurable URL, default `ws://localhost:7681`).
- **Security**: API keys live only in the gateway env; plugins never see them. The
  gateway binds to the Compose network by default and is not exposed publicly
  without explicit configuration. PTY sessions run as the gateway container's user
  (non-root in the image).
