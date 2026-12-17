output "bucket_name" {
  description = "Private S3 bucket holding uploads and HLS output"
  value       = aws_s3_bucket.media.bucket
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution id"
  value       = aws_cloudfront_distribution.media.id
}

output "cloudfront_domain_name" {
  description = "CloudFront hostname used for signed delivery"
  value       = aws_cloudfront_distribution.media.domain_name
}

output "cloudfront_key_pair_id" {
  description = "CloudFront public key id to use as CLOUDFRONT_KEY_PAIR_ID"
  value       = aws_cloudfront_public_key.media.id
}

output "ecr_repository_url" {
  description = "ECR repository to tag and push the api and worker images to"
  value       = aws_ecr_repository.app.repository_url
}

output "alb_dns_name" {
  description = "Public DNS name of the API load balancer"
  value       = aws_lb.api.dns_name
}

output "api_url" {
  description = "Base HTTP URL for the API"
  value       = "http://${aws_lb.api.dns_name}"
}

output "ecs_cluster_name" {
  description = "ECS cluster running the API and worker services"
  value       = aws_ecs_cluster.main.name
}
