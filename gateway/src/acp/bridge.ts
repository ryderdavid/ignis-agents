import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { WebSocket } from "ws";
import type { Logger } from "../logger.js";
import type { Config } from "../config.js";
import type { SessionRegistry } from "../sessions/registry.js";
import type { CreateSessionInput } from "../sessions/registry.js";
import type { AcpChild, Session } from "../sessions/types.js";

export interface AcBridgeDeps {
  config: Config;
  logger: Logger;
  registry: SessionRegistry;
}

/**
 * Spawns an ACP agent child for a new session. The agent's stdio is bridged to
 * WebSocket clients in `attach`. Frames are newline-delimited JSON-RPC over stdio
 * and text WebSocket frames over ws — forwarded verbatim.
 */
export function createAcpSessionFactory(deps: AcBridgeDeps) {
  const { config, logger, registry } = deps;
  return function spawnAcpSession(input: CreateSessionInput): Session {
    const { cmd, cwd, env } = input;
    const child = spawn(cmd, [], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    }) as ChildProcessWithoutNullStreams;

    const session: Session = {
      id: "",
      transport: "acp",
      cmd,
      cwd,
      child: { kind: "acp", process: child } satisfies AcpChild,
      clients: new Set<WebSocket>(),
      createdAt: Date.now(),
      exited: false,
    };

    let stdoutBuffer: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => {
      // Forward raw bytes verbatim as binary WebSocket frames. The client
      // reconstructs the byte stream and runs ndJsonStream on it — same as a
      // local stdio connection, just moved over the wire.
      for (const ws of session.clients) {
        if (ws.readyState === ws.OPEN) ws.send(chunk, { binary: true });
      }
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      logger.warn("acp.stderr", { id: session.id, chunk: chunk.trimEnd() });
    });

    child.on("exit", (code, signal) => {
      session.exited = true;
      const exitCode = code ?? (signal ? -1 : 0);
      logger.info("acp.exit", { id: session.id, code: exitCode, signal });
      const frame = JSON.stringify({ type: "agent_exit", code: exitCode });
      for (const ws of session.clients) {
        if (ws.readyState === ws.OPEN) {
          ws.send(frame);
          ws.close(1000, "agent exited");
        }
      }
      registry.killAndRemove(session, "agent_exit");
    });

    child.on("error", (err) => {
      logger.error("acp.child_error", { id: session.id, err: String(err) });
      session.exited = true;
      const frame = JSON.stringify({ type: "agent_exit", code: -1 });
      for (const ws of session.clients) {
        if (ws.readyState === ws.OPEN) {
          ws.send(frame);
          ws.close(1011, "agent error");
        }
      }
      registry.killAndRemove(session, "child_error");
    });

    return session;
  };
}

export function attachAcpClient(ws: WebSocket, session: Session, deps: AcBridgeDeps): void {
  const { config, logger, registry } = deps;
  session.clients.add(ws);
  registry.cancelTtl(session);

  ws.on("message", (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
    if (!isBinary) {
      // Text frames are control messages; the ACP client doesn't send any today,
      // but ignore gracefully rather than corrupting the agent's stdin.
      logger.warn("acp.text_frame_ignored", { id: session.id });
      return;
    }
    const buf = Buffer.isBuffer(data)
      ? data
      : Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.from(data);
    const child = session.child;
    if (child.kind !== "acp") return;
    if (session.exited) return;
    if (child.process.stdin.destroyed) return;
    child.process.stdin.write(buf);
  });

  ws.on("close", () => {
    session.clients.delete(ws);
    logger.info("acp.client_close", { id: session.id, remaining: session.clients.size });
    if (session.clients.size === 0 && !session.exited) {
      const child = session.child;
      if (child.kind === "acp") {
        try {
          child.process.stdin.write('{"jsonrpc":"2.0","method":"shutdown","id":"shutdown"}\n');
        } catch {
          // best-effort
        }
      }
      setTimeout(() => {
        if (!session.exited) registry.killAndRemove(session, "shutdown_grace");
      }, config.agentShutdownGraceMs).unref?.();
    }
  });

  ws.on("error", (err) => {
    logger.warn("acp.ws_error", { id: session.id, err: String(err) });
  });
}
