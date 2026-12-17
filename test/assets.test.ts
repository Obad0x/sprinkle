import request from "supertest";
import { createApp } from "../src/app";
import { CloudFrontNotConfiguredError } from "../src/errors/cloudFrontNotConfiguredError";
import {
  DEFAULT_ACCESS_EXPIRY_SECONDS,
  signAssetAccess,
  type SignedAssetAccess,
} from "../src/services/cloudfrontSigner";

jest.mock("../src/services/cloudfrontSigner", () => ({
  ...jest.requireActual("../src/services/cloudfrontSigner"),
  signAssetAccess: jest.fn(),
}));

const signMock = signAssetAccess as jest.MockedFunction<typeof signAssetAccess>;
const app = createApp();
const expiresAt = new Date("2026-06-01T12:10:00.000Z");

beforeEach(() => {
  jest.clearAllMocks();
});

describe("POST /assets/:id/access", () => {
  it("returns a signed URL by default", async () => {
    signMock.mockReturnValue({
      mode: "url",
      url: "https://cdn.example.com/uploads/id/photo.jpg?Signature=sig",
      expiresAt,
    });

    const id = encodeURIComponent("uploads/id/photo.jpg");
    const response = await request(app).post(`/assets/${id}/access`).send({});

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      url: "https://cdn.example.com/uploads/id/photo.jpg?Signature=sig",
      expiresAt: "2026-06-01T12:10:00.000Z",
    });
    expect(signMock).toHaveBeenCalledWith("uploads/id/photo.jpg", {
      mode: "url",
      expiresInSeconds: DEFAULT_ACCESS_EXPIRY_SECONDS,
    });
  });

  it("sets signed cookies for an HLS folder with the requested expiry", async () => {
    const access: SignedAssetAccess = {
      mode: "cookies",
      cookies: {
        "CloudFront-Key-Pair-Id": "KTEST123",
        "CloudFront-Signature": "sig",
        "CloudFront-Policy": "pol",
      },
      expiresAt,
      cookieDomain: ".example.com",
    };
    signMock.mockReturnValue(access);

    const id = encodeURIComponent("videos/job-1/master.m3u8");
    const response = await request(app)
      .post(`/assets/${id}/access`)
      .send({ mode: "cookies", expiresIn: 120 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ expiresAt: "2026-06-01T12:10:00.000Z" });
    expect(signMock).toHaveBeenCalledWith("videos/job-1/master.m3u8", {
      mode: "cookies",
      expiresInSeconds: 120,
    });

    const cookies = response.headers["set-cookie"] as unknown as string[];
    expect(cookies).toHaveLength(3);
    expect(cookies.join("\n")).toContain("CloudFront-Key-Pair-Id=KTEST123");
    expect(cookies.join("\n")).toContain("CloudFront-Signature=sig");
    expect(cookies.join("\n")).toContain("CloudFront-Policy=pol");
    expect(cookies.join("\n")).toContain("Domain=.example.com");
    expect(cookies.join("\n")).toContain("HttpOnly");
    expect(cookies.join("\n")).toContain("Secure");
    expect(cookies.join("\n")).toContain("SameSite=None");
  });

  it("rejects keys outside uploads and videos", async () => {
    const response = await request(app)
      .post(`/assets/${encodeURIComponent("secret/file.txt")}/access`)
      .send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(signMock).not.toHaveBeenCalled();
  });

  it("rejects traversal segments in the key", async () => {
    const response = await request(app)
      .post(`/assets/${encodeURIComponent("uploads/../secret")}/access`)
      .send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(signMock).not.toHaveBeenCalled();
  });

  it("rejects a top-level key that would broaden the cookie scope", async () => {
    const response = await request(app)
      .post(`/assets/${encodeURIComponent("videos/job-1")}/access`)
      .send({ mode: "cookies" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(signMock).not.toHaveBeenCalled();
  });

  it("rejects an invalid mode or expiry", async () => {
    const id = encodeURIComponent("uploads/id/photo.jpg");

    const badMode = await request(app).post(`/assets/${id}/access`).send({ mode: "stream" });
    expect(badMode.status).toBe(400);

    const badExpiry = await request(app).post(`/assets/${id}/access`).send({ expiresIn: 0 });
    expect(badExpiry.status).toBe(400);
    expect(signMock).not.toHaveBeenCalled();
  });

  it("returns 503 when CloudFront is not configured", async () => {
    signMock.mockImplementation(() => {
      throw new CloudFrontNotConfiguredError();
    });

    const id = encodeURIComponent("uploads/id/photo.jpg");
    const response = await request(app).post(`/assets/${id}/access`).send({});

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("CLOUDFRONT_NOT_CONFIGURED");
  });

  it("rejects unknown body fields", async () => {
    const id = encodeURIComponent("uploads/id/photo.jpg");
    const response = await request(app)
      .post(`/assets/${id}/access`)
      .send({ mode: "url", extra: true });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(signMock).not.toHaveBeenCalled();
  });
});
