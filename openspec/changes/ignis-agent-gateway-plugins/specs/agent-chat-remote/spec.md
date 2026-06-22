## ADDED Requirements

### Requirement: Plugin selects between stdio and remote-WebSocket transports
The plugin SHALL expose a `Transport` interface with two implementations:
`StdioTransport` (spawns the agent locally via `child_process` — the existing
behavior) and `RemoteWsTransport` (connects to the gateway over WebSocket). The
active transport SHALL be selected by a plugin setting (`transport`, values
`stdio` | `remote`, default `remote` when a gateway URL is set, else `stdio`).

#### Scenario: Default to remote when gateway configured
- **WHEN** the user sets `gatewayUrl` in settings and leaves `transport` unset
- **THEN** the plugin uses `RemoteWsTransport` for the next session

#### Scenario: Explicit stdio selection
- **WHEN** the user sets `transport` to `stdio`
- **THEN** the plugin uses `StdioTransport` regardless of `gatewayUrl`, and spawns
  the agent in-process

#### Scenario: No gateway and no stdio binary
- **WHEN** `transport` is `remote` and `gatewayUrl` is empty
- **THEN** the plugin surfaces a settings error in the chat view and does not
  attempt to start a session

### Requirement: RemoteWsTransport forwards ACP frames verbatim
`RemoteWsTransport` SHALL open a WebSocket to `ws://<gatewayUrl>/acp/<id>` (where
`<id>` is obtained from `POST /sessions`) and forward every ACP JSON-RPC frame
between the plugin's existing ACP handler and the gateway unchanged. It MUST NOT
rewrite, reorder, or coalesce frames.

#### Scenario: Outbound frame forwarded
- **WHEN** the plugin's ACP handler emits a JSON-RPC frame
- **THEN** `RemoteWsTransport` sends it as a WebSocket text frame to the gateway

#### Scenario: Inbound frame forwarded
- **WHEN** the gateway sends a WebSocket text frame
- **THEN** `RemoteWsTransport` passes the frame to the plugin's ACP handler
  unchanged

#### Scenario: Backpressure before socket open
- **WHEN** the plugin emits a frame before the WebSocket `open` event
- **THEN** `RemoteWsTransport` buffers the frame and flushes it on `open`

### Requirement: Plugin creates a gateway session before connecting
The plugin SHALL call `POST /sessions` on the gateway with the selected agent
command and working directory before opening the WebSocket. If the HTTP call fails,
the plugin MUST surface the error in the chat view and not open the WebSocket.

#### Scenario: Successful session creation
- **WHEN** the user starts a chat and the gateway is reachable
- **THEN** the plugin calls `POST /sessions`, receives an id, and opens the
  WebSocket to `/acp/<id>`

#### Scenario: Gateway unreachable
- **WHEN** `POST /sessions` fails (network error or non-2xx)
- **THEN** the chat view shows a "gateway unreachable" error and no agent process
  is started

### Requirement: Plugin cleans up the session on pane close
When the chat pane is closed, the plugin SHALL send the ACP `shutdown` request,
close the WebSocket cleanly, and (for `RemoteWsTransport`) rely on the gateway to
reap the agent process. For `StdioTransport`, the plugin SHALL kill the local child
directly.

#### Scenario: Close pane with remote transport
- **WHEN** the user closes the chat pane while connected over `RemoteWsTransport`
- **THEN** the plugin sends the ACP `shutdown` request, closes the WebSocket, and
  the gateway reaps the agent per its own shutdown-grace policy

#### Scenario: Close pane with stdio transport
- **WHEN** the user closes the chat pane while using `StdioTransport`
- **THEN** the plugin sends the ACP `shutdown` request and SIGKILLs the local child
  after a grace period

### Requirement: Plugin surfaces gateway errors in the chat view
The plugin SHALL surface transport errors (socket close, agent exit, gateway HTTP
errors) as human-readable messages in the chat view, distinguishing transient
disconnects (with a reconnect button) from fatal agent exits (with the exit code).

#### Scenario: Transient disconnect
- **WHEN** the WebSocket closes with an abnormal close code
- **THEN** the chat view shows "connection lost" and offers a "Reconnect" button

#### Scenario: Agent exited
- **WHEN** the gateway sends `{"type":"agent_exit","code":0}`
- **THEN** the chat view shows "agent exited (code 0)" and disables further input
  until the user starts a new session

### Requirement: Plugin never receives or stores API keys
The plugin SHALL NOT request, display, or store model-provider API keys. All
credential handling is the gateway's responsibility; the plugin only holds the
gateway URL.

#### Scenario: Settings panel has no key fields
- **WHEN** the user opens the plugin settings
- **THEN** no field for `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or any other
  provider credential is present

### Requirement: Plugin loads under Ignis (browser-only environment)
The plugin SHALL NOT import `child_process`, `node-pty`, or any Node native module
at module load time. `StdioTransport` MAY be present in the bundle but MUST be
loaded lazily and only when `transport === "stdio"`; under Ignis it MUST never be
instantiated.

#### Scenario: Load under Ignis
- **WHEN** the plugin is loaded in a browser-only environment (Ignis)
- **THEN** no `require('child_process')` or equivalent is executed at load time,
  and the plugin initializes without errors when `transport === "remote"`

#### Scenario: Stdio transport is lazy
- **WHEN** `transport === "remote"` on desktop Obsidian
- **THEN** the `child_process` module is not imported
