import type { AgentConfig } from "../acp/acp-client";
import type { Logger } from "../utils/logger";
import type {
	ExitHandler,
	ErrorHandler,
	Transport,
	TransportConnection,
} from "./types";

/**
 * Remote transport: drives an agent that runs server-side in the
 * `ignis-agent-gateway`. The gateway is a transparent byte pipe — binary ws
 * frames carry raw agent stdin/stdout bytes, text ws frames carry gateway
 * control messages (`agent_exit`). The SDK's `ndJsonStream` consumes the
 * reconstructed byte stream exactly as it would a local stdio pair.
 *
 * No `child_process`, no native modules — loads under Ignis.
 */
export class RemoteWsTransport implements Transport {
	readonly isLocal = false;
	private ws: WebSocket | null = null;
	private sessionId: string | null = null;
	private exitHandlers: ExitHandler[] = [];
	private errorHandlers: ErrorHandler[] = [];
	private stderrHandlers: Array<(text: string) => void> = [];
	private outputController: ReadableStreamDefaultController<Uint8Array> | null =
		null;
	private pendingChunks: Uint8Array[] = [];
	private disposed = false;

	constructor(
		private gatewayUrl: string,
		private logger: Logger,
	) {}

	async open(config: AgentConfig): Promise<TransportConnection> {
		const httpBaseUrl = this.gatewayUrl.replace(/^ws/, "http");
		const cwd = config.workingDirectory;
		const body = {
			transport: "acp",
			cmd: config.command.trim(),
			args: config.args,
			cwd,
			env: config.env,
		};

		let res: Response;
		try {
			res = await fetch(`${httpBaseUrl}/sessions`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
		} catch (err) {
			throw new Error(
				`gateway unreachable at ${this.gatewayUrl}: ${String(err)}`,
			);
		}
		if (!res.ok) {
			const text = await res.text().catch(() => "");
			throw new Error(`gateway ${res.status}: ${text || res.statusText}`);
		}
		const { id, wsPath } = (await res.json()) as {
			id: string;
			wsPath: string;
		};
		this.sessionId = id;

		const ws = new WebSocket(`${this.gatewayUrl.replace(/\/$/, "")}${wsPath}`);
		ws.binaryType = "arraybuffer";
		this.ws = ws;

		const input = new WritableStream<Uint8Array>({
			write: (chunk: Uint8Array) => {
				if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
					// Backpressure: buffer until the socket opens.
					this.pendingChunks.push(chunk);
					return;
				}
				this.ws.send(chunk);
			},
			close: () => {
				// Sending ACP `shutdown` is the client's job (AcpClient.disconnect);
				// here we just stop writing.
			},
		});

		const output = new ReadableStream<Uint8Array>({
			start: (controller) => {
				this.outputController = controller;
			},
		});

		ws.addEventListener("open", () => {
			this.logger.log(
				`[RemoteWsTransport] connected to /acp/${this.sessionId}`,
			);
			for (const chunk of this.pendingChunks) {
				ws.send(chunk);
			}
			this.pendingChunks = [];
		});

		ws.addEventListener("message", (ev: MessageEvent) => {
			if (this.disposed || !this.outputController) return;
			if (typeof ev.data === "string") {
				this.handleControl(ev.data);
			} else if (ev.data instanceof ArrayBuffer) {
				this.outputController.enqueue(new Uint8Array(ev.data));
			}
		});

		ws.addEventListener("close", (ev: CloseEvent) => {
			this.logger.log(
				`[RemoteWsTransport] ws close code=${ev.code} reason=${ev.reason}`,
			);
			if (this.disposed) return;
			if (ev.code !== 1000) {
				for (const h of this.errorHandlers) {
					h(new Error(`connection lost (code ${ev.code})`));
				}
			}
			try {
				this.outputController?.close();
			} catch {
				// already closed
			}
		});

		ws.addEventListener("error", () => {
			for (const h of this.errorHandlers) {
				h(new Error("gateway socket error"));
			}
		});

		return {
			input,
			output,
			pid: null,
			onExit: (h) => this.exitHandlers.push(h),
			onError: (h) => this.errorHandlers.push(h),
			onStderr: (h) => this.stderrHandlers.push(h),
		};
	}

	private handleControl(text: string): void {
		let msg: { type?: string; code?: number };
		try {
			msg = JSON.parse(text);
		} catch {
			return;
		}
		if (msg.type === "agent_exit") {
			const code = typeof msg.code === "number" ? msg.code : null;
			this.logger.log(`[RemoteWsTransport] agent_exit code=${code}`);
			for (const h of this.exitHandlers) h(code, null);
			try {
				this.outputController?.close();
			} catch {
				// already closed
			}
		}
	}

	kill(): void {
		// The gateway reaps the agent on ws close (ACP shutdown + SIGKILL after
		// grace). Closing the socket is the kill signal.
		try {
			this.ws?.close();
		} catch {
			// already closed
		}
	}

	dispose(): void {
		this.disposed = true;
		try {
			this.ws?.close();
		} catch {
			// already closed
		}
		this.ws = null;
		this.sessionId = null;
		this.outputController = null;
		this.pendingChunks = [];
		this.exitHandlers = [];
		this.errorHandlers = [];
		this.stderrHandlers = [];
	}
}
