import { createReadStream, createWriteStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getConfig } from "../config";
import { getS3Client } from "./s3";

export async function downloadSource(
  key: string,
  destinationPath: string,
  signal: AbortSignal,
): Promise<void> {
  const { S3_BUCKET } = getConfig();
  const object = await getS3Client().send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), {
    abortSignal: signal,
  });

  if (!object.Body) {
    throw new Error("S3 returned no body for the video");
  }

  await pipeline(object.Body as Readable, createWriteStream(destinationPath), { signal });
}

function contentTypeFor(filename: string): string {
  if (filename.endsWith(".m3u8")) {
    return "application/vnd.apple.mpegurl";
  }
  if (filename.endsWith(".ts")) {
    return "video/mp2t";
  }
  return "application/octet-stream";
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath)));
    } else {
      files.push(fullPath);
    }
  }

  return files;
}

export async function uploadOutputs(
  jobId: string,
  outputDir: string,
  signal: AbortSignal,
): Promise<void> {
  const { S3_BUCKET } = getConfig();

  for (const filePath of await listFiles(outputDir)) {
    const relativePath = path.relative(outputDir, filePath).split(path.sep).join("/");
    const info = await stat(filePath);

    // Keys include the job id and fixed filenames, so retries overwrite the same objects.
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: S3_BUCKET,
        Key: `videos/${jobId}/${relativePath}`,
        Body: createReadStream(filePath),
        ContentLength: info.size,
        ContentType: contentTypeFor(filePath),
      }),
      { abortSignal: signal },
    );
  }
}
