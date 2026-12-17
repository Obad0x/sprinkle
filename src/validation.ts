import { z } from "zod";
import { ValidationError } from "./errors/validationError";

const MAX_KEY_LENGTH = 1024;
const KEY_PATTERN = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+$/;

export function isSafeObjectKey(key: string): boolean {
  if (key.length === 0 || key.length > MAX_KEY_LENGTH || !KEY_PATTERN.test(key)) {
    return false;
  }

  return key.split("/").every((segment) => segment !== "." && segment !== "..");
}

export function isUploadKey(key: string): boolean {
  return key.startsWith("uploads/") && isSafeObjectKey(key);
}

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);

  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new ValidationError(problems);
  }

  return result.data;
}
