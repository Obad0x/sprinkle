import { AppError } from "./appError";

export class CloudFrontNotConfiguredError extends AppError {
  constructor() {
    super("CloudFront signing is not configured", 503, "CLOUDFRONT_NOT_CONFIGURED");
    this.name = "CloudFrontNotConfiguredError";
  }
}
