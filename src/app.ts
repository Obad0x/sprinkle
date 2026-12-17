import express, { type Express } from "express";
import { errorHandler } from "./middleware/errorHandler";
import { requestLogger } from "./middleware/requestLogger";
import { assetsRouter } from "./routes/assets";
import { imagesRouter } from "./routes/images";
import { uploadsRouter } from "./routes/uploads";
import { videosRouter } from "./routes/videos";

export function createApp(): Express {
  const app = express();

  app.use(requestLogger);
  app.use(express.json());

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
