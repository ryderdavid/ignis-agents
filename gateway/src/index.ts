import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.js";
import { createLogger } from "./logger.js";
import { startGateway } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  logger.info("gateway.starting", {
    port: config.port,
    vaultDir: config.vaultDir,
    sessionTtlMs: config.sessionTtlMs,
    agentShutdownGraceMs: config.agentShutdownGraceMs,
    allowedAgents: config.allowedAgents,
  });

  const gateway = startGateway(config, logger);

  const shutdown = (sig: string) => {
    logger.info("gateway.shutdown", { sig });
    gateway.close().then(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref?.();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

const entry = pathToFileURL(process.argv[1] ?? "").href;
if (import.meta.url === entry) {
  main().catch((err) => {
    console.error(JSON.stringify({ level: "error", msg: "gateway.fatal", err: String(err) }));
    process.exit(1);
  });
}
