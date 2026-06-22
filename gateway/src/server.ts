import { createServer, type Server } from "node:http";
import { WebSocketServer } from "ws";
import type { Config } from "./config.js";
import type { Logger } from "./logger.js";
import { handleHttp } from "./http/router.js";
import { SessionRegistry } from "./sessions/registry.js";
import { createAcpSessionFactory, attachAcpClient, type AcBridgeDeps } from "./acp/bridge.js";
import { createPtySessionFactory, attachPtyClient, type PtyDeps } from "./term/pty.js";
import type { CreateSessionInput } from "./sessions/registry.js";

export interface Gateway {
  server: Server;
  registry: SessionRegistry;
  close(): Promise<void>;
}

export function createGateway(config: Config, logger: Logger): Gateway {
  const registry = new SessionRegistry({ ttlMs: config.sessionTtlMs, logger });

  const acpDeps: AcBridgeDeps = { config, logger, registry };
  const ptyDeps: PtyDeps = { config, logger, registry };
  const spawnAcp = createAcpSessionFactory(acpDeps);
  const spawnPty = createPtySessionFactory(ptyDeps);

  const spawnSession = (input: CreateSessionInput) =>
    input.transport === "acp" ? spawnAcp(input) : spawnPty(input);

  const server = createServer((req, res) => {
    handleHttp(req, res, { config, logger, registry, spawnSession }).catch((err) => {
      logger.error("http.unhandled", { err: String(err) });
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "internal error" }));
      }
    });
  });

  const acpWss = new WebSocketServer({ noServer: true });
  const termWss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    const url = req.url ?? "";
    const acpMatch = url.match(/^\/acp\/([0-9a-f-]{36})/i);
    const termMatch = url.match(/^\/term\/([0-9a-f-]{36})/i);

    if (acpMatch) {
      acpWss.handleUpgrade(req, socket, head, (ws) => {
        const session = registry.get(acpMatch[1] as string);
        if (!session || session.transport !== "acp") {
          ws.close(1008, "session not found");
          return;
        }
        acpWss.emit("connection", ws, req);
        attachAcpClient(ws, session, acpDeps);
      });
      return;
    }
    if (termMatch) {
      termWss.handleUpgrade(req, socket, head, (ws) => {
        const session = registry.get(termMatch[1] as string);
        if (!session || session.transport !== "term") {
          ws.close(1008, "session not found");
          return;
        }
        termWss.emit("connection", ws, req);
        attachPtyClient(ws, session, ptyDeps);
      });
      return;
    }
    socket.destroy();
  });

  return {
    server,
    registry,
    close: () =>
      new Promise((resolve) => {
        registry.close();
        server.close(() => resolve());
      }),
  };
}

export function startGateway(config: Config, logger: Logger): Gateway {
  const gateway = createGateway(config, logger);
  gateway.server.listen(config.port, () => {
    gateway.registry.markReady();
    logger.info("gateway.listening", { port: config.port });
  });
  return gateway;
}
