import { pipeline } from "node:stream/promises";
import { Router } from "express";
import { z } from "zod";
import {
  IMAGE_CROPS,
  IMAGE_FITS,
  IMAGE_FORMATS,
  getImage,
  negotiateImageFormat,
} from "../services/imageService";
import { isSafeObjectKey, parse } from "../validation";

const imageQuerySchema = z
  .object({
    w: z.coerce.number().int().min(1).max(4000).optional(),
    h: z.coerce.number().int().min(1).max(4000).optional(),
    fit: z.enum(IMAGE_FITS).optional(),
    format: z.enum(IMAGE_FORMATS).optional(),
    quality: z.coerce.number().int().min(1).max(100).optional(),
    crop: z.enum(IMAGE_CROPS).optional(),
  })
  .strict();

const imageParamsSchema = z
  .object({
    key: z
      .array(z.string().min(1).max(1024))
      .min(1)
      .transform((segments) => segments.join("/"))
      .refine(isSafeObjectKey, "key must be a safe S3 object key"),
  })
  .strict();

export const imagesRouter = Router();

imagesRouter.get("/images/*key", async (req, res) => {
  const { key } = parse(imageParamsSchema, req.params);
  const query = parse(imageQuerySchema, req.query);
  const format = query.format ?? negotiateImageFormat(req.get("accept"));

  const result = await getImage(key, {
    width: query.w,
    height: query.h,
    fit: query.fit,
    format,
    quality: query.quality,
    crop: query.crop,
    ifNoneMatch: req.get("if-none-match"),
  });

  res.setHeader("ETag", result.etag);
  res.setHeader("Vary", "Accept");
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");

  if (result.notModified) {
    res.status(304).end();
    return;
  }

  res.setHeader("Content-Type", result.contentType);
  await pipeline(result.stream, res);
});
