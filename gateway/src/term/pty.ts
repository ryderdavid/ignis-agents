import * as pty from "node-pty";
import type { WebSocket } from "ws";
import type { Logger } from "../logger.js";
import type { Config } from "../config.js";
import type { SessionRegistry } from "../sessions/registry.js";
import type { CreateSessionInput } from "../sessions/registry.js";
import type { Session, TermChild } from "../sessions/types.js";

export interface PtyDeps {
  config: Config;
  logger: Logger;
  registry: SessionRegistry;
}

type PtyControlMessage =
  | { type: "resize"; cols: number; rows: number }
  | { type: "sigint" }
  | { type: "kill" };

function isControl(v: unknown): v is PtyControlMessage {
  if (typeof v !== "object" || v === null) return false;
  const t = (v as { type?: unknown }).type;
  if (t === "sigint" || t === "kill") return true;
  if (t === "resize") {
    const c = (v as { cols?: unknown }).cols;
    const r = (v as { rows?: unknown }).rows;
    return typeof c === "number" && typeof r === "number";
  }
  return false;
}

export function createPtySessionFactory(deps: PtyDeps) {
  const { config, logger, registry } = deps;
  return function spawnPtySession(input: CreateSessionInput): Session {
    const { cmd, cwd, env } = input;
    const child = pty.spawn(cmd, [], {
      cwd,
      env: { ...process.env, ...env },
      cols: 80,
      rows: 24,
    });

    const session: Session = {
      id: "",
      transport: "term",
      cmd,
      cwd,
      child: { kind: "term", pty: child } satisfies TermChild,
      clients: new Set<WebSocket>(),
      createdAt: Date.now(),
      exited: false,
    };

    child.onData((data: string) => {
      for (const ws of session.clients) {
        if (ws.readyState === ws.OPEN) ws.send(data, { binary: true });
      }
    });

    child.onExit(({ exitCode, signal }) => {
      session.exited = true;
      const code = exitCode ?? (signal ? -1 : 0);
      logger.info("pty.exit", { id: session.id, code, signal });
      const frame = JSON.stringify({ type: "exit", code });
      for (const ws of session.clients) {
        if (ws.readyState === ws.OPEN) {
          ws.send(frame);
          ws.close(1000, "pty exited");
        }
      }
      registry.killAndRemove(session, "pty_exit");
    });

    return session;
  };
}

export function attachPtyClient(ws: WebSocket, session: Session, deps: PtyDeps): void {
  const { logger, registry } = deps;
  session.clients.add(ws);
  registry.cancelTtl(session);

  ws.on("message", (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
    if (session.exited) return;
    const child = session.child;
    if (child.kind !== "term") return;

    if (isBinary) {
      const buf = Buffer.isBuffer(data)
        ? data
        : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data);
      try {
        child.pty.write(buf.toString("utf8"));
      } catch (err) {
        logger.warn("pty.write_failed", { id: session.id, err: String(err) });
      }
      return;
    }

    const text = data.toString("utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      logger.warn("pty.bad_control_frame", { id: session.id, text });
      return;
    }
    if (!isControl(parsed)) {
      logger.warn("pty.unknown_control", { id: session.id, text });
      return;
    }
    try {
      if (parsed.type === "resize") {
        child.pty.resize(parsed.cols, parsed.rows);
      } else if (parsed.type === "sigint") {
        child.pty.kill("SIGINT");
      } else if (parsed.type === "kill") {
        child.pty.kill("SIGKILL");
        ws.close(1000, "killed");
      }
    } catch (err) {
      logger.warn("pty.control_failed", { id: session.id, err: String(err) });
    }
  });

  ws.on("close", () => {
    session.clients.delete(ws);
    logger.info("pty.client_close", { id: session.id, remaining: session.clients.size });
    if (session.clients.size === 0 && !session.exited) {
      registry.startTtl(session);
    }
  });

  ws.on("error", (err) => {
    logger.warn("pty.ws_error", { id: session.id, err: String(err) });
  });
}
