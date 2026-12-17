import { AppError } from "./appError";

export class RateLimitError extends AppError {
  constructor() {
    super("Too many requests, try again later", 429, "RATE_LIMITED");
    this.name = "RateLimitError";
  }
}
