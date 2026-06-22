import { randomUUID } from "node:crypto";
import type { Logger } from "../logger.js";
import type { Session, SessionInfo, TransportKind } from "./types.js";

export interface CreateSessionInput {
  transport: TransportKind;
  cmd: string;
  cwd: string;
  env?: Record<string, string>;
}

export type SessionFactory = (input: CreateSessionInput) => Session;

export class SessionRegistry {
  private sessions = new Map<string, Session>();
  private ready = false;
  private readonly ttlMs: number;
  private readonly logger: Logger;
  private readonly sweepInterval: NodeJS.Timeout;

  constructor(opts: { ttlMs: number; logger: Logger }) {
    this.ttlMs = opts.ttlMs;
    this.logger = opts.logger;
    this.sweepInterval = setInterval(() => this.sweep(), 10_000);
    this.sweepInterval.unref?.();
  }

  markReady(): void {
    this.ready = true;
  }

  isReady(): boolean {
    return this.ready;
  }

  create(input: CreateSessionInput, factory: SessionFactory): Session {
    const id = randomUUID();
    const session = factory({ ...input });
    session.id = id;
    this.sessions.set(id, session);
    this.logger.info("session.created", {
      id,
      transport: input.transport,
      cmd: input.cmd,
      cwd: input.cwd,
    });
    return session;
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  list(): SessionInfo[] {
    return [...this.sessions.values()].map((s) => ({
      id: s.id,
      transport: s.transport,
      cmd: s.cmd,
      startedAt: s.createdAt,
      connected: s.clients.size > 0,
    }));
  }

  /**
   * Called when a term session loses its last client. Starts the TTL timer;
   * the PTY stays alive until it fires, allowing reconnect.
   */
  startTtl(session: Session): void {
    if (session.transport !== "term") return;
    if (session.ttlTimer) return;
    session.lastDisconnectAt = Date.now();
    session.ttlTimer = setTimeout(() => {
      this.logger.info("session.ttl_expired", { id: session.id });
      this.killAndRemove(session, "ttl");
    }, this.ttlMs);
    session.ttlTimer.unref?.();
  }

  cancelTtl(session: Session): void {
    if (session.ttlTimer) {
      clearTimeout(session.ttlTimer);
      session.ttlTimer = undefined;
    }
    session.lastDisconnectAt = undefined;
  }

  killAndRemove(session: Session, reason: string): void {
    if (session.ttlTimer) {
      clearTimeout(session.ttlTimer);
      session.ttlTimer = undefined;
    }
    if (!session.exited) {
      try {
        if (session.child.kind === "acp") {
          session.child.process.kill("SIGKILL");
        } else {
          session.child.pty.kill("SIGKILL");
        }
      } catch (err) {
        this.logger.warn("session.kill_failed", { id: session.id, reason, err: String(err) });
      }
    }
    this.sessions.delete(session.id);
    this.logger.info("session.removed", { id: session.id, reason });
  }

  private sweep(): void {
    const now = Date.now();
    for (const session of this.sessions.values()) {
      if (session.clients.size > 0) continue;
      if (session.lastDisconnectAt && now - session.lastDisconnectAt >= this.ttlMs) {
        this.logger.info("session.sweep_expired", { id: session.id });
        this.killAndRemove(session, "sweep");
      }
    }
  }

  close(): void {
    clearInterval(this.sweepInterval);
    for (const session of [...this.sessions.values()]) {
      this.killAndRemove(session, "shutdown");
    }
  }
}
