import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/logger.js";
import { handleHttp } from "../src/http/router.js";
import { SessionRegistry } from "../src/sessions/registry.js";
import { createServer } from "node:http";
import type { CreateSessionInput } from "../src/sessions/registry.js";
import type { Session } from "../src/sessions/types.js";
import type { Config } from "../src/config.js";
import type { Logger } from "../src/logger.js";
import type { Server } from "node:http";

function makeConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({}), allowedAgents: ["echo", "cat", "bash"], ...overrides };
}

/** A no-op spawn factory that returns a stub session without a real child. */
function stubFactory(input: CreateSessionInput): Session {
  return {
    id: "",
    transport: input.transport,
    cmd: input.cmd,
    cwd: input.cwd,
    child:
      input.transport === "acp"
        ? { kind: "acp", process: { stdin: { write() {}, destroyed: true } } as never }
        : { kind: "term", pty: { write() {}, resize() {}, kill() {} } as never },
    clients: new Set(),
    createdAt: Date.now(),
    exited: false,
  };
}

async function startServer(
  config: Config,
  registry: SessionRegistry,
  logger: Logger,
): Promise<{ server: Server; baseUrl: string }> {
  const spawnSession = stubFactory;
  const server = createServer((req, res) =>
    handleHttp(req, res, { config, logger, registry, spawnSession }).catch((err) => {
      logger.error("test.http.error", { err: String(err) });
      if (!res.headersSent) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: "internal" }));
      }
    }),
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

async function stop(server: Server): Promise<void> {
  await new Promise<void>((r) => server.close(() => r()));
}

describe("HTTP /health", () => {
  let config: Config;
  let logger: Logger;
  let registry: SessionRegistry;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    config = makeConfig();
    logger = createLogger("error");
    registry = new SessionRegistry({ ttlMs: 1000, logger });
    ({ server, baseUrl } = await startServer(config, registry, logger));
  });
  afterEach(async () => {
    registry.close();
    await stop(server);
  });

  it("returns 503 starting when registry not ready", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "starting" });
  });

  it("returns 200 ok with version and agents when ready", async () => {
    registry.markReady();
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: "ok", agents: config.allowedAgents });
    expect(typeof body.version).toBe("string");
  });
});

describe("HTTP POST /sessions", () => {
  let config: Config;
  let logger: Logger;
  let registry: SessionRegistry;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    config = makeConfig();
    logger = createLogger("error");
    registry = new SessionRegistry({ ttlMs: 1000, logger });
    registry.markReady();
    ({ server, baseUrl } = await startServer(config, registry, logger));
  });
  afterEach(async () => {
    registry.close();
    await stop(server);
  });

  it("creates a session and returns wsPath", async () => {
    const res = await fetch(`${baseUrl}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transport: "term", cmd: "bash", cwd: "/tmp" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.wsPath).toMatch(/^\/term\//);
    expect(typeof body.id).toBe("string");
  });

  it("rejects unknown transport", async () => {
    const res = await fetch(`${baseUrl}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transport: "nope", cmd: "bash", cwd: "/tmp" }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "unknown transport" });
  });

  it("rejects cmd not in allowlist", async () => {
    const res = await fetch(`${baseUrl}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ transport: "term", cmd: "rm", cwd: "/tmp" }),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: "command not allowed" });
  });
});

describe("HTTP GET /sessions", () => {
  it("lists created sessions", async () => {
    const config = makeConfig();
    const logger = createLogger("error");
    const registry = new SessionRegistry({ ttlMs: 1000, logger });
    registry.markReady();
    const { server, baseUrl } = await startServer(config, registry, logger);
    try {
      await fetch(`${baseUrl}/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transport: "term", cmd: "bash", cwd: "/tmp" }),
      });
      const res = await fetch(`${baseUrl}/sessions`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.sessions).toHaveLength(1);
    } finally {
      registry.close();
      await stop(server);
    }
  });
});
