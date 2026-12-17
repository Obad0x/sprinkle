# Infrastructure

Terraform for a minimal AWS deployment of sprinkle: private S3 media bucket, CloudFront with
Origin Access Control, ECR, and API + worker services on ECS Fargate behind an Application Load
Balancer.

## Before you start

- Install Terraform >= 1.5, AWS CLI v2, and Docker, and configure AWS credentials.
- Create an external Redis instance (for example Upstash, ElastiCache, or a small EC2 Redis) that
  the public-subnet Fargate tasks can reach. Terraform does not provision Redis.
- Create the S3 state bucket once and enable versioning. Pick a globally unique name and replace
  the placeholder in `main.tf`:

```bash
aws s3 mb s3://replace-with-globally-unique-state-bucket --region us-east-1
aws s3api put-bucket-versioning \
  --bucket replace-with-globally-unique-state-bucket \
  --versioning-configuration Status=Enabled
```

The state bucket is separate from the media bucket so `terraform destroy` does not delete
Terraform's own state.

- Generate a CloudFront signing key pair and keep the private key out of Git:

```bash
openssl genrsa -out cloudfront-private.pem 2048
openssl rsa -pubout -in cloudfront-private.pem -out cloudfront-public.pem
```

The private key is marked sensitive in Terraform, but it is still stored in Terraform state and
passed to the API task as an environment variable for this minimal setup. Restrict access to the
state bucket; move secrets to AWS Secrets Manager/SSM for a real deployment.

## Deploy

```bash
cd infra
export TF_VAR_redis_url="redis://your-redis-host:6379"
export TF_VAR_cloudfront_public_key_pem="$(cat ../cloudfront-public.pem)"
export TF_VAR_cloudfront_private_key="$(cat ../cloudfront-private.pem)"

terraform init
terraform fmt -check
terraform validate
terraform plan
terraform apply
```

Build and push the two images to the repository Terraform created (run from the repo root):

```bash
repo=$(terraform -chdir=infra output -raw ecr_repository_url)
region="${AWS_REGION:-us-east-1}"

aws ecr get-login-password --region "$region" \
  | docker login --username AWS --password-stdin "${repo%%/*}"

docker build -t "$repo:api" .
docker push "$repo:api"

docker build --target worker -t "$repo:worker" .
docker push "$repo:worker"

cluster=$(terraform -chdir=infra output -raw ecs_cluster_name)
aws ecs update-service --cluster "$cluster" --service api --force-new-deployment
aws ecs update-service --cluster "$cluster" --service worker --force-new-deployment
```

Smoke test:

```bash
curl "$(terraform -chdir=infra output -raw api_url)/health"
```

Terraform creates the ECS services before the images exist, so they may fail a few times until the
images are pushed and the services are redeployed.

## What Terraform creates

- **VPC, two public subnets, internet gateway and route table**: networking for the ALB and
  Fargate tasks. Tasks run in public subnets with public IPs so they can pull images and reach S3
  without a NAT gateway; security groups still block inbound access to tasks.
- **Security groups**: the ALB accepts HTTP 80 from the internet, API tasks accept port 3000 only
  from the ALB, and worker tasks have no inbound rules.
- **S3 bucket and controls**: private bucket (`Block Public Access`, owner enforced, SSE-S3), CORS
  for browser uploads (`GET`/`PUT`/`HEAD`, exposing `ETag`), and a lifecycle rule that aborts
  incomplete multipart uploads after 3 days.
- **Bucket policy + Origin Access Control**: only CloudFront (`cloudfront.amazonaws.com` with the
  distribution's `AWS:SourceArn`) can read objects; OAC signs CloudFront's origin requests with
  SigV4.
- **CloudFront public key, key group and distribution**: HTTPS CDN in front of the private bucket;
  the key group lets the API's signed URLs and cookies work. It uses the default CloudFront
  certificate and the `PriceClass_100` price class.
- **ECR repository**: one repository holding the `api` and `worker` image tags.
- **CloudWatch log groups**: `/ecs/sprinkle/api` and `/ecs/sprinkle/worker` with configurable
  retention.
- **ECS cluster, Fargate task definitions and services**: the API service is registered with the
  ALB target group; the worker service runs independently and polls Redis. Both use the `X86_64`
  Linux platform and receive S3, Redis and CloudFront settings as environment variables.
- **IAM roles**: the execution role pulls images and writes logs
  (`AmazonECSTaskExecutionRolePolicy`). The API task role allows only `s3:GetObject`,
  `s3:PutObject`, `s3:AbortMultipartUpload` and `s3:ListMultipartUploadParts` on the media bucket
  objects. The worker task role allows only `s3:GetObject` and `s3:PutObject`.
- **ALB, target group and HTTP listener**: forwards port 80 to API tasks on port 3000 and checks
  `/health`.

## Cost warning

This is not free-tier friendly 24/7. The biggest costs are the Application Load Balancer (hourly
charge plus capacity units), the Fargate tasks (API 0.5 vCPU / 1 GB and worker 1 vCPU / 2 GB,
running continuously), public IPv4 addresses, ECR storage, CloudWatch logs, and S3/CloudFront
traffic. There is no NAT gateway, which avoids one large hourly charge. Check current AWS pricing
for your region and run `terraform destroy` when you are done.

Before destroying, empty the media bucket and delete pushed images if needed (`force_destroy` is
false on the bucket). `terraform destroy` leaves the state bucket in place.

## Not included in this minimal setup

- No custom domain, ACM certificate, Route 53 record or HTTPS on the ALB (CloudFront itself uses
  its default HTTPS certificate). Add an ACM cert + HTTPS listener before real traffic.
- No Redis, autoscaling, Secrets Manager integration or CloudFront cache/CORS tuning for browser
  HLS playback.
- Fargate tasks use public subnets and public IPs rather than private subnets + NAT.
- To run `terraform validate` without creating the state bucket, use
  `terraform init -backend=false && terraform validate`.
