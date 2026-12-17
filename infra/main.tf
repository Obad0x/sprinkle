terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Create the state bucket once before running terraform init, then replace the
  # bucket name below. See infra/README.md for the full command sequence.
  #
  #   aws s3 mb s3://replace-with-globally-unique-state-bucket --region us-east-1
  #   aws s3api put-bucket-versioning \
  #     --bucket replace-with-globally-unique-state-bucket \
  #     --versioning-configuration Status=Enabled
  #
  # The state bucket is separate from the media bucket so destroying the app
  # does not remove Terraform's record of what it created.
  backend "s3" {
    bucket  = "replace-with-globally-unique-state-bucket"
    key     = "sprinkle/terraform.tfstate"
    region  = "us-east-1"
    encrypt = true
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project   = var.project_name
      ManagedBy = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}
data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name        = var.project_name
  bucket_name = var.bucket_name != "" ? var.bucket_name : "${var.project_name}-${data.aws_caller_identity.current.account_id}-${var.aws_region}"
  azs         = slice(data.aws_availability_zones.available.names, 0, 2)
}
