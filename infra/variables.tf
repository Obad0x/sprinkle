variable "aws_region" {
  description = "AWS region for all regional resources"
  type        = string
  default     = "us-east-1"
}

variable "project_name" {
  description = "Prefix for resource names"
  type        = string
  default     = "sprinkle"
}

variable "bucket_name" {
  description = "Globally unique media bucket name; defaults to <project>-<account-id>-<region>"
  type        = string
  default     = ""
}

variable "allowed_origins" {
  description = "Origins allowed by the media bucket CORS rules"
  type        = list(string)
  default     = ["*"]
}

variable "vpc_cidr" {
  description = "CIDR block for the VPC"
  type        = string
  default     = "10.0.0.0/16"
}

variable "redis_url" {
  description = "Redis URL reachable from the Fargate tasks, for example redis://host:6379"
  type        = string
  sensitive   = true
}

variable "cloudfront_public_key_pem" {
  description = "PEM public key uploaded to CloudFront for signed URLs and cookies"
  type        = string
}

variable "cloudfront_private_key" {
  description = "Matching PEM private key passed to the API for signing; literal \\n escapes are fine"
  type        = string
  sensitive   = true
}

variable "api_image_tag" {
  description = "Tag pushed to ECR for the API image"
  type        = string
  default     = "api"
}

variable "worker_image_tag" {
  description = "Tag pushed to ECR for the worker image"
  type        = string
  default     = "worker"
}

variable "api_desired_count" {
  description = "Number of API tasks"
  type        = number
  default     = 1
}

variable "worker_desired_count" {
  description = "Number of worker tasks"
  type        = number
  default     = 1
}

variable "api_cpu" {
  description = "Fargate CPU units for each API task"
  type        = number
  default     = 512
}

variable "api_memory" {
  description = "Fargate memory (MiB) for each API task"
  type        = number
  default     = 1024
}

variable "worker_cpu" {
  description = "Fargate CPU units for each worker task"
  type        = number
  default     = 1024
}

variable "worker_memory" {
  description = "Fargate memory (MiB) for each worker task"
  type        = number
  default     = 2048
}

variable "log_retention_days" {
  description = "CloudWatch log retention for API and worker logs"
  type        = number
  default     = 14
}
