import express from "express";
import request from "supertest";
import { logger } from "../src/logger";
import { requestLogger } from "../src/middleware/requestLogger";

jest.mock("../src/logger", () => ({
  logger: { info: jest.fn(), error: jest.fn() },
}));

const infoMock = logger.info as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
});

describe("requestLogger", () => {
  it("logs the path without the query string so signed URLs do not reach logs", async () => {
    const app = express();
    app.use(requestLogger);
    app.get("/logs", (_req, res) => {
      res.json({ ok: true });
    });

    const response = await request(app).get(
      "/logs?X-Amz-Signature=topsecret&url=https%3A%2F%2Fcdn.example.com%2Fa%3FX-Amz-Signature%3Dleak",
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(response.status).toBe(200);
    expect(infoMock).toHaveBeenCalledWith(
      expect.objectContaining({ method: "GET", path: "/logs", status: 200 }),
      "request finished",
    );

    const logged = JSON.stringify(infoMock.mock.calls);
    expect(logged).not.toContain("topsecret");
    expect(logged).not.toContain("X-Amz-Signature");
    expect(logged).not.toContain("cdn.example.com");
  });
});
