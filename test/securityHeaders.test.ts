import request from "supertest";
import { createApp } from "../src/app";

describe("security headers", () => {
  it("sets helmet-style headers and hides the express signature", async () => {
    const response = await request(createApp()).get("/health");

    expect(response.headers["content-security-policy"]).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(response.headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(response.headers["cross-origin-resource-policy"]).toBe("cross-origin");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(response.headers["strict-transport-security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["x-permitted-cross-domain-policies"]).toBe("none");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });
});
