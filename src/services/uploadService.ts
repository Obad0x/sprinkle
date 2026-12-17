import { randomUUID } from "node:crypto";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  ListPartsCommand,
  NoSuchUpload,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getConfig } from "../config";
import { NotFoundError } from "../errors/notFoundError";
import { getS3Client } from "./s3";

export const UPLOAD_PREFIX = "uploads/";
export const PART_SIZE_BYTES = 8 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
export const MAX_PART_NUMBER = 10_000;
const PART_URL_EXPIRY_SECONDS = 15 * 60;

export const ALLOWED_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
] as const;

export type CompletePart = { partNumber: number; etag: string };
export type AllowedContentType = (typeof ALLOWED_CONTENT_TYPES)[number];

export interface CreatedUpload {
  uploadId: string;
  key: string;
  partSize: number;
  totalParts: number;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

function sanitiseFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "";
  const safe = base
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/-{2,}/g, "-")
    .replace(/-+\./g, ".")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 100);

  return safe || "file";
}

function toNotFound(error: unknown): unknown {
  if (error instanceof NoSuchUpload) {
    return new NotFoundError("Upload not found");
  }
  return error;
}

export async function createUpload(input: {
  filename: string;
  contentType: AllowedContentType;
  size: number;
}): Promise<CreatedUpload> {
  const { S3_BUCKET } = getConfig();
  const key = `${UPLOAD_PREFIX}${randomUUID()}/${sanitiseFilename(input.filename)}`;

  const output = await getS3Client().send(
    new CreateMultipartUploadCommand({
      Bucket: S3_BUCKET,
      Key: key,
      ContentType: input.contentType,
    }),
  );

  if (!output.UploadId) {
    throw new Error("S3 did not return an upload id");
  }

  return {
    uploadId: output.UploadId,
    key,
    partSize: PART_SIZE_BYTES,
    totalParts: Math.max(1, Math.ceil(input.size / PART_SIZE_BYTES)),
  };
}

export async function getPartUploadUrl(
  uploadId: string,
  key: string,
  partNumber: number,
): Promise<string> {
  const { S3_BUCKET } = getConfig();
  const command = new UploadPartCommand({
    Bucket: S3_BUCKET,
    Key: key,
    UploadId: uploadId,
    PartNumber: partNumber,
  });

  return getSignedUrl(getS3Client(), command, { expiresIn: PART_URL_EXPIRY_SECONDS });
}

export async function listUploadedParts(uploadId: string, key: string): Promise<UploadedPart[]> {
  const { S3_BUCKET } = getConfig();
  const client = getS3Client();
  const parts: UploadedPart[] = [];
  let marker: string | undefined;

  try {
    do {
      const output = await client.send(
        new ListPartsCommand({
          Bucket: S3_BUCKET,
          Key: key,
          UploadId: uploadId,
          PartNumberMarker: marker,
        }),
      );

      for (const part of output.Parts ?? []) {
        if (part.PartNumber === undefined || part.ETag === undefined) {
          continue;
        }
        parts.push({ partNumber: part.PartNumber, etag: part.ETag, size: part.Size ?? 0 });
      }

      marker = output.IsTruncated ? output.NextPartNumberMarker : undefined;
    } while (marker);
  } catch (error) {
    throw toNotFound(error);
  }

  return parts;
}

export async function completeUpload(input: {
  uploadId: string;
  key: string;
  parts: CompletePart[];
}): Promise<{ key: string }> {
  const { S3_BUCKET } = getConfig();
  const sorted = [...input.parts].sort((a, b) => a.partNumber - b.partNumber);

  try {
    await getS3Client().send(
      new CompleteMultipartUploadCommand({
        Bucket: S3_BUCKET,
        Key: input.key,
        UploadId: input.uploadId,
        MultipartUpload: {
          Parts: sorted.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })),
        },
      }),
    );
  } catch (error) {
    throw toNotFound(error);
  }

  return { key: input.key };
}

export async function abortUpload(uploadId: string, key: string): Promise<void> {
  const { S3_BUCKET } = getConfig();

  try {
    await getS3Client().send(
      new AbortMultipartUploadCommand({ Bucket: S3_BUCKET, Key: key, UploadId: uploadId }),
    );
  } catch (error) {
    throw toNotFound(error);
  }
}
