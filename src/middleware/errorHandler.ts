import type { NextFunction, Request, Response } from "express";
import { AppError } from "../errors/appError";
import { logger } from "../logger";

function bodyParserErrorType(err: unknown): string | undefined {
  if (!(err instanceof Error) || !("type" in err)) {
    return undefined;
  }

  const type = (err as Error & { type?: unknown }).type;
  return typeof type === "string" ? type : undefined;
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
    return;
  }

  const parserErrorType = bodyParserErrorType(err);

  if (parserErrorType === "entity.too.large") {
    res.status(413).json({
      error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" },
    });
    return;
  }

  if (parserErrorType === "entity.parse.failed") {
    res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid JSON body" } });
    return;
  }

  logger.error({ err, requestId: res.locals.requestId, path: req.originalUrl }, "unhandled error");
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
}
