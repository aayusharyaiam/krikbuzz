import { buildApp } from "./app.js";
import { config } from "./config.js";

const { app, ctx } = await buildApp({ logger: false });

try {
  await app.listen({ port: config.port, host: config.host });
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : config.port;
  console.log(`Krikbuzz API listening on http://localhost:${port}`);
  console.log(`  simulator: ${ctx.simulator.isRunning ? `on (one ball every ${config.ballIntervalMs}ms)` : "off"}`);
  console.log(`  realtime bus: ${ctx.hub.mode}`);
  console.log(`  LLM: ${ctx.llm.enabled ? `${ctx.llm.provider} / ${ctx.llm.model}` : "template engine (no API key configured)"}`);
  console.log(`  admin: ${config.admin.email}`);
} catch (error) {
  console.error("Failed to start Krikbuzz API", error);
  process.exit(1);
}

let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received, shutting down…`);
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    console.error("Shutdown failed", error);
    process.exit(1);
  }
};

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
