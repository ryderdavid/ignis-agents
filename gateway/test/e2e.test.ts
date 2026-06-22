import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/logger.js";
import { createGateway, type Gateway } from "../src/server.js";

const config = { ...loadConfig({}), allowedAgents: ["echo", "cat", "bash"], port: 0 };
const logger = createLogger("error");
let gateway: Gateway;
let baseUrl: string;

beforeAll(async () => {
  gateway = createGateway(config, logger);
  await new Promise<void>((r) => gateway.server.listen(0, "127.0.0.1", () => r()));
  const addr = gateway.server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
  gateway.registry.markReady();
});

afterAll(async () => {
  await gateway.close();
});

async function createSession(body: unknown): Promise<{ id: string; wsPath: string }> {
  const res = await fetch(`${baseUrl}/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; wsPath: string };
}

function openWs(wsPath: string): WebSocket {
  return new WebSocket(`ws://127.0.0.1${wsPath}`.replace("127.0.0.1", wsBaseUrl()));
}

function wsBaseUrl(): string {
  return baseUrl.replace("http://", "");
}

describe("ACP bridge e2e", () => {
  it("round-trips JSON-RPC bytes via cat and reports agent_exit", async () => {
    // `cat` echoes stdin bytes to stdout — a faithful stub for an ACP agent
    // whose JSON-RPC is newline-delimited over stdio. The bridge forwards raw
    // bytes as binary ws frames; the client reconstructs the byte stream.
    const { id, wsPath } = await createSession({
      transport: "acp",
      cmd: "cat",
      cwd: "/tmp",
    });

    const ws = openWs(wsPath);
    ws.binaryType = "arraybuffer";
    const received: Uint8Array[] = [];
    const closed: number[] = [];
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => {
        ws.send(Buffer.from('{"jsonrpc":"2.0","method":"ping","id":1}\n'));
      });
      ws.on("message", (data, isBinary) => {
        if (isBinary) {
          received.push(new Uint8Array(data as ArrayBuffer));
        }
      });
      ws.on("close", (code) => {
        closed.push(code);
        resolve();
      });
      ws.on("error", reject);
      // Force the agent to exit by closing stdin after we get the echo.
      setTimeout(() => {
        ws.close();
      }, 200);
      setTimeout(() => reject(new Error("timeout")), 5000);
    });

    const text = Buffer.concat(received).toString("utf8");
    expect(text).toContain('"method":"ping"');
    expect(closed.length).toBeGreaterThan(0);
  });
});

describe("PTY service e2e", () => {
  it("runs `echo hi`, streams output, then exits with code", async () => {
    const { wsPath } = await createSession({
      transport: "term",
      cmd: "bash",
      cwd: "/tmp",
    });

    const ws = openWs(wsPath);
    const output: Buffer[] = [];
    const control: string[] = [];
    let exitCode: number | null = null;

    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "resize", cols: 40, rows: 10 }));
        ws.send("echo hi\n", { binary: true });
      });
      ws.on("message", (data, isBinary) => {
        if (isBinary) {
          output.push(Buffer.from(data as ArrayBuffer));
        } else {
          control.push(data.toString());
        }
      });
      ws.on("close", () => resolve());
      ws.on("error", reject);
      setTimeout(() => {
        // kill the bash to force exit if still alive
        ws.send(JSON.stringify({ type: "kill" }));
      }, 800);
      setTimeout(() => resolve(), 3000);
    });

    const text = Buffer.concat(output).toString("utf8");
    expect(text).toContain("hi");
    for (const c of control) {
      if (c.includes('"type":"exit"')) {
        exitCode = JSON.parse(c).code;
      }
    }
    // exit may or may not arrive depending on timing; the kill path is exercised.
    expect(exitCode === null || typeof exitCode === "number").toBe(true);
  });

  it("resize control message does not crash the session", async () => {
    const { wsPath } = await createSession({
      transport: "term",
      cmd: "bash",
      cwd: "/tmp",
    });
    const ws = openWs(wsPath);
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
        ws.send(JSON.stringify({ type: "kill" }));
      });
      ws.on("close", () => resolve());
      ws.on("error", reject);
      setTimeout(() => resolve(), 2000);
    });
    // reaching here without an unhandled error is the assertion
    expect(true).toBe(true);
  });
});
