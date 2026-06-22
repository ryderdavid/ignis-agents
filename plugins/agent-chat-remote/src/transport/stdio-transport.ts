import { spawn, type ChildProcess } from "child_process";
import { Platform } from "obsidian";
import type { AgentConfig } from "../acp/acp-client";
import {
	getEnhancedWindowsEnv,
	prepareShellCommand,
} from "../utils/platform";
import { resolveNodeDirectory } from "../utils/paths";
import {
	getCommandNotFoundSuggestion,
	getSpawnErrorInfo,
} from "../utils/error-utils";
import type { Logger } from "../utils/logger";
import type AgentClientPlugin from "../plugin";
import type {
	ExitHandler,
	ErrorHandler,
	Transport,
	TransportConnection,
} from "./types";

/**
 * Local stdio transport. This is a mechanical extraction of the original
 * `AcpClient.initialize()` spawn block (lines 188–336) plus `killProcessTree()`.
 *
 * This module imports `child_process` at the top level. It is therefore loaded
 * **lazily** via dynamic `import()` only when `transport === "stdio"`, so the
 * `child_process` module is never imported on the remote path (and never under
 * Ignis, where it doesn't exist).
 */
export class StdioTransport implements Transport {
	readonly isLocal = true;
	private child: ChildProcess | null = null;
	private exitHandlers: ExitHandler[] = [];
	private errorHandlers: ErrorHandler[] = [];
	private stderrHandlers: Array<(text: string) => void> = [];

	constructor(
		private plugin: AgentClientPlugin,
		private logger: Logger,
	) {}

	async open(config: AgentConfig): Promise<TransportConnection> {
		const command = config.command.trim();
		const args = config.args.length > 0 ? [...config.args] : [];

		let baseEnv: NodeJS.ProcessEnv = {
			...process.env,
			...(config.env || {}),
		};

		if (Platform.isWin && !this.plugin.settings.windowsWslMode) {
			baseEnv = getEnhancedWindowsEnv(baseEnv);
		}

		const nodeDir = resolveNodeDirectory(this.plugin.settings.nodePath);
		if (nodeDir) {
			const separator = Platform.isWin ? ";" : ":";
			baseEnv.PATH = baseEnv.PATH
				? `${nodeDir}${separator}${baseEnv.PATH}`
				: nodeDir;
		}

		const prepared = prepareShellCommand(command, args, config.workingDirectory, {
			wslMode: this.plugin.settings.windowsWslMode,
			wslDistribution: this.plugin.settings.windowsWslDistribution,
			nodeDir,
			alwaysEscape: true,
		});

		const childProcess = spawn(prepared.command, prepared.args, {
			stdio: ["pipe", "pipe", "pipe"],
			env: baseEnv,
			cwd: config.workingDirectory,
			shell: prepared.needsShell,
			detached: !Platform.isWin,
		});
		this.child = childProcess;

		const agentLabel = `${config.displayName} (${config.id})`;

		childProcess.on("spawn", () => {
			this.logger.log(
				`[StdioTransport] ${agentLabel} spawned, PID:`,
				childProcess.pid,
			);
		});

		childProcess.on("error", (error) => {
			this.logger.error(`[StdioTransport] ${agentLabel} error:`, error);
			for (const h of this.errorHandlers) {
				h(
					Object.assign(new Error(String(error)), {
						processError: {
							type: "spawn_failed" as const,
							agentId: config.id,
							errorCode: (error as NodeJS.ErrnoException).code,
							originalError: error,
							...getSpawnErrorInfo(
								error,
								command,
								agentLabel,
								this.plugin.settings.windowsWslMode,
							),
						},
					}),
				);
			}
		});

		childProcess.on("exit", (code, signal) => {
			this.logger.log(
				`[StdioTransport] ${agentLabel} exit code:`,
				code,
				"signal:",
				signal,
			);
			if (code === 127) {
				for (const h of this.errorHandlers) {
					h(
						Object.assign(new Error(`command not found: ${command}`), {
							processError: {
								type: "command_not_found" as const,
								agentId: config.id,
								exitCode: code,
								title: "Command Not Found",
								message: `The command "${command}" could not be found. Please check the path configuration for ${agentLabel}.`,
								suggestion: getCommandNotFoundSuggestion(
									command,
									this.plugin.settings.windowsWslMode,
								),
							},
						}),
					);
				}
			}
			for (const h of this.exitHandlers) h(code, signal);
		});

		childProcess.stderr?.setEncoding("utf8");
		childProcess.stderr?.on("data", (data: string) => {
			for (const h of this.stderrHandlers) h(data);
		});

		if (!childProcess.stdin || !childProcess.stdout) {
			throw new Error("Agent process stdin/stdout not available");
		}

		const stdin = childProcess.stdin;
		const stdout = childProcess.stdout;

		const input = new WritableStream<Uint8Array>({
			write(chunk: Uint8Array) {
				stdin.write(chunk);
			},
			close() {
				stdin.end();
			},
		});
		const output = new ReadableStream<Uint8Array>({
			start(controller) {
				stdout.on("data", (chunk: Uint8Array) => controller.enqueue(chunk));
				stdout.on("end", () => controller.close());
				stdout.on("error", (err) => controller.error(err));
			},
		});

		return {
			input,
			output,
			pid: childProcess.pid ?? null,
			onExit: (h) => this.exitHandlers.push(h),
			onError: (h) => this.errorHandlers.push(h),
			onStderr: (h) => this.stderrHandlers.push(h),
		};
	}

	kill(): void {
		const proc = this.child;
		if (!proc) return;
		const pid = proc.pid;
		this.logger.log(`[StdioTransport] Killing process tree (PID: ${pid})`);
		try {
			if (Platform.isWin && pid) {
				spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
					stdio: "ignore",
				});
			} else if (pid) {
				process.kill(-pid, "SIGTERM");
			} else {
				proc.kill();
			}
		} catch {
			try {
				proc.kill();
			} catch {
				// already dead
			}
		}
	}

	dispose(): void {
		this.child = null;
		this.exitHandlers = [];
		this.errorHandlers = [];
		this.stderrHandlers = [];
	}
}
