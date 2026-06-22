import type { AgentConfig } from "../acp/acp-client";

/**
 * A byte-stream transport for ACP. The SDK's `ndJsonStream(input, output)` consumes
 * the `input`/`output` pair exactly as it would consume a local process's stdio.
 * Implementations: {@link StdioTransport} (local spawn) and {@link RemoteWsTransport}
 * (gateway WebSocket).
 */
export interface Transport {
	/** Whether this transport spawns a local child process. */
	readonly isLocal: boolean;

	/**
	 * Open the transport and return the byte-stream pair plus lifecycle hooks.
	 * For stdio: spawns the agent. For remote: creates the gateway session + ws.
	 */
	open(config: AgentConfig): Promise<TransportConnection>;

	/**
	 * Best-effort graceful shutdown: send ACP `shutdown`, then SIGKILL after the
	 * configured grace. Safe to call after exit.
	 */
	kill(): void;

	/** Release all resources (timers, sockets). Called on AcpClient teardown. */
	dispose(): void;
}

export interface TransportConnection {
	/** Bytes the SDK writes here are sent to the agent's stdin (local) or ws (remote). */
	input: WritableStream<Uint8Array>;
	/** Bytes from the agent's stdout (local) or ws (remote) are enqueued here. */
	output: ReadableStream<Uint8Array>;
	/** Local PID, or null for remote. Used for process-group kill on Unix. */
	pid: number | null;
	/** Subscribe to agent exit. code/signal null when unknown. */
	onExit(handler: ExitHandler): void;
	/** Subscribe to transport-level errors (spawn failure, ws error). */
	onError(handler: ErrorHandler): void;
	/** Subscribe to stderr text (local only; remote surfaces stderr via the gateway). */
	onStderr(handler: (text: string) => void): void;
}

export type ExitHandler = (code: number | null, signal: string | null) => void;
export type ErrorHandler = (err: Error) => void;
