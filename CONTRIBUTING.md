# Contributing

## Repo layout

- `gateway/` — the `ignis-agent-gateway` Node service (HTTP + WebSocket sidecar).
- `plugins/terminal-pane/` — the `obsidian-terminal-pane` plugin (xterm.js + ws).
- `plugins/agent-chat-remote/` — a **fork** of the upstream
  [`RAIT-09/obsidian-agent-client`](https://github.com/RAIT-09/obsidian-agent-client)
  ACP chat plugin, with a remote-WebSocket transport added. See
  [`plugins/agent-chat-remote/TRANSPORT_REFACTOR.md`](./plugins/agent-chat-remote/TRANSPORT_REFACTOR.md).
- `docker/` — Compose service definition.
- `docs/` — architecture, security, quick start.

## Development

```sh
npm install                       # root workspaces (gateway + terminal-pane)
npm run build --workspaces
npm test                          # gateway tests (vitest)
```

The chat-plugin fork is a standalone workspace (not in the root npm workspaces)
because it carries its own toolchain. Work in it directly:

```sh
cd plugins/agent-chat-remote
npm install
npm run build      # tsc -noEmit -skipLibCheck && esbuild
```

## The chat-plugin fork

`plugins/agent-chat-remote/` preserves the upstream git history. The upstream
remote is configured as `upstream`:

```sh
cd plugins/agent-chat-remote
git remote -v
# upstream  https://github.com/RAIT-09/obsidian-agent-client
```

To rebase on upstream:

```sh
git fetch upstream
git rebase upstream/main   # or the appropriate branch
```

The fork's diff against upstream is concentrated in `src/acp/acp-client.ts`
(transport selection), the new `src/transport/` directory, and the
`transport`/`gatewayUrl` settings. If upstream later lands its own remote
transport, the fork collapses cleanly.

## Conventions

- Gateway: TypeScript, ESM, Node 20, `ws` + `node-pty`. Biome for format/lint
  (`npm run lint` at root).
- Terminal-pane plugin: TypeScript, esbuild, `@xterm/xterm`. **No Node modules**
  in the bundle — must load under Ignis (browser-only).
- Chat-plugin fork: follows the upstream's own conventions (tabs, Prettier,
  React). See its `AGENTS.md`.
