import express, { type Express, type Request, type Response } from "express";
import request from "supertest";
import { NotFoundError } from "../src/errors/notFoundError";
import { ValidationError } from "../src/errors/validationError";
import { logger } from "../src/logger";
import { errorHandler } from "../src/middleware/errorHandler";

jest.mock("../src/logger", () => ({
  logger: { info: jest.fn(), error: jest.fn() },
}));

const errorMock = logger.error as jest.Mock;

function appThatThrows(error: Error): Express {
  const app = express();

  app.get("/fail", () => {
    throw error;
  });

  app.use(errorHandler);

  return app;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("errorHandler", () => {
  it("turns a ValidationError into a 400", async () => {
    const response = await request(appThatThrows(new ValidationError("size is too large"))).get(
      "/fail",
    );

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: "size is too large" },
    });
  });

  it("turns a NotFoundError into a 404", async () => {
    const response = await request(appThatThrows(new NotFoundError("no such image"))).get("/fail");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: { code: "NOT_FOUND", message: "no such image" },
    });
  });

  it("does not leak the details of an unknown error", async () => {
    const response = await request(appThatThrows(new Error("connection string is secret"))).get(
      "/fail",
    );

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong" },
    });
  });

  it("logs the request path without query parameters", async () => {
    const error = new Error("boom");
    const response = await request(appThatThrows(error)).get(
      "/fail?token=topsecret&X-Amz-Signature=leak",
    );

    expect(response.status).toBe(500);
    expect(errorMock).toHaveBeenCalledWith(
      expect.objectContaining({ err: error, path: "/fail" }),
      "unhandled error",
    );
    expect(JSON.stringify(errorMock.mock.calls[0][0].path)).not.toContain("topsecret");
  });

  it("destroys the response when headers were already sent", () => {
    const destroy = jest.fn();
    const status = jest.fn();
    const json = jest.fn();
    const req = { originalUrl: "/images/photo.png" } as Request;
    const res = { headersSent: true, destroy, status, json } as unknown as Response;

    errorHandler(new Error("stream broke"), req, res, jest.fn());

    expect(destroy).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });
});
