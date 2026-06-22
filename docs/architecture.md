# Architecture

This mirrors the build brief in the wiki page
"Running CLI Agents in Browser-Hosted Obsidian (Ignis)".

## The core constraint

Ignis runs Obsidian as a browser app — plugin code executes in a browser tab, not in
Electron. `require('child_process')` doesn't exist, and any plugin that spawns a
local CLI agent fails categorically. API-only plugins (Copilot) work because they
use `fetch`.

## Deploy shape

One Docker Compose sidecar (`ignis-agent-gateway`) beside Ignis. It owns the vault
mount, the API keys, and the agent runtimes. It exposes two transport surfaces over
WebSocket plus a tiny HTTP control plane.

```
Ignis browser tab (Obsidian)
   ├─ agent-chat pane   ── ws://gateway:7681/acp/<id>   ──┐
   └─ terminal pane     ── ws://gateway:7682/term/<id>   ──┤
                                                            v
                         ignis-agent-gateway container
                           /vaults/ObsidianVault  (rw, shared with Ignis)
                           env: ANTHROPIC_API_KEY, OPENAI_API_KEY, …
                           installed: opencode, claude-code, codex, node-pty
                           ├─ /acp   → ACP proxy: spawns agent, speaks stdio,
                           │          bridges to ws client (split transport)
                           └─ /term  → PTY service: spawns shell/TUI in a PTY,
                                      streams stdin/stdout/resize over ws
```

## Transports

### ACP bridge — `/acp/:id`

The gateway spawns the agent binary with `child_process.spawn()` and pipes its
stdio. The browser client speaks ACP JSON-RPC over WebSocket to the gateway, which
forwards frames **verbatim**. This is ACP's split-transport pattern: the stdio
boundary moves from the browser tab to the gateway. We do not reinterpret ACP.

- `POST /sessions` with `{transport:"acp", cmd, cwd}` → `{id, wsPath}`.
- Open `ws://gateway:7681/acp/<id>`.
- Text frames = JSON-RPC lines (newline-delimited over stdio, framed over ws).
- On agent exit: `{"type":"agent_exit","code":N}` + normal ws close.
- On ws close: send ACP `shutdown` (best-effort), SIGKILL after grace.

### PTY service — `/term/:id`

The gateway spawns the command in a `node-pty` PTY. The browser renders xterm.js and
forwards bytes.

- `POST /sessions` with `{transport:"term", cmd, cwd}` → `{id, wsPath}`.
- Open `ws://gateway:7681/term/<id>`.
- Binary frames = raw PTY bytes (both directions).
- Text frames = JSON control: `resize`, `sigint`, `kill`, `exit`.
- PTY sessions survive short disconnects (`sessionTtlMs`, default 60s).

## Plugins

### `obsidian-terminal-pane`

New plugin. Registers an Obsidian view type `terminal-pane` that mounts an
`@xterm/xterm` `Terminal` with `@xterm/addon-fit` and `@xterm/addon-web-links`. Pure
browser deps — no Node, no native modules — so it loads under Ignis.

### `obsidian-agent-chat-remote`

Fork of an upstream ACP chat plugin. The only substantive change: replace the
`child_process.spawn()` transport with a `Transport` interface that has two impls —
`StdioTransport` (retained, for desktop) and `RemoteWsTransport` (new, for Ignis).
Upstream UI, ACP message handling, and session state are unchanged.

## Why two forks

The chat fork speaks **structured ACP JSON-RPC** — good for tool-call rendering,
diff views, approvals. The terminal fork speaks **raw PTY bytes** — good for any TUI
that draws its own screen (opencode, claude-code, codex, helix, git). They share one
gateway so the server-side surface (vault, keys, process ownership) lives in one
place.

## Ship order

Gateway → terminal-pane plugin → chat plugin fork. The terminal pane is the smaller
surface and is immediately useful on its own; it de-risks the gateway transport
design before the ACP-bridging path.
