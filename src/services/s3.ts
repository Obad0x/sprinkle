import { S3Client } from "@aws-sdk/client-s3";
import { getConfig } from "../config";

let client: S3Client | undefined;

export function getS3Client(): S3Client {
  if (!client) {
    const config = getConfig();
    client = new S3Client({
      region: config.AWS_REGION,
      endpoint: config.S3_ENDPOINT,
      // MinIO and LocalStack address buckets by path (/bucket/key), not by subdomain.
      forcePathStyle: config.S3_ENDPOINT !== undefined,
      // A presigned part upload is PUT by the client with a body this process never sees,
      // so the SDK must not add a checksum it cannot compute.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  return client;
}
