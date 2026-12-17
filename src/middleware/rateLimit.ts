import type { NextFunction, Request, Response } from "express";
import { RateLimitError } from "../errors/rateLimitError";

export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = 120;
const MAX_TRACKED_CLIENTS = 10_000;

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(
  options: RateLimitOptions = {
    windowMs: RATE_LIMIT_WINDOW_MS,
    maxRequests: RATE_LIMIT_MAX_REQUESTS,
  },
): (req: Request, res: Response, next: NextFunction) => void {
  const buckets = new Map<string, RateLimitBucket>();

  function removeExpired(now: number): void {
    for (const [client, bucket] of buckets) {
      if (bucket.resetAt <= now) {
        buckets.delete(client);
      }
    }
  }

  return (req, res, next) => {
    const client = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    let bucket = buckets.get(client);

    if (!bucket || bucket.resetAt <= now) {
      if (buckets.size >= MAX_TRACKED_CLIENTS) {
        removeExpired(now);
      }
      if (buckets.size >= MAX_TRACKED_CLIENTS) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) {
          buckets.delete(oldest);
        }
      }

      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(client, bucket);
    }

    bucket.count += 1;

    const remaining = Math.max(0, options.maxRequests - bucket.count);
    res.setHeader("RateLimit-Limit", String(options.maxRequests));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      next(new RateLimitError());
      return;
    }

    next();
  };
}
