import { AppError } from "./appError";

export class InvalidImageError extends AppError {
  constructor() {
    super("Uploaded file is not a supported image", 422, "INVALID_IMAGE");
    this.name = "InvalidImageError";
  }
}
