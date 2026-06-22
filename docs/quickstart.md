# Quick start

This guide brings up the `ignis-agent-gateway` sidecar and the two Obsidian plugins.

## Prerequisites

- Docker + Docker Compose
- An Obsidian vault (the same one Ignis serves, if you're using Ignis)
- One or more CLI agents installed on the host: `opencode`, `claude-code`, `codex`
  (optional — `bash` works for testing)

## 1. Start the gateway

```sh
git clone <this-repo> ignis-agents
cd ignis-agents
```

Edit `docker/docker-compose.yml`:

- Set the vault bind-mount source to your vault path.
- Put your model-provider keys in `docker/.env`:

  ```sh
  cat > docker/.env <<'EOF'
  ANTHROPIC_API_KEY=sk-ant-...
  OPENAI_API_KEY=sk-...
  EOF
  ```

- (Optional) bind-mount agent binaries read-only so the container can exec them
  (see [`docker/README.md`](../docker/README.md)).

Bring it up:

```sh
docker compose -f docker/docker-compose.yml up -d
curl http://127.0.0.1:7681/health
# {"status":"ok","version":"0.1.0","agents":["opencode","claude-code","codex","bash","sh"]}
```

## 2. Install the terminal-pane plugin (recommended first)

```sh
cd plugins/terminal-pane
npm install
npm run build
```

Copy `manifest.json`, `main.js`, `styles.css` into your vault under
`<vault>/.obsidian/plugins/terminal-pane/`. Enable it in Obsidian settings.

In the plugin settings, set **Gateway URL** to `ws://localhost:7681` (or
`ws://ignis-agent-gateway:7681` if Obsidian runs in the same Compose network as
Ignis).

Run **Open terminal pane (shell)** from the command palette. You should get a
working `bash` in an Obsidian leaf. Try **Open terminal pane (opencode)** to run
the opencode TUI.

## 3. Install the agent-chat-remote plugin

```sh
cd plugins/agent-chat-remote
npm install
npm run build
```

Copy `manifest.json`, `main.js`, `styles.css` into
`<vault>/.obsidian/plugins/obsidian-agent-client/`. Enable it.

In settings → **Transport**:

- **Agent transport**: `remote`
- **Gateway URL**: `ws://localhost:7681`

Start a chat. The agent runs in the gateway container against your vault; the
chat pane renders streamed replies.

## 4. Desktop (non-Ignis) usage

Both plugins also work in desktop Obsidian pointed at a localhost gateway. For
the chat plugin, you can alternatively set **Agent transport** to `stdio` to
spawn the agent locally (the original upstream behavior — no gateway needed).

## Troubleshooting

- **`POST /sessions` returns 422 command not installed** — the agent binary
  isn't on the container's PATH. Bind-mount it (see `docker/README.md`).
- **Terminal pane shows "gateway unreachable"** — check the gateway URL scheme
  (`ws://` not `http://`) and that `curl http://.../health` works.
- **Connection refused on host** — Docker Desktop port-forwarding quirk; the
  in-container healthcheck is authoritative. Use `docker exec` to debug, or
  bind `0.0.0.0` only behind a tunnel if you need remote access.
