import { createApp } from "./app";
import { getConfig } from "./config";
import { logger } from "./logger";

const config = getConfig();
const app = createApp();

app.listen(config.PORT, () => {
  logger.info({ port: config.PORT }, "server listening");
});
