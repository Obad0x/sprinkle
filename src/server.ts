import { createApp } from "./app";
import { getConfig } from "./config";
import { logger } from "./logger";
import { closeHttpServer } from "./shutdown";
import { closeVideoQueue } from "./services/videoQueue";

const HOST = "0.0.0.0";

const config = getConfig();
const app = createApp();
const server = app.listen(config.PORT, HOST, () => {
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : config.PORT;
  logger.info({ host: HOST, port }, "server listening");
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ signal }, "server shutting down");

  try {
    await closeHttpServer(server);
    await closeVideoQueue();
    logger.info("server stopped");
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, "server shutdown failed");
    process.exit(1);
  }
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});
process.once("SIGINT", () => {
  void shutdown("SIGINT");
});
