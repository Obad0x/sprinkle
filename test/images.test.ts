import { Readable } from "node:stream";
import { GetObjectCommand, NoSuchKey, S3Client } from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import sharp from "sharp";
import request from "supertest";
import { createApp } from "../src/app";

const s3 = mockClient(S3Client);
const app = createApp();

async function pngFixture(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 51, g: 102, b: 153 } },
  })
    .png()
    .toBuffer();
}

function respondWith(buffer: Buffer): void {
  s3.on(GetObjectCommand).callsFake(() => ({ Body: Readable.from([buffer]) }));
}

beforeEach(() => {
  s3.reset();
});

describe("GET /images/*key", () => {
  it("resizes an image and converts it to webp", async () => {
    respondWith(await pngFixture(1200, 800));

    const response = await request(app).get("/images/uploads/abc/photo.png?w=400&format=webp");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("image/webp");
    expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(response.headers["vary"]).toBe("Accept");
    expect(response.headers["etag"]).toMatch(/^"[0-9a-f]{32}"$/);

    const metadata = await sharp(response.body as Buffer).metadata();
    expect(metadata.format).toBe("webp");
    expect(metadata.width).toBe(400);
    expect(metadata.height).toBe(267);

    const input = s3.commandCalls(GetObjectCommand)[0].args[0].input;
    expect(input).toMatchObject({ Bucket: "test-bucket", Key: "uploads/abc/photo.png" });
  });

  it("negotiates avif, then webp, then jpeg from the Accept header", async () => {
    respondWith(await pngFixture(40, 30));

    const avif = await request(app)
      .get("/images/uploads/photo.png")
      .set("Accept", "image/avif,image/webp,*/*");
    const webp = await request(app)
      .get("/images/uploads/photo.png")
      .set("Accept", "image/webp,*/*");
    const jpeg = await request(app).get("/images/uploads/photo.png").set("Accept", "image/png");

    expect(avif.headers["content-type"]).toBe("image/avif");
    expect(webp.headers["content-type"]).toBe("image/webp");
    expect(jpeg.headers["content-type"]).toBe("image/jpeg");
  });

  it("lets an explicit format override the Accept header", async () => {
    respondWith(await pngFixture(40, 30));

    const response = await request(app)
      .get("/images/uploads/photo.png?format=png")
      .set("Accept", "image/webp");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("image/png");
  });

  it("rotates by EXIF orientation and strips metadata", async () => {
    const rotated = await sharp({
      create: { width: 4, height: 2, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    respondWith(rotated);

    const response = await request(app).get("/images/uploads/rotated.jpg?format=jpeg");

    expect(response.status).toBe(200);
    const metadata = await sharp(response.body as Buffer).metadata();
    expect(metadata.width).toBe(2);
    expect(metadata.height).toBe(4);
    expect(metadata.orientation).toBeUndefined();
    expect(metadata.exif).toBeUndefined();
  });

  it("crops to the requested width and height", async () => {
    respondWith(await pngFixture(1200, 800));

    const response = await request(app).get(
      "/images/uploads/photo.png?w=100&h=50&fit=cover&crop=attention&format=jpeg",
    );

    expect(response.status).toBe(200);
    const metadata = await sharp(response.body as Buffer).metadata();
    expect(metadata.width).toBe(100);
    expect(metadata.height).toBe(50);
  });

  it("returns 304 when If-None-Match matches the ETag", async () => {
    respondWith(await pngFixture(40, 30));

    const first = await request(app).get("/images/uploads/photo.png?w=20&format=webp");
    const second = await request(app)
      .get("/images/uploads/photo.png?w=20&format=webp")
      .set("If-None-Match", first.headers["etag"]);

    expect(second.status).toBe(304);
    expect(second.text).toBe("");
    expect(s3.commandCalls(GetObjectCommand)).toHaveLength(1);
  });

  it("returns 422 when the image is over 40 megapixels", async () => {
    const huge = await sharp({
      create: { width: 8000, height: 5001, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .jpeg({ quality: 1 })
      .toBuffer();
    respondWith(huge);

    const response = await request(app).get("/images/uploads/huge.jpg?w=100&format=webp");

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("IMAGE_TOO_LARGE");
  }, 15000);

  it("returns 404 when the key does not exist", async () => {
    s3.on(GetObjectCommand).rejects(new NoSuchKey({ message: "missing", $metadata: {} }));

    const response = await request(app).get("/images/uploads/missing.png");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("returns 404 for keys outside the uploads prefix without calling S3", async () => {
    const response = await request(app).get("/images/private/secret.png");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
    expect(s3.calls()).toHaveLength(0);
  });

  it("rejects an invalid width before calling S3", async () => {
    const response = await request(app).get("/images/uploads/photo.png?w=0");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.calls()).toHaveLength(0);
  });

  it("rejects an unsupported format before calling S3", async () => {
    const response = await request(app).get("/images/uploads/photo.png?format=bmp");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.calls()).toHaveLength(0);
  });

  it("rejects unknown query parameters before calling S3", async () => {
    const response = await request(app).get("/images/uploads/photo.png?widht=100");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.calls()).toHaveLength(0);
  });

  it("rejects traversal segments in the image key before calling S3", async () => {
    const response = await request(app).get("/images/uploads/%2e%2e/secret.png");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(s3.calls()).toHaveLength(0);
  });

  it("rejects bytes that are not a supported image even when the key looks like a jpg", async () => {
    respondWith(Buffer.from("<html>this is not an image</html>"));

    const response = await request(app).get("/images/uploads/pretend.jpg");

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("INVALID_IMAGE");
  });

  it("rejects an svg disguised as a png", async () => {
    respondWith(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>',
      ),
    );

    const response = await request(app).get("/images/uploads/pretend.png?format=png");

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("INVALID_IMAGE");
  });

  it("accepts avif bytes based on their content, not the filename", async () => {
    const avif = await sharp({
      create: { width: 20, height: 10, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .avif()
      .toBuffer();
    respondWith(avif);

    const response = await request(app).get("/images/uploads/photo.bin?format=jpeg");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("image/jpeg");
  });
});
