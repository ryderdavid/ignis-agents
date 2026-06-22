import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../src/logger.js";
import { SessionRegistry } from "../src/sessions/registry.js";
import type { CreateSessionInput } from "../src/sessions/registry.js";
import type { Session } from "../src/sessions/types.js";
import type { Logger } from "../src/logger.js";

let logger: Logger;
let registry: SessionRegistry;
let killed: string[];

function factory(input: CreateSessionInput): Session {
  const session: Session = {
    id: "",
    transport: input.transport,
    cmd: input.cmd,
    cwd: input.cwd,
    child: { kind: "term", pty: {} as never },
    clients: new Set(),
    createdAt: Date.now(),
    exited: false,
  };
  session.child = {
    kind: "term",
    pty: {
      kill(sig: string) {
        killed.push(`${session.id}:${sig}`);
      },
      write() {},
      resize() {},
    } as never,
  };
  return session;
}

beforeEach(() => {
  logger = createLogger("error");
  killed = [];
  registry = new SessionRegistry({ ttlMs: 50, logger });
});

afterEach(() => registry.close());

describe("SessionRegistry TTL", () => {
  it("keeps a term session alive after disconnect until TTL expires, then kills", async () => {
    const session = registry.create({ transport: "term", cmd: "bash", cwd: "/tmp" }, factory);
    registry.startTtl(session);
    expect(registry.get(session.id)).toBeDefined();

    await new Promise((r) => setTimeout(r, 120));
    expect(registry.get(session.id)).toBeUndefined();
    expect(killed).toContain(`${session.id}:SIGKILL`);
  });

  it("cancels TTL on reconnect (cancelTtl) and keeps the session", async () => {
    const session = registry.create({ transport: "term", cmd: "bash", cwd: "/tmp" }, factory);
    registry.startTtl(session);
    await new Promise((r) => setTimeout(r, 20));
    registry.cancelTtl(session);
    await new Promise((r) => setTimeout(r, 80));
    expect(registry.get(session.id)).toBeDefined();
    expect(killed).toHaveLength(0);
  });

  it("does not start TTL for acp sessions", () => {
    const session = registry.create({ transport: "acp", cmd: "bash", cwd: "/tmp" }, factory);
    registry.startTtl(session);
    expect(session.ttlTimer).toBeUndefined();
  });

  it("killAndRemove deletes and SIGKILLs the child", () => {
    const session = registry.create({ transport: "term", cmd: "bash", cwd: "/tmp" }, factory);
    registry.killAndRemove(session, "test");
    expect(registry.get(session.id)).toBeUndefined();
    expect(killed).toContain(`${session.id}:SIGKILL`);
  });
});
