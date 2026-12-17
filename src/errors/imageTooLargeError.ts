import { AppError } from "./appError";

export class ImageTooLargeError extends AppError {
  constructor(message = "Image exceeds the 40 megapixel limit") {
    super(message, 422, "IMAGE_TOO_LARGE");
    this.name = "ImageTooLargeError";
  }
}
