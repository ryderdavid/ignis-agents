import type { IncomingMessage, ServerResponse } from "node:http";
import type { Config } from "../config.js";
import type { Logger } from "../logger.js";
import type { SessionRegistry } from "../sessions/registry.js";
import type { CreateSessionInput } from "../sessions/registry.js";
import type { Session } from "../sessions/types.js";
import { isCommandInstalled } from "../util/shell.js";

const VERSION = "0.1.0";

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1 << 20) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

export interface HttpDeps {
  config: Config;
  logger: Logger;
  registry: SessionRegistry;
  /** Validates a create-session request and spawns the child. */
  spawnSession: (input: CreateSessionInput) => Session;
}

export async function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HttpDeps,
): Promise<void> {
  const { config, logger, registry, spawnSession } = deps;
  const url = req.url ?? "/";

  if (req.method === "GET" && url === "/health") {
    if (!registry.isReady()) {
      send(res, 503, { status: "starting" });
      return;
    }
    send(res, 200, { status: "ok", version: VERSION, agents: config.allowedAgents });
    return;
  }

  if (req.method === "GET" && url === "/sessions") {
    send(res, 200, { sessions: registry.list() });
    return;
  }

  if (req.method === "POST" && url === "/sessions") {
    let body: unknown;
    try {
      body = await readJson(req);
    } catch {
      send(res, 400, { error: "invalid JSON body" });
      return;
    }
    const b = body as Record<string, unknown>;
    const transport = b.transport;
    const cmd = b.cmd;
    const cwd = b.cwd;
    if (transport !== "acp" && transport !== "term") {
      send(res, 400, { error: "unknown transport", transport });
      return;
    }
    if (typeof cmd !== "string" || cmd.length === 0) {
      send(res, 400, { error: "cmd must be a non-empty string" });
      return;
    }
    if (typeof cwd !== "string" || cwd.length === 0) {
      send(res, 400, { error: "cwd must be a non-empty string" });
      return;
    }
    if (!config.allowedAgents.includes(cmd)) {
      send(res, 422, { error: "command not allowed", cmd, allowed: config.allowedAgents });
      return;
    }
    const installed = await isCommandInstalled(cmd);
    if (!installed) {
      send(res, 422, { error: "command not installed", cmd });
      return;
    }
    const env = typeof b.env === "object" && b.env !== null ? (b.env as Record<string, string>) : undefined;
    const session = registry.create({ transport, cmd, cwd, env }, spawnSession);
    logger.info("http.session.created", { id: session.id, transport, cmd });
    send(res, 201, { id: session.id, wsPath: `/${transport}/${session.id}` });
    return;
  }

  send(res, 404, { error: "not found", path: url });
}
