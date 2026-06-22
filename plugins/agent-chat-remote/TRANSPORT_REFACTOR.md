# Transport refactor — `obsidian-agent-chat-remote`

This fork adds a **remote-WebSocket transport** so the plugin can drive a CLI agent
that runs server-side in the `ignis-agent-gateway` sidecar, instead of spawning the
agent locally with `child_process`. This is what makes the plugin load under
**Ignis** (browser-hosted Obsidian), where `child_process` doesn't exist.

## The spawn call site (the single thing that breaks under Ignis)

**File:** `src/acp/acp-client.ts`
**Method:** `AcpClient.initialize(config)` (~line 110)
**Spawn:** line 215 — `const agentProcess = spawn(spawnCommand, spawnArgs, { stdio: ["pipe","pipe","pipe"], ... })`
**Stream seam:** lines 319–347 — the agent's `stdin`/`stdout` are wrapped into a
`WritableStream`/`ReadableStream` pair, then handed to
`acp.ndJsonStream(input, output)`, then to `new acp.ClientSideConnection(handler, stream)`.

Everything upstream of the stream seam (ACP message handling via `AcpHandler`, the
`ClientSideConnection`, session lifecycle, the React UI) is browser-safe. The bug
under Ignis is *only* the `spawn()` call and the `child_process` import at the top
of the file.

## The refactor

Extract the "produce a byte-stream pair + process lifecycle" concern behind a
`Transport` interface (see `src/transport/types.ts`). Two implementations:

- **`StdioTransport`** (`src/transport/stdio-transport.ts`) — the existing behavior,
  extracted verbatim: `child_process.spawn`, stdio pipes, detached process group,
  stderr capture, exit/error events. **Loaded lazily** (dynamic `import()`) only
  when `transport === "stdio"`, so the `child_process` module is never imported on
  the remote path (and never imported under Ignis).
- **`RemoteWsTransport`** (`src/transport/remote-ws-transport.ts`) — new. Calls
  `POST /sessions` on the gateway, opens a WebSocket to `/acp/<id>`, and exposes a
  `(WritableStream, ReadableStream)` pair backed by binary ws frames. The SDK's
  `ndJsonStream` consumes it exactly as it consumes the stdio pair — the gateway is
  a transparent byte pipe, so ACP framing is untouched.

`AcpClient.initialize()` is changed minimally: it calls `this.transport.open(config)`
to obtain `{ input, output, onExit, onError, kill }`, then proceeds with
`acp.ndJsonStream` + `ClientSideConnection` exactly as before. The spawn/exit/error
handlers that were inline move into the transport implementations.

## Settings

- `transport`: `"stdio" | "remote"`. Default `"remote"` when `gatewayUrl` is set,
  else `"stdio"` (preserves desktop behavior for users who don't run a gateway).
- `gatewayUrl`: e.g. `ws://localhost:7681`.
- **No credential fields.** API keys live in the gateway env, never in the plugin.

## Gateway contract

`RemoteWsTransport` expects the gateway's `/acp/:id` to be a transparent byte pipe
(see `specs/agent-gateway/spec.md`):
- Binary ws frames = raw agent stdin/stdout bytes (both directions).
- Text ws frames = gateway control messages (`{"type":"agent_exit","code":N}`).

## Rebase notes

The diff against upstream is concentrated in:
- `src/acp/acp-client.ts` — `initialize()` uses `this.transport.open(...)` instead
  of inline `spawn()`; `disconnect()`/`cancel()` use `transport.kill()`.
- `src/transport/` — new directory (interface + two impls + gateway client).
- `src/plugin.ts` / `src/ui/SettingsTab.ts` — `transport` + `gatewayUrl` settings.
- `src/types/agent.ts` — settings type additions.

If upstream later lands its own remote transport, the fork collapses to just the
settings + the transport selection.

## Verifying the stdio path is unchanged

`StdioTransport` is a mechanical extraction of the existing spawn block (lines
188–336 and the kill logic in `cancel`/`disconnect`). The behavior — detached
process group on Unix, `taskkill /T` on Windows, exit-code-127 handling, stderr
capture — is preserved. Desktop users who leave `transport = "stdio"` get the
original behavior; the `child_process` import is lazy so it's only paid for when
actually used.

## Lazy-import guarantee (tasks 13.1 / 13.2)

- `RemoteWsTransport` (`src/transport/remote-ws-transport.ts`) imports **no** Node
  modules — only the native browser `WebSocket` and `fetch`. It is safe to load
  under Ignis.
- `StdioTransport` (`src/transport/stdio-transport.ts`) imports `child_process`, but
  the module is loaded **only** via dynamic `import("../transport/stdio-transport")`
  inside `AcpClient.createTransport()`, and only when `transport === "stdio"`. On
  the remote path (and under Ignis) it is never imported, so `child_process` is
  never required by the transport layer.
- Verified in the esbuild bundle: the `child_process` requires sit inside esbuild's
  `io(()=>{...})` lazy initializers keyed to the `StdioTransport` module; they fire
  only when `StdioTransport` is constructed.

### Known limitation (pre-existing, upstream)

The transport layer is fully lazy, but the broader plugin still eagerly imports
`utils/platform.ts` and `utils/paths.ts` (each `import { execFile } from
"child_process"` / `import { execSync } from "child_process"`) from several UI and
service modules (`ChatPanel.tsx`, `SettingsTab.ts`, `useChatActions.ts`,
`terminal-handler.ts`, …). These are **upstream** eager imports unrelated to the
transport refactor; making them lazy (or routing path/shell resolution through the
gateway on the remote path) is a separate follow-up needed for the plugin to fully
load under Ignis. This fork's scope is the ACP transport seam; the upstream utility
lazy-loading is tracked as a follow-up.
