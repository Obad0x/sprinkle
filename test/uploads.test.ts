import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  ListPartsCommand,
  NoSuchUpload,
  S3Client,
} from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import request from "supertest";
import { createApp } from "../src/app";

const s3 = mockClient(S3Client);
const app = createApp();

beforeEach(() => {
  s3.reset();
});

describe("POST /uploads", () => {
  it("rejects a file larger than 500 MB", async () => {
    const response = await request(app)
      .post("/uploads")
      .send({ filename: "huge.mp4", contentType: "video/mp4", size: 500 * 1024 * 1024 + 1 });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.calls()).toHaveLength(0);
  });

  it("rejects a content type that is not allowed", async () => {
    const response = await request(app)
      .post("/uploads")
      .send({ filename: "tool.exe", contentType: "application/x-msdownload", size: 1024 });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.calls()).toHaveLength(0);
  });

  it("rejects unknown body fields", async () => {
    const response = await request(app)
      .post("/uploads")
      .send({ filename: "photo.png", contentType: "image/png", size: 1024, extra: true });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.calls()).toHaveLength(0);
  });

  it("creates an upload and returns the right number of parts for a given size", async () => {
    s3.on(CreateMultipartUploadCommand).resolves({ UploadId: "upload-1" });

    const response = await request(app)
      .post("/uploads")
      .send({ filename: "My Photo (1).JPG", contentType: "image/jpeg", size: 20 * 1024 * 1024 });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      uploadId: "upload-1",
      partSize: 8 * 1024 * 1024,
      totalParts: 3,
    });
    expect(response.body.key).toMatch(/^uploads\/[0-9a-f-]{36}\/My-Photo-1\.JPG$/);

    const input = s3.commandCalls(CreateMultipartUploadCommand)[0].args[0].input;
    expect(input).toMatchObject({
      Bucket: "test-bucket",
      Key: response.body.key,
      ContentType: "image/jpeg",
    });
  });
});

describe("GET /uploads/:uploadId/parts/:partNumber/url", () => {
  it("returns a presigned URL for a part", async () => {
    const response = await request(app)
      .get("/uploads/upload-1/parts/1/url")
      .query({ key: "uploads/abc/photo.jpg" });

    expect(response.status).toBe(200);

    const url = new URL(response.body.url);
    expect(url.pathname).toBe("/uploads/abc/photo.jpg");
    expect(url.searchParams.get("partNumber")).toBe("1");
    expect(url.searchParams.get("uploadId")).toBe("upload-1");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
  });

  it("returns a 400 for a bad part number", async () => {
    const response = await request(app)
      .get("/uploads/upload-1/parts/0/url")
      .query({ key: "uploads/abc/photo.jpg" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.calls()).toHaveLength(0);
  });
});

describe("GET /uploads/:uploadId/parts", () => {
  it("lists already uploaded parts, including when S3 returns more than one page", async () => {
    s3.on(ListPartsCommand)
      .resolvesOnce({
        Parts: [{ PartNumber: 1, ETag: '"etag-1"', Size: 8 * 1024 * 1024 }],
        IsTruncated: true,
        NextPartNumberMarker: "1",
      })
      .resolvesOnce({
        Parts: [{ PartNumber: 2, ETag: '"etag-2"', Size: 1024 }],
        IsTruncated: false,
      });

    const response = await request(app)
      .get("/uploads/upload-1/parts")
      .query({ key: "uploads/abc/photo.jpg" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      parts: [
        { partNumber: 1, etag: '"etag-1"', size: 8 * 1024 * 1024 },
        { partNumber: 2, etag: '"etag-2"', size: 1024 },
      ],
    });

    const calls = s3.commandCalls(ListPartsCommand);
    expect(calls).toHaveLength(2);
    expect(calls[0].args[0].input.PartNumberMarker).toBeUndefined();
    expect(calls[1].args[0].input.PartNumberMarker).toBe("1");
  });

  it("rejects unsafe keys and upload ids before calling S3", async () => {
    const traversal = await request(app)
      .get("/uploads/upload-1/parts")
      .query({ key: "uploads/../secret" });
    const outsideUploads = await request(app)
      .get("/uploads/upload-1/parts")
      .query({ key: "videos/job-1/master.m3u8" });
    const badUploadId = await request(app)
      .get("/uploads/bad%20id/parts")
      .query({ key: "uploads/abc/photo.jpg" });

    expect(traversal.status).toBe(400);
    expect(outsideUploads.status).toBe(400);
    expect(badUploadId.status).toBe(400);
    expect(traversal.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.calls()).toHaveLength(0);
  });

  it("returns 404 when the upload does not exist", async () => {
    s3.on(ListPartsCommand).rejects(new NoSuchUpload({ message: "gone", $metadata: {} }));

    const response = await request(app)
      .get("/uploads/missing/parts")
      .query({ key: "uploads/abc/photo.jpg" });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });
});

describe("POST /uploads/:uploadId/complete", () => {
  it("completes an upload with the given parts", async () => {
    s3.on(CompleteMultipartUploadCommand).resolves({});

    const response = await request(app)
      .post("/uploads/upload-1/complete")
      .send({
        key: "uploads/abc/photo.jpg",
        parts: [
          { partNumber: 2, etag: '"etag-2"' },
          { partNumber: 1, etag: '"etag-1"' },
        ],
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ key: "uploads/abc/photo.jpg" });

    const input = s3.commandCalls(CompleteMultipartUploadCommand)[0].args[0].input;
    expect(input).toMatchObject({
      Bucket: "test-bucket",
      Key: "uploads/abc/photo.jpg",
      UploadId: "upload-1",
      MultipartUpload: {
        Parts: [
          { PartNumber: 1, ETag: '"etag-1"' },
          { PartNumber: 2, ETag: '"etag-2"' },
        ],
      },
    });
  });
});

describe("DELETE /uploads/:uploadId", () => {
  it("aborts an upload", async () => {
    s3.on(AbortMultipartUploadCommand).resolves({});

    const response = await request(app)
      .delete("/uploads/upload-1")
      .query({ key: "uploads/abc/photo.jpg" });

    expect(response.status).toBe(204);

    const input = s3.commandCalls(AbortMultipartUploadCommand)[0].args[0].input;
    expect(input).toMatchObject({
      Bucket: "test-bucket",
      Key: "uploads/abc/photo.jpg",
      UploadId: "upload-1",
    });
  });
});
