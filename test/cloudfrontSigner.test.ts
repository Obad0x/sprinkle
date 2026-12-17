import { generateKeyPairSync } from "node:crypto";
import {
  buildAssetUrl,
  buildCookieResource,
  buildPolicy,
  computeExpiresAt,
  signAssetAccess,
} from "../src/services/cloudfrontSigner";

const now = new Date("2026-06-01T12:00:00.000Z");

beforeAll(() => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  process.env.CLOUDFRONT_URL = "https://cdn.example.com/";
  process.env.CLOUDFRONT_KEY_PAIR_ID = "KTEST123";
  process.env.CLOUDFRONT_PRIVATE_KEY = privateKey.replace(/\n/g, "\\n");
  process.env.CLOUDFRONT_COOKIE_DOMAIN = ".example.com";
});

describe("computeExpiresAt", () => {
  it("defaults to ten minutes from now", () => {
    expect(computeExpiresAt(now).toISOString()).toBe("2026-06-01T12:10:00.000Z");
  });

  it("honours a custom expiry", () => {
    expect(computeExpiresAt(now, 90).toISOString()).toBe("2026-06-01T12:01:30.000Z");
  });
});

describe("buildPolicy", () => {
  it("builds a wildcard resource policy with an epoch expiry", () => {
    const policy = JSON.parse(
      buildPolicy("https://cdn.example.com/videos/job-1/*", new Date("2026-06-01T12:10:00.999Z")),
    ) as unknown;

    expect(policy).toEqual({
      Statement: [
        {
          Resource: "https://cdn.example.com/videos/job-1/*",
          Condition: { DateLessThan: { "AWS:EpochTime": 1780315800 } },
        },
      ],
    });
  });
});

describe("resource URLs", () => {
  it("builds an encoded single-file URL", () => {
    expect(buildAssetUrl("https://cdn.example.com/", "uploads/id/my photo.jpg")).toBe(
      "https://cdn.example.com/uploads/id/my%20photo.jpg",
    );
  });

  it("scopes cookies to the folder below the given HLS playlist", () => {
    expect(buildCookieResource("https://cdn.example.com/", "videos/job-1/master.m3u8")).toBe(
      "https://cdn.example.com/videos/job-1/*",
    );
  });
});

describe("signAssetAccess", () => {
  it("signs a single-file URL with the configured key and expiry", () => {
    const access = signAssetAccess("uploads/id/photo.jpg", { mode: "url", now });

    expect(access.mode).toBe("url");
    expect(access.expiresAt.toISOString()).toBe("2026-06-01T12:10:00.000Z");

    if (access.mode !== "url") {
      throw new Error("Expected a signed URL");
    }

    const url = new URL(access.url);
    expect(url.origin + url.pathname).toBe("https://cdn.example.com/uploads/id/photo.jpg");
    expect(url.searchParams.get("Key-Pair-Id")).toBe("KTEST123");
    expect(url.searchParams.get("Expires")).toBe(String(Math.floor(now.getTime() / 1000) + 600));
    expect(url.searchParams.get("Signature")).toBeTruthy();
  });

  it("signs cookies with a wildcard policy covering the HLS folder", () => {
    const access = signAssetAccess("videos/job-1/master.m3u8", {
      mode: "cookies",
      expiresInSeconds: 120,
      now,
    });

    expect(access.mode).toBe("cookies");

    if (access.mode !== "cookies") {
      throw new Error("Expected signed cookies");
    }

    expect(access.cookieDomain).toBe(".example.com");
    expect(access.cookies["CloudFront-Key-Pair-Id"]).toBe("KTEST123");
    expect(access.cookies["CloudFront-Signature"]).toBeTruthy();

    const encodedPolicy = access.cookies["CloudFront-Policy"] ?? "";
    const decodedPolicy = Buffer.from(
      encodedPolicy.replace(/-/g, "+").replace(/_/g, "=").replace(/~/g, "/"),
      "base64",
    ).toString("utf8");

    expect(JSON.parse(decodedPolicy)).toEqual({
      Statement: [
        {
          Resource: "https://cdn.example.com/videos/job-1/*",
          Condition: {
            DateLessThan: {
              "AWS:EpochTime": Math.floor(now.getTime() / 1000) + 120,
            },
          },
        },
      ],
    });
  });
});
