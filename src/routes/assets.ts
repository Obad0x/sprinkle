import { Router, type CookieOptions } from "express";
import { z } from "zod";
import {
  ACCESS_MODES,
  DEFAULT_ACCESS_EXPIRY_SECONDS,
  MAX_ACCESS_EXPIRY_SECONDS,
  signAssetAccess,
} from "../services/cloudfrontSigner";
import { isSafeObjectKey, parse } from "../validation";

function isAssetKey(key: string): boolean {
  const allowedPrefix = key.startsWith("uploads/") || key.startsWith("videos/");

  return allowedPrefix && key.split("/").length >= 3 && isSafeObjectKey(key);
}

const accessParamsSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(1024)
      .refine(isAssetKey, "id must be a safe S3 key under uploads/ or videos/ with a folder"),
  })
  .strict();

const accessBodySchema = z
  .object({
    mode: z.enum(ACCESS_MODES).default("url"),
    expiresIn: z
      .number()
      .int()
      .min(1)
      .max(MAX_ACCESS_EXPIRY_SECONDS)
      .default(DEFAULT_ACCESS_EXPIRY_SECONDS),
  })
  .strict()
  .default({ mode: "url", expiresIn: DEFAULT_ACCESS_EXPIRY_SECONDS });

export const assetsRouter = Router();

assetsRouter.post("/assets/:id/access", (req, res) => {
  const { id } = parse(accessParamsSchema, req.params);
  const { mode, expiresIn } = parse(accessBodySchema, req.body);
  const access = signAssetAccess(id, { mode, expiresInSeconds: expiresIn });

  if (access.mode === "url") {
    res.json({ url: access.url, expiresAt: access.expiresAt.toISOString() });
    return;
  }

  const cookieOptions: CookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    expires: access.expiresAt,
  };

  if (access.cookieDomain) {
    cookieOptions.domain = access.cookieDomain;
  }

  for (const [name, value] of Object.entries(access.cookies)) {
    if (value !== undefined) {
      res.cookie(name, value, cookieOptions);
    }
  }

  res.json({ expiresAt: access.expiresAt.toISOString() });
});
