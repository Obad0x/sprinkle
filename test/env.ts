process.env.AWS_REGION = "us-east-1";
process.env.S3_BUCKET = "test-bucket";
process.env.AWS_ACCESS_KEY_ID = "test-access-key";
process.env.AWS_SECRET_ACCESS_KEY = "test-secret-key";

delete process.env.S3_ENDPOINT;
