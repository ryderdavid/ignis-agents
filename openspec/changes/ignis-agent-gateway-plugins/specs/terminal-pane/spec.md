## ADDED Requirements

### Requirement: Plugin registers a terminal-pane view
The plugin SHALL register an Obsidian view type `terminal-pane` that mounts an
`@xterm/xterm` `Terminal` instance into the leaf's container element. The view
SHALL focus the terminal on click and on first mount.

#### Scenario: Open terminal pane
- **WHEN** the user runs the "Open terminal pane" command
- **THEN** a new leaf opens containing an xterm.js terminal that is focused and
  ready for input

#### Scenario: Close terminal pane
- **WHEN** the user closes the leaf
- **THEN** the plugin sends a `kill` control message (if connected) and closes the
  WebSocket

### Requirement: Plugin connects to the gateway PTY service
The plugin SHALL call `POST /sessions` with `{"transport":"term","cmd":<cmd>,"cwd":<cwd>}`
on the gateway, then open a WebSocket to the returned `wsPath`. The `cmd` and `cwd`
SHALL default to plugin settings (`defaultCommand` default `"opencode"`,
`defaultCwd` default the vault path).

#### Scenario: Default command
- **WHEN** the user opens a terminal pane and `defaultCommand` is unset
- **THEN** the plugin starts a session with `cmd: "opencode"` and `cwd` set to the
  vault path

#### Scenario: Shell command
- **WHEN** the user runs "Open terminal pane (shell)"
- **THEN** the plugin starts a session with `cmd: "bash"`

#### Scenario: Gateway unreachable
- **WHEN** `POST /sessions` fails
- **THEN** the terminal pane shows the error inline (e.g. "gateway unreachable at
  <url>") and does not open a WebSocket

### Requirement: Plugin forwards bytes bidirectionally
The plugin SHALL forward keystrokes from xterm.js to the WebSocket as binary
frames, and write binary frames received from the WebSocket to xterm.js.

#### Scenario: Keystroke to PTY
- **WHEN** the user types into the terminal
- **THEN** `terminal.onData` fires and the plugin sends those bytes as a binary
  WebSocket frame

#### Scenario: PTY output to screen
- **WHEN** the gateway sends a binary WebSocket frame
- **THEN** the plugin writes those bytes to the terminal via `terminal.write`

### Requirement: Plugin resizes the PTY on pane resize
The plugin SHALL use `@xterm/addon-fit` to measure the current cols/rows of the
terminal and send a `{"type":"resize","cols":N,"rows:N}` control message whenever
the pane or window is resized. An initial resize SHALL be sent immediately after
the WebSocket opens.

#### Scenario: Pane resized
- **WHEN** the user resizes the Obsidian leaf or window
- **THEN** the plugin computes the new cols/rows via `FitAddon` and sends a resize
  control message to the gateway

#### Scenario: Initial resize on connect
- **WHEN** the WebSocket opens
- **THEN** the plugin sends an initial resize control message with the current
  cols/rows before any other traffic

### Requirement: Plugin handles PTY exit and disconnect
The plugin SHALL handle the `{"type":"exit","code":N}` control message by showing
"process exited (code N)" in the terminal and disabling input. On abnormal
WebSocket close, the plugin SHALL show "connection lost" and offer a reconnect
action that re-creates the session.

#### Scenario: Clean exit
- **WHEN** the gateway sends `{"type":"exit","code":0}`
- **THEN** the terminal shows "process exited (code 0)" and input is disabled

#### Scenario: Abnormal disconnect with reconnect
- **WHEN** the WebSocket closes abnormally
- **THEN** the terminal shows "connection lost — press R to reconnect" and pressing
  R creates a new session and reopens the WebSocket

### Requirement: Plugin loads under Ignis (browser-only environment)
The plugin SHALL only depend on browser-safe packages at module load time. It
MUST NOT import `child_process`, `node-pty`, or any Node native module. xterm.js
and its addons (`@xterm/addon-fit`, `@xterm/addon-web-links`) are pure JS and
MUST load without error under Ignis.

#### Scenario: Load under Ignis
- **WHEN** the plugin is loaded in a browser-only environment
- **THEN** no Node-only module is imported and the terminal pane opens and connects
  to the configured gateway

### Requirement: Plugin settings
The plugin SHALL expose settings: `gatewayUrl` (default `ws://localhost:7681`),
`defaultCommand` (default `"opencode"`), `defaultCwd` (default the vault path),
`scrollback` (default 5000), `fontFamily`, and `fontSize`.

#### Scenario: Settings persist
- **WHEN** the user changes `gatewayUrl` in settings
- **THEN** the next terminal pane opened uses the new gateway URL
