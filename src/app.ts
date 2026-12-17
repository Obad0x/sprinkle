import express, { type Express } from "express";
import { getConfig } from "./config";
import { NotFoundError } from "./errors/notFoundError";
import { errorHandler } from "./middleware/errorHandler";
import { createRateLimiter } from "./middleware/rateLimit";
import { requestLogger } from "./middleware/requestLogger";
import { securityHeaders } from "./middleware/securityHeaders";
import { assetsRouter } from "./routes/assets";
import { imagesRouter } from "./routes/images";
import { uploadsRouter } from "./routes/uploads";
import { videosRouter } from "./routes/videos";

export const JSON_BODY_LIMIT = "100kb";

export function createApp(): Express {
  const app = express();
  const { TRUST_PROXY_HOPS } = getConfig();

  app.disable("x-powered-by");
  if (TRUST_PROXY_HOPS > 0) {
    app.set("trust proxy", TRUST_PROXY_HOPS);
  }
  app.use(securityHeaders);
  app.use(requestLogger);

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use(createRateLimiter());
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  app.use(uploadsRouter);
  app.use(imagesRouter);
  app.use(videosRouter);
  app.use(assetsRouter);

  app.use((_req, _res, next) => {
    next(new NotFoundError("Route not found"));
  });
  app.use(errorHandler);

  return app;
}
