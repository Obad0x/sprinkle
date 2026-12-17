import { Router } from "express";
import { z } from "zod";
import { ValidationError } from "../errors/validationError";
import {
  ALLOWED_CONTENT_TYPES,
  MAX_PART_NUMBER,
  MAX_UPLOAD_BYTES,
  abortUpload,
  completeUpload,
  createUpload,
  getPartUploadUrl,
  listUploadedParts,
} from "../services/uploadService";

const partNumberSchema = z.number().int().min(1).max(MAX_PART_NUMBER);

const createUploadSchema = z.object({
  filename: z.string().min(1).max(255),
  contentType: z.enum(ALLOWED_CONTENT_TYPES),
  size: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
});

const uploadParamsSchema = z.object({
  uploadId: z.string().min(1),
});

const partUrlParamsSchema = uploadParamsSchema.extend({
  partNumber: z.coerce.number().int().min(1).max(MAX_PART_NUMBER),
});

const keyQuerySchema = z.object({
  key: z.string().min(1),
});

const completeUploadSchema = z.object({
  key: z.string().min(1),
  parts: z
    .array(
      z.object({
        partNumber: partNumberSchema,
        etag: z.string().min(1),
      }),
    )
    .min(1),
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);

  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new ValidationError(problems);
  }

  return result.data;
}

export const uploadsRouter = Router();

uploadsRouter.post("/uploads", async (req, res) => {
  const input = parse(createUploadSchema, req.body);
  const upload = await createUpload(input);
  res.status(201).json(upload);
});

uploadsRouter.get("/uploads/:uploadId/parts/:partNumber/url", async (req, res) => {
  const { uploadId, partNumber } = parse(partUrlParamsSchema, req.params);
  const { key } = parse(keyQuerySchema, req.query);
  const url = await getPartUploadUrl(uploadId, key, partNumber);
  res.json({ url });
});

uploadsRouter.get("/uploads/:uploadId/parts", async (req, res) => {
  const { uploadId } = parse(uploadParamsSchema, req.params);
  const { key } = parse(keyQuerySchema, req.query);
  const parts = await listUploadedParts(uploadId, key);
  res.json({ parts });
});

uploadsRouter.post("/uploads/:uploadId/complete", async (req, res) => {
  const { uploadId } = parse(uploadParamsSchema, req.params);
  const { key, parts } = parse(completeUploadSchema, req.body);
  const result = await completeUpload({ uploadId, key, parts });
  res.json(result);
});

uploadsRouter.delete("/uploads/:uploadId", async (req, res) => {
  const { uploadId } = parse(uploadParamsSchema, req.params);
  const { key } = parse(keyQuerySchema, req.query);
  await abortUpload(uploadId, key);
  res.status(204).send();
});
