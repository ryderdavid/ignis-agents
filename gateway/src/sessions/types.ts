import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { IPty } from "node-pty";
import type { WebSocket } from "ws";

export type TransportKind = "acp" | "term";

export interface AcpChild {
  kind: "acp";
  process: ChildProcessWithoutNullStreams;
}

export interface TermChild {
  kind: "term";
  pty: IPty;
}

export type SessionChild = AcpChild | TermChild;

export interface Session {
  id: string;
  transport: TransportKind;
  cmd: string;
  cwd: string;
  child: SessionChild;
  clients: Set<WebSocket>;
  createdAt: number;
  lastDisconnectAt?: number;
  /** TTL timer handle (term sessions only); cleared on reconnect. */
  ttlTimer?: NodeJS.Timeout;
  /** True once the child has exited; used to suppress kill errors. */
  exited: boolean;
}

export interface SessionInfo {
  id: string;
  transport: TransportKind;
  cmd: string;
  startedAt: number;
  connected: boolean;
}
