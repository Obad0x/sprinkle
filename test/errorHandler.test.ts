import express, { type Express } from "express";
import request from "supertest";
import { NotFoundError } from "../src/errors/notFoundError";
import { ValidationError } from "../src/errors/validationError";
import { errorHandler } from "../src/middleware/errorHandler";

function appThatThrows(error: Error): Express {
  const app = express();

  app.get("/fail", () => {
    throw error;
  });

  app.use(errorHandler);

  return app;
}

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
});
