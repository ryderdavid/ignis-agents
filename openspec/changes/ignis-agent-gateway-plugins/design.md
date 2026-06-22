## Context

Ignis runs Obsidian as a browser app: plugin code executes in a browser tab, not in
Electron, so `require('child_process')` is unavailable and any plugin that spawns a
local CLI agent fails categorically. API-only plugins (Copilot, Smart Composer,
BMO) work because they use `fetch`. The vault itself lives on the Ignis host, and
the Ignis deployment is already a Docker Compose stack.

Existing ACP-based chat plugins (e.g. `obsidian-agent-client`) break under Ignis at
exactly one point: the `child_process.spawn()` call that starts the agent and pipes
JSON-RPC over stdio. Everything upstream — ACP message handling, UI, session state —
is browser-safe. Existing terminal plugins (`obsidian-terminal`) are Electron-only
and have no Ignis-compatible equivalent.

Constraints:
- No Node native modules in the browser tab. No `child_process`, no `node-pty`, no
  fs access outside the vault API.
- Vault path on the host is known and shared with Ignis.
- API keys must not live in the browser; they live server-side.
- Must also work in desktop Obsidian pointed at a localhost gateway (no Ignis
  required).

Stakeholders: the vault owner (single-user homelab deployment).

## Goals / Non-Goals

**Goals:**
- Run `opencode`, `claude-code`, and `codex` against the vault from inside
  Ignis-hosted Obsidian, with the agent process running server-side.
- Provide two in-Obsidian surfaces: a structured chat pane (ACP JSON-RPC) and a raw
  terminal pane (PTY bytes) for any TUI.
- Keep all spawning, credentials, and process ownership in one sidecar service.
- Ship Fork B (terminal pane) first; it is independently useful.
- Keep the chat plugin's desktop stdio path working — the fork is additive, not a
  rewrite of the transport contract.

**Non-Goals:**
- Multi-user authn/authz on the gateway. Single-user homelab; the gateway binds to
  the Compose network and is not exposed publicly without explicit config.
- An Ignis server-side plugin that spawns the CLI. Ignis's server plugin system is
  WIP and has the same `child_process` restriction; we bypass it entirely.
- Re-implementing ACP. We bridge existing ACP JSON-RPC verbatim over WebSocket.
- A custom chat UI. The fork reuses the upstream plugin's UI unchanged.
- Mobile Obsidian support.

## Decisions

### D1. One sidecar with two transports, not two sidecars
**Decision:** A single `ignis-agent-gateway` container exposes both `/acp/:id` and
`/term/:id` over WebSocket, plus a shared `POST /sessions`.
**Rationale:** Both transports need the same vault mount, the same credentials, and
the same process-ownership lifecycle. Splitting them doubles the deployment surface
for no benefit. The two ws paths share the session registry and the `/health`
endpoint.
**Alternatives considered:**
- Two sidecars (one for ACP, one for PTY): rejected — duplicate vault mount and
  credential plumbing.
- One sidecar, one transport that multiplexes ACP and PTY: rejected — ACP frames
  are JSON-RPC, PTY is raw bytes; multiplexing adds a framing layer for no gain.

### D2. ACP bridge uses split transport (client↔proxy ws, proxy↔agent stdio)
**Decision:** The gateway spawns the agent binary with `child_process.spawn()` and
pipes its stdio; the browser client speaks ACP JSON-RPC over WebSocket to the
gateway, which forwards frames verbatim.
**Rationale:** ACP's stdio transport is the part that breaks in a browser. The
split-transport pattern is already described in ACP's remote-transport work
([PR #721](https://github.com/agentclientprotocol/agent-client-protocol/pull/721)).
We do not reinterpret ACP — we move the stdio boundary from the tab to the gateway.
**Alternatives considered:**
- Wait for ACP streamable-HTTP transport to ship and use it directly: rejected —
  not yet ratified, and we'd still need a server-side process to spawn the agent.
- Have the agent listen on ws itself: rejected — `opencode`/`claude-code`/`codex`
  don't expose ACP-over-ws natively today.

### D3. Terminal transport uses raw PTY bytes + a tiny JSON control channel
**Decision:** `/term/:id` carries two frame types on the same ws: binary frames are
raw PTY bytes (stdin/stdout), and text frames are JSON control messages
(`{"type":"resize","cols":N,"rows":N}`, `{"type":"sigint"}`, `{"type":"kill"}`).
**Rationale:** xterm.js writes bytes; `node-pty` reads bytes. Mixing a binary data
channel with occasional JSON control messages on one socket avoids a second
connection and matches how `ttyd`/`gotty`-style services already work. Binary
frames for data keep TUI rendering fast; text frames for control keep the protocol
debuggable.
**Alternatives considered:**
- Two sockets (data + control): rejected — extra connection state, no benefit.
- Length-prefixed binary framing for everything: rejected — over-engineered for a
  single-user homelab.

### D4. Chat plugin forks the transport behind an interface, not in place
**Decision:** Introduce a `Transport` interface with `StdioTransport` (existing
behavior, retained) and `RemoteWsTransport` (new). Settings select which.
**Rationale:** Keeps the desktop path working and makes the diff against upstream
small and reviewable. If upstream lands its own remote transport later, the fork
collapses cleanly.
**Alternatives considered:**
- Replace stdio outright with remote-ws: rejected — breaks desktop users who spawn
  locally and don't want a gateway running.
- Build a new chat plugin from scratch: rejected — the upstream UI is fine; the bug
  is one call site.

### D5. Terminal pane is a new plugin, not a fork of `obsidian-terminal`
**Decision:** Build `obsidian-terminal-pane` from scratch with `@xterm/xterm` +
`@xterm/addon-fit` + `@xterm/addon-web-links`.
**Rationale:** `obsidian-terminal` is Electron-only and its design assumes local
spawning. A fresh, small plugin whose only job is "render xterm.js + forward bytes
over ws" is less code than surgically removing Electron assumptions from an
existing plugin. The xterm.js addons are pure browser packages and load under
Ignis.
**Alternatives considered:**
- Fork `obsidian-terminal` and swap its backend for ws: rejected — more removal
  than addition.

### D6. Stack: Node + `ws` + `node-pty` for the gateway
**Decision:** The gateway is a Node service. `node-pty` for the terminal side,
`child_process` for the ACP side, `ws` for both WebSocket surfaces, a tiny HTTP
server (e.g. `http` or `fastify`) for `/health` and `/sessions`.
**Rationale:** `node-pty` is the canonical Node PTY library and is what
`obsidian-terminal`-style projects already use. Keeping the gateway in Node means
the ACP stdio bridging and the PTY service share a runtime and a session registry.
**Alternatives considered:**
- Go gateway: rejected — `node-pty` ecosystem and ACP reference tooling are
  Node-centric; a Go PTY lib would work but adds a language for no gain.
- Python gateway: rejected — same reasoning.

### D7. Ship Fork B first
**Decision:** Implementation order is gateway → terminal-pane plugin → chat plugin
fork. The terminal pane is the smaller surface and is immediately useful on its own
(for `opencode`, `bash`, etc.). The chat fork depends on the same gateway plumbing
but is a larger diff against upstream.
**Rationale:** Delivers value early; de-risks the gateway transport design with the
simpler PTY path before the ACP-bridging path.

## Risks / Trade-offs

- **`node-pty` native build in the container** → Use a Debian-based image and
  pre-build `node-pty` in the Dockerfile. Pin a version known to build on the
  chosen Node base image.
- **ACP version drift between agent binary and client** → The gateway forwards
  frames verbatim and does not interpret them, so it is transparent to ACP version
  changes. Pin the agent binary versions in the image; document which ACP version
  each ships.
- **Reconnect semantics for PTY sessions** → A dropped ws leaves a server-side PTY
  alive. Decision: keep the PTY alive across short disconnects (configurable
  `sessionTtlMs`, default 60s); on kill or ttl expiry, reap the process. Document
  this; the plugin's close handler sends `kill` by default.
- **Security: PTY = arbitrary code execution on the gateway** → This is inherent
  and acceptable for a single-user homelab. The gateway runs as a non-root user,
  binds to the Compose network, and is not exposed publicly without explicit
  config. Document the threat model in the README.
- **Upstream chat plugin churn** → The fork is one call site behind an interface;
  rebasing upstream is expected to be low-effort. Track upstream in a `upstream`
  git remote and rebase periodically.
- **xterm.js addon compatibility under Ignis's browser env** → The three chosen
  addons are pure JS and have no Electron deps. If an addon fails to load under
  Ignis, it is non-fatal: the plugin degrades to a no-fit terminal (still
  functional, just no auto-resize) and logs a warning.
- **WebSocket buffering / backpressure on large TUI redraws** → `ws` handles
  backpressure at the socket level; the plugin writes as fast as xterm.js can
  render. If this becomes a problem, add flow control later — not in v1.

## Migration Plan

This is greenfield; there is no existing deployment to migrate. Rollout:

1. Merge the gateway service into the Ignis Docker Compose stack. Start it; verify
   `GET /health` returns 200.
2. Install the `obsidian-terminal-pane` plugin in Ignis. Configure the gateway URL.
   Open a terminal pane with `cmd: bash`; verify keystrokes and resize.
3. Open a terminal pane with `cmd: opencode`; verify the TUI renders and reacts.
4. Install the `obsidian-agent-chat-remote` plugin. Select `RemoteWsTransport` in
   settings; verify a chat session drives the agent end-to-end.
5. Rollback: stop the gateway Compose service and disable both plugins. The vault
   is untouched; Ignis continues to run normally.

## Open Questions

- Should the gateway persist PTY sessions across container restarts (e.g. via
  `tmux` or `abduco`)? **Default for v1: no.** Revisit if the user loses work to
  restarts.
- Does the chat fork need to support multiple concurrent agent sessions, or is
  single-session enough for v1? **Default: single-session.** The `POST /sessions`
  API supports many; the v1 plugin UI exposes one.
- Should the gateway expose a small admin UI (list/kill sessions) or is
  `docker compose logs` + an HTTP endpoint enough? **Default: HTTP endpoint only
  (`GET /sessions`), no UI.**
