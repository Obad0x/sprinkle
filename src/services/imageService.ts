import { createHash } from "node:crypto";
import type { Readable } from "node:stream";
import { GetObjectCommand, NoSuchKey } from "@aws-sdk/client-s3";
import sharp, { type Sharp } from "sharp";
import { getConfig } from "../config";
import { ImageTooLargeError } from "../errors/imageTooLargeError";
import { InvalidImageError } from "../errors/invalidImageError";
import { NotFoundError } from "../errors/notFoundError";
import { getS3Client } from "./s3";
import { UPLOAD_PREFIX } from "./uploadService";

export const IMAGE_FORMATS = ["jpeg", "webp", "avif", "png"] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

export const IMAGE_FITS = ["cover", "contain", "inside"] as const;
export type ImageFit = (typeof IMAGE_FITS)[number];

export const IMAGE_CROPS = ["centre", "attention"] as const;
export type ImageCrop = (typeof IMAGE_CROPS)[number];

export const MAX_INPUT_PIXELS = 40_000_000;

const ALLOWED_INPUT_FORMATS = ["jpeg", "png", "webp", "gif"];

export interface ImageOptions {
  width?: number;
  height?: number;
  fit?: ImageFit;
  format: ImageFormat;
  quality?: number;
  crop?: ImageCrop;
  ifNoneMatch?: string;
}

export type ImageResult =
  | { notModified: true; etag: string }
  | { notModified: false; etag: string; contentType: string; stream: Readable };

export function negotiateImageFormat(acceptHeader: string | undefined): ImageFormat {
  if (acceptsMediaType(acceptHeader, "image/avif")) {
    return "avif";
  }
  if (acceptsMediaType(acceptHeader, "image/webp")) {
    return "webp";
  }
  return "jpeg";
}

function acceptsMediaType(acceptHeader: string | undefined, mediaType: string): boolean {
  if (!acceptHeader) {
    return false;
  }

  return acceptHeader.split(",").some((entry) => {
    const [type, ...params] = entry.trim().toLowerCase().split(";");
    if (type?.trim() !== mediaType) {
      return false;
    }
    const quality = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
    return quality === undefined || Number(quality.slice(2)) > 0;
  });
}

function buildEtag(key: string, options: ImageOptions): string {
  const fingerprint = [
    "v1",
    key,
    options.width ?? "",
    options.height ?? "",
    options.fit ?? "",
    options.format,
    options.quality ?? "",
    options.crop ?? "",
  ].join("|");
  const hash = createHash("sha256").update(fingerprint).digest("hex").slice(0, 32);

  return `"${hash}"`;
}

function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) {
    return false;
  }

  return ifNoneMatch
    .split(",")
    .map((value) => value.trim())
    .some((value) => value === "*" || value === etag || value === `W/${etag}`);
}

function isPixelLimitError(error: unknown): boolean {
  return error instanceof Error && /pixel limit/i.test(error.message);
}

function isAllowedInputImage(metadata: { format?: string; compression?: string }): boolean {
  if (metadata.format === "heif") {
    return metadata.compression === "av1";
  }

  return metadata.format !== undefined && ALLOWED_INPUT_FORMATS.includes(metadata.format);
}

function waitForFirstOutput(image: Sharp): Promise<void> {
  return new Promise((resolve, reject) => {
    const onReadable = (): void => {
      image.off("error", onError);
      resolve();
    };
    const onError = (error: Error): void => {
      image.off("readable", onReadable);
      reject(error);
    };

    image.once("readable", onReadable);
    image.once("error", onError);
  });
}

export async function getImage(key: string, options: ImageOptions): Promise<ImageResult> {
  // Only keys created by the upload flow are served; never arbitrary bucket objects.
  if (!key.startsWith(UPLOAD_PREFIX)) {
    throw new NotFoundError("Image not found");
  }

  const etag = buildEtag(key, options);

  if (etagMatches(options.ifNoneMatch, etag)) {
    return { notModified: true, etag };
  }

  const { S3_BUCKET } = getConfig();

  let body: Readable;
  try {
    const object = await getS3Client().send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
    if (!object.Body) {
      throw new Error("S3 returned no body for the image");
    }
    body = object.Body as Readable;
  } catch (error) {
    if (error instanceof NoSuchKey) {
      throw new NotFoundError("Image not found");
    }
    throw error;
  }

  const image = sharp({ limitInputPixels: MAX_INPUT_PIXELS }).rotate();
  let sourceError: unknown;
  body.on("error", (error) => {
    sourceError = error;
    image.destroy(error);
  });

  if (options.width !== undefined || options.height !== undefined) {
    image.resize({
      width: options.width,
      height: options.height,
      fit: options.fit ?? "cover",
      position: options.crop === "attention" ? sharp.strategy.attention : "centre",
    });
  }

  switch (options.format) {
    case "jpeg":
      image.jpeg(options.quality !== undefined ? { quality: options.quality } : {});
      break;
    case "webp":
      image.webp(options.quality !== undefined ? { quality: options.quality } : {});
      break;
    case "avif":
      image.avif(options.quality !== undefined ? { quality: options.quality } : {});
      break;
    case "png":
      image.png();
      break;
  }

  body.pipe(image);
  const outputReady = waitForFirstOutput(image);
  outputReady.catch(() => undefined);

  try {
    // Decode the real bytes instead of trusting the filename extension or declared content type.
    const metadata = await image.metadata();
    if (!isAllowedInputImage(metadata)) {
      throw new InvalidImageError();
    }
    await outputReady;
  } catch (error) {
    body.destroy();
    image.destroy();
    if (error instanceof InvalidImageError) {
      throw error;
    }
    if (sourceError !== undefined) {
      throw sourceError;
    }
    if (isPixelLimitError(error)) {
      throw new ImageTooLargeError();
    }
    throw new InvalidImageError();
  }

  return {
    notModified: false,
    etag,
    contentType: `image/${options.format}`,
    stream: image,
  };
}
