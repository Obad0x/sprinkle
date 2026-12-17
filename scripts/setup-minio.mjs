import { CreateBucketCommand, PutBucketCorsCommand, S3Client } from "@aws-sdk/client-s3";

const bucket = process.env.S3_BUCKET;
const endpoint = process.env.S3_ENDPOINT;

if (!bucket || !endpoint) {
  console.error("S3_BUCKET and S3_ENDPOINT are required");
  process.exit(1);
}

const client = new S3Client({
  region: process.env.AWS_REGION ?? "us-east-1",
  endpoint,
  forcePathStyle: true,
});

async function ensureBucket() {
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      await client.send(new CreateBucketCommand({ Bucket: bucket }));
      return;
    } catch (error) {
      if (
        error.name === "BucketAlreadyOwnedByYou" ||
        error.name === "BucketAlreadyExists" ||
        error.$metadata?.httpStatusCode === 409
      ) {
        return;
      }
      if (attempt === 30) {
        throw error;
      }
      console.log(`Waiting for MinIO (attempt ${attempt}): ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

async function main() {
  await ensureBucket();

  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: ["*"],
            AllowedMethods: ["GET", "PUT", "HEAD"],
            AllowedHeaders: ["*"],
            ExposeHeaders: ["ETag"],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );

  console.log(`Bucket ${bucket} is ready with CORS enabled`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    client.destroy();
  });
