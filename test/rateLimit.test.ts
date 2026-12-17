import express from "express";
import request from "supertest";
import { createApp } from "../src/app";
import { errorHandler } from "../src/middleware/errorHandler";
import { createRateLimiter, RATE_LIMIT_MAX_REQUESTS } from "../src/middleware/rateLimit";

function appWithLimiter(maxRequests: number): express.Express {
  const app = express();
  app.use(createRateLimiter({ windowMs: 60_000, maxRequests }));
  app.get("/ok", (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe("rate limiter", () => {
  it("allows requests up to the limit, then returns a typed 429", async () => {
    const app = appWithLimiter(2);

    const first = await request(app).get("/ok");
    const second = await request(app).get("/ok");
    const third = await request(app).get("/ok");

    expect(first.status).toBe(200);
    expect(first.headers["ratelimit-limit"]).toBe("2");
    expect(first.headers["ratelimit-remaining"]).toBe("1");
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many requests, try again later" },
    });
    expect(third.headers["retry-after"]).toBeTruthy();
  });

  it("starts a fresh window after the window expires", async () => {
    jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    const app = appWithLimiter(1);

    expect((await request(app).get("/ok")).status).toBe(200);
    expect((await request(app).get("/ok")).status).toBe(429);

    jest.spyOn(Date, "now").mockReturnValue(1_060_000);

    expect((await request(app).get("/ok")).status).toBe(200);
  });

  it("limits API routes but leaves health checks available", async () => {
    const app = createApp();

    for (let index = 0; index < RATE_LIMIT_MAX_REQUESTS; index++) {
      const response = await request(app).get("/unknown");
      expect(response.status).toBe(404);
    }

    const limited = await request(app).get("/unknown");
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");

    const health = await request(app).get("/health");
    expect(health.status).toBe(200);
  });
});
