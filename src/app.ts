import express, { type Express } from "express";
import { errorHandler } from "./middleware/errorHandler";
import { requestLogger } from "./middleware/requestLogger";
import { securityHeaders } from "./middleware/securityHeaders";
import { assetsRouter } from "./routes/assets";
import { imagesRouter } from "./routes/images";
import { uploadsRouter } from "./routes/uploads";
import { videosRouter } from "./routes/videos";

export const JSON_BODY_LIMIT = "100kb";

export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(requestLogger);
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use(uploadsRouter);
  app.use(imagesRouter);
  app.use(videosRouter);
  app.use(assetsRouter);

  app.use(errorHandler);

  return app;
}
