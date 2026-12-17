import { CreateMultipartUploadCommand, S3Client } from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import request from "supertest";
import { createApp } from "../src/app";

const s3 = mockClient(S3Client);
const app = createApp();

beforeEach(() => {
  s3.reset();
});

describe("JSON body safeguards", () => {
  it("rejects a JSON body over 100kb with a 413", async () => {
    const response = await request(app)
      .post("/uploads")
      .send({
        filename: "photo.png",
        contentType: "image/png",
        size: 1024,
        padding: "a".repeat(101 * 1024),
      });

    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large" },
    });
    expect(s3.calls()).toHaveLength(0);
  });

  it("rejects malformed JSON with a 400", async () => {
    const response = await request(app)
      .post("/uploads")
      .set("content-type", "application/json")
      .send('{"filename":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: "Invalid JSON body" },
    });
    expect(s3.calls()).toHaveLength(0);
  });

  it("leaves requests that send no body to normal route validation", async () => {
    const response = await request(app).post("/uploads").send();

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.commandCalls(CreateMultipartUploadCommand)).toHaveLength(0);
  });
});
