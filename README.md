# sprinkle

Live deployment: https://sprinkle-yryc.onrender.com

A small media API I put together for uploading images and videos, transforming images on the
fly, and transcoding video to HLS.

It's TypeScript + Express. S3 (MinIO locally) handles storage, Redis/BullMQ runs the video jobs,
sharp does the image work, and FFmpeg handles transcoding. There's a Docker Compose setup for
local dev and some Terraform under `infra/` if you want to deploy it to AWS.

## how it works

```mermaid
flowchart LR
    client[client]
    api[express api]
    worker[video worker]
    redis[(redis)]
    s3[(s3 / minio)]
    cf[cloudfront]

    client -->|upload parts| s3
    client -->|uploads, images, videos, access| api
    api --> s3
    api --> redis
    redis --> worker
    worker -->|hls output| s3
    client --> cf
    cf --> s3
```

Uploads never pass through the API. `POST /uploads` starts an S3 multipart upload and gives the
client presigned URLs, so the browser or script PUTs each part straight to the bucket. If a part
fails the client can retry just that part.

Image requests stream the original out of S3 through sharp and send the transformed image back.
Nothing is written back to S3.

Video uploads queue a BullMQ job. A separate worker downloads the file, runs FFmpeg to make an
HLS ladder (360p/720p/1080p depending on source height), and uploads the playlists and segments
under `videos/<jobId>/`.

For private access CloudFront sits in front of the bucket using OAC, and the API signs short-lived
URLs or cookies with a CloudFront key pair.

## running locally

You'll need Docker with Compose, plus `curl`, `jq` and `base64`.

```bash
git clone https://github.com/Obad0x/sprinkle.git
cd sprinkle
docker compose up --build -d
docker compose logs app
curl http://localhost:3000/health
```

That starts:

- MinIO on 9000 (S3 API) and 9001 (web console)
- Redis on 6379
- the API on 3000
- the video worker
- a one-off init job that creates the `sprinkle` bucket and sets CORS

MinIO creds are `minioadmin` / `minioadmin`.

Without Docker, export the env vars from the table below, run `npm install`, then `npm run dev`.
The worker needs its own process (`npx tsx src/worker.ts`) and `ffmpeg`/`ffprobe` on your PATH.
Tests are `npm test`, lint is `npm run lint`, and `npm run build && npm start` runs the prod build.

### upload example

Makes a tiny 64x64 PNG, uploads it through the API to MinIO, completes the multipart upload, then
asks for a 32px WebP version.

```bash
# 64x64 png (157 bytes)
echo 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAT0lEQVRo3u3PQQkAAAgEsOtkJzvZ1gi+hcEKLNXzWgQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQELgvaSCEePGvHywAAAABJRU5ErkJggg==' | base64 -d > photo.png

created=$(curl -s -X POST http://localhost:3000/uploads \
  -H 'content-type: application/json' \
  -d '{"filename":"photo.png","contentType":"image/png","size":157}')
upload_id=$(echo "$created" | jq -r .uploadId)
key=$(echo "$created" | jq -r .key)

url=$(curl -s "http://localhost:3000/uploads/$upload_id/parts/1/url?key=$key" | jq -r .url)

etag=$(curl -s -X PUT --upload-file photo.png -D - -o /dev/null "$url" \
  | tr -d '\r' | awk -F': ' 'tolower($1)=="etag"{print $2}')

curl -s -X POST "http://localhost:3000/uploads/$upload_id/complete" \
  -H 'content-type: application/json' \
  -d "$(jq -n --arg key "$key" --arg etag "$etag" \
    '{key: $key, parts: [{partNumber: 1, etag: $etag}]}')"

curl -s "http://localhost:3000/images/$key?w=32&format=webp" -o out.webp
```

Check parts before completing:

```bash
curl -s "http://localhost:3000/uploads/$upload_id/parts?key=$key" | jq
```

Abort an upload:

```bash
curl -s -X DELETE "http://localhost:3000/uploads/$upload_id?key=$key"
```

### video example

Same upload flow as above with a video content type (e.g. `video/mp4`), then:

```bash
job_id=$(curl -s -X POST http://localhost:3000/videos \
  -H 'content-type: application/json' \
  -d "{\"key\":\"$key\"}" | jq -r .jobId)

curl -s "http://localhost:3000/videos/jobs/$job_id" | jq
```

When it finishes, the bucket has `videos/<jobId>/master.m3u8`, variant playlists like
`360p/index.m3u8`, and `.ts` segments. Renditions are capped at the source height, so anything
under 360p fails.

Stop everything with `docker compose down`, or `docker compose down -v` to wipe MinIO too.

## api

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/health` | returns `{ "status": "ok" }` |
| `POST` | `/uploads` | start upload. body: `{ filename, contentType, size }`. returns `{ uploadId, key, partSize, totalParts }` |
| `GET` | `/uploads/:uploadId/parts/:partNumber/url?key=...` | presigned URL for one part (15 min) |
| `GET` | `/uploads/:uploadId/parts?key=...` | list uploaded parts |
| `POST` | `/uploads/:uploadId/complete` | body: `{ key, parts: [{ partNumber, etag }] }` |
| `DELETE` | `/uploads/:uploadId?key=...` | abort upload |
| `GET` | `/images/*key` | transform an image under `uploads/` |
| `POST` | `/videos` | queue a transcode. body: `{ key }` (must be under `uploads/`). returns `202` with `{ jobId }` |
| `GET` | `/videos/jobs/:jobId` | `{ status, progress }` |
| `POST` | `/assets/:id/access` | sign CloudFront access for an S3 key. `:id` is the URL-encoded key. body: `{ mode?, expiresIn? }` |

Uploads are capped at 500 MB with 8 MiB parts, 15 min presigned URLs, and keys shaped like
`uploads/<uuid>/<name>`. Allowed content types are `image/jpeg`, `image/png`, `image/webp`,
`image/gif`, `image/avif`, `video/mp4`, `video/webm`, `video/quicktime`.

Images are decoded with sharp and checked against the actual bytes, so a renamed SVG or corrupt
file gets `422 INVALID_IMAGE`. Inputs over 40 megapixels return `422 IMAGE_TOO_LARGE`. Output
respects EXIF orientation, strips metadata, and sends `ETag`, `Cache-Control: public,
max-age=31536000, immutable` and `Vary: Accept`.

Image query params (all optional):

| Param | Values | Default |
| --- | --- | --- |
| `w`, `h` | 1-4000 | original size |
| `fit` | `cover`, `contain`, `inside` | `cover` |
| `format` | `jpeg`, `webp`, `avif`, `png` | from `Accept` (avif > webp > jpeg) |
| `quality` | 1-100 | sharp default |
| `crop` | `centre`, `attention` | `centre` |

Errors come back as `{ "error": { "code": "...", "message": "..." } }` from one middleware. Everything
is validated with zod, including env config.

A few other bits: pino request logging with a request id (no query strings, headers, bodies or
presigned URLs), helmet-ish security headers, 100kb JSON body limit, and an in-memory rate limit of
120 req/min per IP (`/health` is exempt). `SIGTERM`/`SIGINT` drain the API for up to 10s and the
worker waits up to 20s for the current job before killing FFmpeg.

## cloudfront access

The bucket stays private. Terraform sets up S3 Block Public Access, the bucket policy, the
CloudFront distribution, OAC and a key group. OAC signs origin requests with SigV4 so nobody can
hit the bucket directly.

You need a CloudFront public key added to a key group, plus its private key and the distribution
URL:

```bash
CLOUDFRONT_URL=https://d111111abcdef8.cloudfront.net
CLOUDFRONT_KEY_PAIR_ID=K2JCJMDEHXQW5F
CLOUDFRONT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
# optional if API and CloudFront are sibling hostnames
CLOUDFRONT_COOKIE_DOMAIN=.example.com
```

`:id` is the S3 key run through `encodeURIComponent`, e.g. `uploads%2F<uuid>%2Fphoto.jpg`.

Signed URL (default, 10 min):

```bash
id=$(jq -rn --arg k "uploads/<uuid>/photo.jpg" '$k|@uri')
curl -s -X POST "http://localhost:3000/assets/$id/access" \
  -H 'content-type: application/json' -d '{}' | jq
```

Signed cookies (for HLS):

```bash
id=$(jq -rn --arg k "videos/<jobId>/master.m3u8" '$k|@uri')
curl -i -X POST "http://localhost:3000/assets/$id/access" \
  -H 'content-type: application/json' \
  -d '{"mode":"cookies","expiresIn":600}'
```

The cookie response sets `CloudFront-Key-Pair-Id`, `CloudFront-Signature` and
`CloudFront-Policy`. The policy covers `<CLOUDFRONT_URL>/videos/<jobId>/*` so one cookie works for
the master playlist, variants and all segments. A signed URL only covers one exact path, which is
annoying for HLS players. Cookies are set `HttpOnly`, `Secure`, `SameSite=None`, `Path=/`.

If the API and CDN are on sibling hostnames set `CLOUDFRONT_COOKIE_DOMAIN` to the shared parent
domain, otherwise a host-only cookie won't be sent across.

Without the CloudFront vars configured the endpoint returns `503 CLOUDFRONT_NOT_CONFIGURED`.
MinIO can't emulate CloudFront, so local testing is just the unit tests with a generated key pair.

## terraform / aws

`infra/` has the AWS baseline: private S3 bucket with CORS and a 3-day abort-incomplete-multipart
rule, CloudFront with OAC + signing key group, ECR, ALB, ECS Fargate API and worker, IAM roles,
and CloudWatch log groups. Full instructions and the cost warning are in
[`infra/README.md`](infra/README.md). Roughly:

```bash
aws s3 mb s3://replace-with-globally-unique-state-bucket --region us-east-1
aws s3api put-bucket-versioning \
  --bucket replace-with-globally-unique-state-bucket \
  --versioning-configuration Status=Enabled

openssl genrsa -out cloudfront-private.pem 2048
openssl rsa -pubout -in cloudfront-private.pem -out cloudfront-public.pem

cd infra
export TF_VAR_redis_url="rediss://your-redis-host:6379"
export TF_VAR_cloudfront_public_key_pem="$(cat ../cloudfront-public.pem)"
export TF_VAR_cloudfront_private_key="$(cat ../cloudfront-private.pem)"
terraform init && terraform plan && terraform apply
```

Then update the backend block in `infra/main.tf` with the state bucket and push the `api` and
`worker` images to the ECR repo Terraform creates. Redis, custom domains, ACM/HTTPS on the ALB and
NAT are not included; tasks run in public subnets with public IPs. The private key and Redis URL
go in as sensitive env vars, which still means they end up in Terraform state. `terraform destroy`
when you're done, after emptying the bucket.

This hasn't been applied to a real AWS account — it's validated with `terraform validate` only.

## config

No `.env` loader; export vars in your shell, use Node's `--env-file`, or let Compose pass them.
See `.env.example`.

| Variable | Required | Default | What it's for |
| --- | --- | --- | --- |
| `AWS_REGION` | yes | - | S3 region (`us-east-1` works for MinIO) |
| `S3_BUCKET` | yes | - | bucket for uploads/images/video output |
| `AWS_ACCESS_KEY_ID` | local MinIO | - | local value is `minioadmin` |
| `AWS_SECRET_ACCESS_KEY` | local MinIO | - | local value is `minioadmin` |
| `S3_ENDPOINT` | no | unset | custom endpoint, e.g. `http://localhost:9000` (enables path style) |
| `REDIS_URL` | no | `redis://localhost:6379` | BullMQ queue |
| `CLOUDFRONT_URL` | for signing | unset | distribution base URL |
| `CLOUDFRONT_KEY_PAIR_ID` | for signing | unset | CloudFront public key id |
| `CLOUDFRONT_PRIVATE_KEY` | for signing | unset | PEM private key, literal `\n` ok |
| `CLOUDFRONT_COOKIE_DOMAIN` | no | unset | optional cookie domain, e.g. `.example.com` |
| `TRUST_PROXY_HOPS` | no | `0` | trusted proxy hops for `req.ip` (set `1` behind ALB) |
| `PORT` | no | `3000` | API port |

On AWS credentials usually come from the task role or `~/.aws/credentials` instead of the key vars.

## notes / known issues

Honestly this is missing a fair bit before it's production-ready:

- No auth or ownership checks at all. Anyone who can reach the API can upload, transform, queue
  jobs, and sign access for any valid key under `uploads/` or `videos/`.
- Rate limiting is in memory per process. Counters reset on restart and aren't shared between
  tasks. Redis (`INCR` + `EXPIRE` or a Lua script) would be the upgrade.
- No playback UI. The worker writes HLS and the API signs access; the player and its CORS/cache
  setup are up to the client.
- Trusting the caller's `size` and `contentType` at upload time. S3 metadata gets the allowlisted
  type, but the API never sees the bytes during upload. Images are verified when read; videos are
  only probed by `ffprobe` in the worker, so a bogus file burns a job attempt.
- Abandoned multipart uploads only get cleaned up by the AWS lifecycle rule (3 days). Local MinIO
  doesn't add that rule, and old HLS output is never deleted.
- Animated images only serve the first frame.
- The 40 MP limit is detected by matching sharp's `"pixel limit"` error message because there's no
  error code for it.
- Tests mock S3 (`aws-sdk-client-mock`) and the video queue where needed. No integration tests
  against real MinIO/Redis/FFmpeg/CloudFront, and CI doesn't run Compose or `terraform plan` (just
  lint, build, unit tests and Docker image builds).
- `/health` is liveness only; it doesn't check S3 or Redis. Redis/S3 failures turn into generic 500s.
- Terraform is a minimal baseline and hasn't been applied. No Redis, custom domain, ACM/HTTPS ALB,
  autoscaling, WAF or Secrets Manager. Fargate in public subnets, default CloudFront cert and
  `PriceClass_100`, bucket CORS defaults to `*`, and secrets live in Terraform state.
- Logs omit query strings, headers, bodies and URLs, and pino redacts common secret fields, but
  third-party error objects could still carry request data.
- No DB or idempotency tracking; Redis job records and old HLS output stick around forever.
- Local compose uses `minio/minio:latest` and hardcoded dev creds (local only).
