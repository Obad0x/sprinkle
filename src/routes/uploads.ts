import { Router } from "express";
import { z } from "zod";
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
import { isUploadKey, parse } from "../validation";

const partNumberSchema = z.number().int().min(1).max(MAX_PART_NUMBER);
const partNumberParamSchema = z.coerce.number().int().min(1).max(MAX_PART_NUMBER);

const uploadIdSchema = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[A-Za-z0-9._~+/=-]+$/, "uploadId contains invalid characters");

const keySchema = z.string().refine(isUploadKey, "key must be a safe S3 key under uploads/");

const createUploadSchema = z
  .object({
    filename: z.string().min(1).max(255),
    contentType: z.enum(ALLOWED_CONTENT_TYPES),
    size: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
  })
  .strict();

const uploadParamsSchema = z.object({ uploadId: uploadIdSchema }).strict();

const partUrlParamsSchema = z
  .object({
    uploadId: uploadIdSchema,
    partNumber: partNumberParamSchema,
  })
  .strict();

const keyQuerySchema = z.object({ key: keySchema }).strict();

const completeUploadSchema = z
  .object({
    key: keySchema,
    parts: z
      .array(
        z
          .object({
            partNumber: partNumberSchema,
            etag: z
              .string()
              .min(1)
              .max(256)
              .regex(/^[\x21-\x7e]+$/, "etag contains invalid characters"),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_PART_NUMBER)
      .refine(
        (parts) => new Set(parts.map((part) => part.partNumber)).size === parts.length,
        "part numbers must be unique",
      ),
  })
  .strict();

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
