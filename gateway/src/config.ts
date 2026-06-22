import { resolve } from "node:path";

export interface Config {
  port: number;
  vaultDir: string;
  sessionTtlMs: number;
  agentShutdownGraceMs: number;
  logLevel: "debug" | "info" | "warn" | "error";
  allowedAgents: string[];
}

const DEFAULT_AGENTS = ["opencode", "claude-code", "codex", "bash", "sh"];

function parseLogLevel(v: string | undefined): Config["logLevel"] {
  const lvl = (v ?? "info").toLowerCase();
  if (lvl === "debug" || lvl === "info" || lvl === "warn" || lvl === "error") {
    return lvl;
  }
  throw new Error(`LOG_LEVEL must be debug|info|warn|error, got: ${v}`);
}

function parsePositiveInt(name: string, v: string | undefined, def: number): number {
  if (v === undefined || v === "") return def;
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer, got: ${v}`);
  }
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const vaultDir = env.VAULT_DIR ?? "/vaults/ObsidianVault";
  const port = parsePositiveInt("PORT", env.PORT, 7681);
  const sessionTtlMs = parsePositiveInt("SESSION_TTL_MS", env.SESSION_TTL_MS, 60_000);
  const agentShutdownGraceMs = parsePositiveInt(
    "AGENT_SHUTDOWN_GRACE_MS",
    env.AGENT_SHUTDOWN_GRACE_MS,
    5_000,
  );
  const logLevel = parseLogLevel(env.LOG_LEVEL);
  const allowedAgents =
    env.ALLOWED_AGENTS !== undefined && env.ALLOWED_AGENTS !== ""
      ? env.ALLOWED_AGENTS.split(",").map((s) => s.trim()).filter(Boolean)
      : DEFAULT_AGENTS;
  return {
    port,
    vaultDir: resolve(vaultDir),
    sessionTtlMs,
    agentShutdownGraceMs,
    logLevel,
    allowedAgents,
  };
}
