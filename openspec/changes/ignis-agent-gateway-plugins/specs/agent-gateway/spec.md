## ADDED Requirements

### Requirement: Gateway exposes a health endpoint
The gateway SHALL expose `GET /health` over HTTP and return a 200 with a JSON body
indicating gateway readiness, including gateway version and the set of installed
agent binaries.

#### Scenario: Healthy gateway
- **WHEN** a client sends `GET /health` to a running gateway
- **THEN** the gateway responds with HTTP 200 and a JSON body containing at least
  `{"status":"ok","version":"<semver>","agents":["opencode","claude-code","codex"]}`

#### Scenario: Gateway not yet ready
- **WHEN** the gateway is starting and its session registry is not initialized
- **THEN** `GET /health` responds with HTTP 503 and a JSON body `{"status":"starting"}`

### Requirement: Gateway creates sessions on demand
The gateway SHALL expose `POST /sessions` over HTTP. The request body selects the
transport kind (`acp` or `term`), the command to run, the working directory, and
optional env. The response returns a session id and the WebSocket path to connect
to.

#### Scenario: Create an ACP session
- **WHEN** a client sends `POST /sessions` with `{"transport":"acp","cmd":"opencode","cwd":"/vaults/ObsidianVault"}`
- **THEN** the gateway responds with HTTP 201 and a JSON body containing
  `{"id":"<uuid>","wsPath":"/acp/<uuid>"}`

#### Scenario: Create a terminal session
- **WHEN** a client sends `POST /sessions` with `{"transport":"term","cmd":"bash","cwd":"/vaults/ObsidianVault"}`
- **THEN** the gateway responds with HTTP 201 and a JSON body containing
  `{"id":"<uuid>","wsPath":"/term/<uuid>"}`

#### Scenario: Unknown transport kind
- **WHEN** a client sends `POST /sessions` with `{"transport":"nope"}`
- **THEN** the gateway responds with HTTP 400 and a JSON body `{"error":"unknown transport"}`

#### Scenario: Command not installed
- **WHEN** a client sends `POST /sessions` with `{"cmd":"some-missing-binary"}`
- **THEN** the gateway responds with HTTP 422 and a JSON body naming the missing
  command

### Requirement: Gateway bridges ACP JSON-RPC over WebSocket
The gateway SHALL accept a WebSocket connection at `/acp/:id` for an existing ACP
session and pipe the agent process's stdio as a **transparent byte stream** over
binary WebSocket frames. The gateway MUST NOT interpret, frame, or rewrite ACP
JSON-RPC — it forwards raw stdin/stdout bytes so the client can run `ndJsonStream`
on the reconstructed stream exactly as it would locally. Text WebSocket frames are
reserved for gateway control messages (e.g. `agent_exit`).

#### Scenario: Client sends bytes, agent receives them on stdin
- **WHEN** the client sends a binary WebSocket frame
- **THEN** the gateway writes those bytes to the agent process's stdin unchanged

#### Scenario: Agent emits stdout bytes, client receives them
- **WHEN** the agent process emits bytes on stdout
- **THEN** the gateway sends those bytes as a binary WebSocket frame to the client

#### Scenario: Agent process exits
- **WHEN** the agent process exits (stdin EOF or non-zero exit)
- **THEN** the gateway sends a text control frame
  `{"type":"agent_exit","code":<n>}` and closes the WebSocket with a normal close
  code

#### Scenario: Client disconnects
- **WHEN** the WebSocket closes while the agent process is still running
- **THEN** the gateway sends the ACP `shutdown` request (best-effort) and, after
  `agentShutdownGraceMs` (default 5000), SIGKILLs the agent process

### Requirement: Gateway streams raw PTY bytes over WebSocket
The gateway SHALL accept a WebSocket connection at `/term/:id` for an existing
terminal session. Binary WebSocket frames carry raw PTY bytes (client→server is
stdin, server→client is stdout/stderr). Text WebSocket frames carry JSON control
messages.

#### Scenario: Keystroke forwarded to PTY
- **WHEN** the client sends a binary WebSocket frame
- **THEN** the gateway writes those bytes to the session's PTY master stdin

#### Scenario: PTY output forwarded to client
- **WHEN** the PTY master emits output bytes
- **THEN** the gateway sends those bytes as a binary WebSocket frame to the client

#### Scenario: Resize control message
- **WHEN** the client sends a text frame `{"type":"resize","cols":80,"rows":24}`
- **THEN** the gateway resizes the PTY to the given cols/rows

#### Scenario: Kill control message
- **WHEN** the client sends a text frame `{"type":"kill"}`
- **THEN** the gateway SIGKILLs the PTY child process and closes the WebSocket with
  a normal close code

#### Scenario: PTY child exits
- **WHEN** the PTY child process exits
- **THEN** the gateway sends a text frame `{"type":"exit","code":<n>}` and closes
  the WebSocket

### Requirement: Gateway keeps PTY sessions alive across short disconnects
The gateway SHALL keep a terminal session's PTY alive for `sessionTtlMs` (default
60000) after a WebSocket disconnect, to allow reconnection. After the TTL expires
with no reconnect, the gateway SHALL kill the PTY child.

#### Scenario: Reconnect within TTL
- **WHEN** a client disconnects from `/term/:id` and reconnects within
  `sessionTtlMs`
- **THEN** the gateway attaches the new WebSocket to the existing PTY and resumes
  streaming; the client sees the PTY's current screen state on subsequent output

#### Scenario: TTL expiry
- **WHEN** a terminal session is disconnected and no client reconnects within
  `sessionTtlMs`
- **THEN** the gateway SIGKILLs the PTY child and removes the session from the
  registry

### Requirement: Gateway runs as non-root with credentials in env only
The gateway container SHALL run as a non-root user. Model-provider credentials
SHALL be supplied via container environment variables and MUST NOT be written to
disk or logged. The gateway MUST NOT expose credentials to connected clients.

#### Scenario: Credentials not leaked
- **WHEN** any WebSocket or HTTP response is inspected
- **THEN** no model-provider API key appears anywhere in the response payload or
  headers

#### Scenario: Non-root execution
- **WHEN** the gateway process is inspected inside the container
- **THEN** its effective UID is not 0

### Requirement: Gateway is deployable as a Docker Compose sidecar
The gateway SHALL ship with a Dockerfile and a Docker Compose service definition
that mounts the vault directory read-write and declares credential environment
variables. The service MUST be addable to an existing Ignis Compose stack without
modifying Ignis's own service definition.

#### Scenario: Compose up
- **WHEN** `docker compose up` is run with the gateway service included
- **THEN** the gateway container starts, `/vaults/ObsidianVault` is mounted
  read-write inside the container, and `GET /health` returns 200 within 10 seconds
