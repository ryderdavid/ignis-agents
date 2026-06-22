## 1. Repo scaffolding

- [x] 1.1 Create monorepo layout: `gateway/`, `plugins/agent-chat-remote/`, `plugins/terminal-pane/`, `docker/`, `docs/`
- [x] 1.2 Add root `package.json` (workspaces) and root `README.md` describing the three components and the deploy shape
- [x] 1.3 Add `.gitignore`, `.editorconfig`, `tsconfig.base.json`, and a root `biome.json` or `.eslintrc` (pick the convention the upstream chat plugin uses)
- [x] 1.4 Add `docs/architecture.md` mirroring the sidecar diagram from the wiki page, and `docs/threat-model.md` covering the "PTY = RCE on gateway, single-user homelab" assumption

## 2. Gateway: project setup

- [x] 2.1 Scaffold `gateway/package.json` with deps: `ws`, `node-pty`, `uuid`; devDeps: `typescript`, `@types/ws`, `@types/node`, `tsx`, `vitest`
- [x] 2.2 Add `gateway/tsconfig.json` extending the base config
- [x] 2.3 Add `gateway/src/index.ts` entrypoint that wires HTTP server + ws servers and listens on configurable port (default 7681)
- [x] 2.4 Add `gateway/src/config.ts` reading env (`PORT`, `VAULT_DIR`, `SESSION_TTL_MS`, `AGENT_SHUTDOWN_GRACE_MS`, `LOG_LEVEL`); validate on boot
- [x] 2.5 Add `gateway/src/logger.ts` (structured console logger; MUST redact any env var named `*_API_KEY`)

## 3. Gateway: HTTP control plane

- [x] 3.1 Implement `GET /health` returning `{status, version, agents[]}`; return 503 with `{status:"starting"}` until session registry is ready
- [x] 3.2 Implement `POST /sessions` accepting `{transport, cmd, cwd, env?}`; validate transport ∈ {acp, term}; resolve cmd against an allowlist of installed binaries; return 201 `{id, wsPath}` or 400/422 on error
- [x] 3.3 Implement `GET /sessions` (admin) returning `{sessions: [{id, transport, cmd, startedAt, connected}]}` for debugging
- [x] 3.4 Add unit tests for the HTTP handlers (vitest + supertest or raw `http`)

## 4. Gateway: session registry

- [x] 4.1 Implement `SessionRegistry` (Map of id → session handle; create/get/remove/list; TTL sweeper for term sessions)
- [x] 4.2 Define `Session` interface: `{id, transport, child, ws: Set<WebSocket>, createdAt, lastDisconnectAt?}`
- [x] 4.3 Implement TTL sweeper: on term-session disconnect, start `sessionTtlMs` timer; cancel on reconnect; on expiry SIGKILL child and remove
- [x] 4.4 Add tests for TTL cancel-on-reconnect and expiry-kills-child

## 5. Gateway: ACP bridge (`/acp/:id`)

- [x] 5.1 Implement ws server at path `/acp/:id`; on connection, look up session, attach ws to session.ws set
- [x] 5.2 Spawn agent with `child_process.spawn(cmd, args, {cwd, env, stdio: ['pipe','pipe','pipe']})` on session creation (or lazily on first ws connect — pick one, document)
- [x] 5.3 Pipe stdin/stdout: ws text frame → `child.stdin.write(frame + "\n")`; child stdout line → ws.send(line)
- [x] 5.4 On child exit, send `{"type":"agent_exit","code":N}` to all attached clients and close ws normally
- [x] 5.5 On ws close, send ACP `shutdown` (best-effort) and SIGKILL after `agentShutdownGraceMs`
- [x] 5.6 Add an integration test: stub an agent script that echoes JSON-RPC, verify frame round-trip and exit handling

## 6. Gateway: PTY service (`/term/:id`)

- [x] 6.1 Implement ws server at path `/term/:id`; on connection, look up session, attach ws
- [x] 6.2 Spawn PTY with `node-pty.spawn(cmd, args, {cwd, env, cols:80, rows:24})` on session creation
- [x] 6.3 Binary frames: ws binary → `pty.write(bytes)`; `pty.onData(bytes)` → ws.send(bytes, {binary:true})
- [x] 6.4 Text frames (control): `resize` → `pty.resize(cols, rows)`; `sigint` → `pty.kill('SIGINT')`; `kill` → `pty.kill('SIGKILL')` + close ws normally
- [x] 6.5 On PTY exit, send `{"type":"exit","code":N}` and close ws normally
- [x] 6.6 Implement reconnect: if ws closes and session has remaining attached ws, keep PTY alive; if last ws closes, start TTL timer (§4.3)
- [x] 6.7 Add integration test: spawn `echo` and `cat`, verify byte round-trip, resize, and kill

## 7. Gateway: containerization

- [x] 7.1 Write `gateway/Dockerfile`: node:20-slim base, install build tools for `node-pty`, `npm ci`, build TS, set non-root user, expose 7681
- [x] 7.2 Write `docker/docker-compose.yml` with `ignis-agent-gateway` service: vault bind-mount (rw), env vars (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, …), port mapping, healthcheck hitting `/health`
- [x] 7.3 Add `docker/README.md` with copy-paste snippet to add the service to an existing Ignis Compose stack
- [x] 7.4 Verify `docker compose up` brings the gateway healthy within 10s and `GET /health` returns the installed agent list

## 8. Terminal-pane plugin: scaffold

- [x] 8.1 Scaffold `plugins/terminal-pane/` from the official `obsidian-sample-plugin` template (esbuild, `manifest.json`, `versions.json`)
- [x] 8.2 Add deps: `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-web-links`; add `@types/node` (dev, for Obsidian API types only)
- [ ] 8.3 Verify the plugin loads in a desktop Obsidian dev vault with an empty pane (no gateway wired yet)

## 9. Terminal-pane plugin: view + xterm

- [x] 9.1 Register view type `terminal-pane` and a `TerminalPaneView` extending `ItemView`
- [x] 9.2 In `onOpen`, create `new Terminal({scrollback, fontFamily, fontSize})`, open into the container, attach `FitAddon` and `WebLinksAddon`
- [x] 9.3 Add `onResize` (leaf + window resize) → `fitAddon.proposeDimensions()` → send resize control (after ws exists)
- [x] 9.4 Focus terminal on mount and on click; dispose terminal in `onClose`
- [x] 9.5 Add command palette: "Open terminal pane" (default cmd), "Open terminal pane (shell)" (cmd=bash), "Open terminal pane (opencode)" (cmd=opencode)

## 10. Terminal-pane plugin: gateway transport

- [x] 10.1 Implement `GatewayClient` with `createSession({cmd, cwd})` → `POST /sessions` and `openTerm(id)` → `ws` to `/term/<id>`
- [x] 10.2 Wire bidirectional bytes: `terminal.onData(d => ws.send(d, {binary:true}))`; `ws.onmessage` binary → `terminal.write(data)`
- [x] 10.3 On ws `open`, send initial `{"type":"resize","cols":N,"rows":N}` from FitAddon before any other traffic
- [x] 10.4 On resize events, send `{"type":"resize",...}` text frame
- [x] 10.5 Handle text control messages: `{"type":"exit","code":N}` → show "process exited (code N)" in terminal and detach input handlers
- [x] 10.6 Handle abnormal ws close: show "connection lost — press R to reconnect"; bind `R` to a reconnect that creates a fresh session
- [x] 10.7 On `onClose`, send `{"type":"kill"}` (if open) and close ws

## 11. Terminal-pane plugin: settings + Ignis load

- [x] 11.1 Add `TerminalPaneSettingsTab` with fields: `gatewayUrl` (default `ws://localhost:7681`), `defaultCommand` (default `opencode`), `defaultCwd` (default vault path via `app.vault.adapter.getBasePath()`), `scrollback` (default 5000), `fontFamily`, `fontSize`
- [x] 11.2 Verify the plugin's module-load imports contain no `child_process`/`node-pty`/native modules — only `@xterm/*` and Obsidian API
- [ ] 11.3 Manual smoke test under Ignis: install plugin, set gateway URL, open terminal pane with `opencode`, verify the TUI renders, resizes, and closes cleanly
- [ ] 11.4 Manual smoke test under desktop Obsidian against a localhost gateway

## 12. Agent-chat-remote plugin: fork + transport refactor

- [x] 12.1 Fork the upstream ACP chat plugin into `plugins/agent-chat-remote/` (preserve git history via `git remote add upstream`)
- [x] 12.2 Grep for the spawn call site (`child_process`, `spawn`, `node-pty`, `@anthropic-ai/agent-client`); document its location in `plugins/agent-chat-remote/TRANSPORT_REFACTOR.md`
- [x] 12.3 Define `Transport` interface matching the upstream call site's surface (`start`, `send`, `onMessage`, `close`, `onClose`)
- [x] 12.4 Extract the existing spawn logic into `StdioTransport` implementing `Transport`; verify desktop behavior is unchanged
- [x] 12.5 Implement `RemoteWsTransport`: `POST /sessions` → open ws to `/acp/<id>` → forward frames verbatim with pre-open buffering
- [x] 12.6 Add setting `transport` (`stdio` | `remote`) with default `remote` when `gatewayUrl` set, else `stdio`; wire selection at session start
- [x] 12.7 Add `gatewayUrl` setting; ensure NO credential fields exist in the settings tab
- [x] 12.8 Handle `agent_exit` control frame → show "agent exited (code N)" and disable input; handle abnormal ws close → show "connection lost" with Reconnect button
- [x] 12.9 On pane close: send ACP `shutdown`, close ws (remote) or SIGKILL local child after grace (stdio)

## 13. Agent-chat-remote plugin: Ignis-load verification

- [x] 13.1 Verify `StdioTransport` and any `child_process` import are lazy (dynamic `import()` gated on `transport === "stdio"`)
- [x] 13.2 Confirm `transport === "remote"` path imports no Node-only modules at module load time
- [ ] 13.3 Manual smoke test under Ignis: install plugin, set gateway URL, start a chat, verify agent runs end-to-end
- [ ] 13.4 Manual smoke test under desktop Obsidian with `transport=stdio` (regression check on the upstream path)

## 14. Integration + docs

- [x] 14.1 Add an end-to-end integration test in `gateway/test/e2e.test.ts`: start gateway, create a term session with `bash -i`, send `echo hi`, assert output; create an acp session with a stub agent script, assert JSON-RPC round-trip
- [x] 14.2 Write `docs/quickstart.md`: clone, `docker compose up`, install both plugins, configure gateway URL, open each pane
- [x] 14.3 Write `docs/security.md`: single-user threat model, non-root container, no public exposure, where keys live
- [x] 14.4 Update the wiki page "Running CLI Agents in Browser-Hosted Obsidian (Ignis)" with a link to this repo and a "shipped, see quickstart" note in the build-brief section
- [x] 14.5 Add root `LICENSE` and a `CONTRIBUTING.md` noting the upstream git remote for the chat plugin fork
