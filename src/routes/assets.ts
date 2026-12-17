import { Router, type CookieOptions } from "express";
import { z } from "zod";
import {
  ACCESS_MODES,
  DEFAULT_ACCESS_EXPIRY_SECONDS,
  MAX_ACCESS_EXPIRY_SECONDS,
  signAssetAccess,
} from "../services/cloudfrontSigner";
import { parse } from "../validation";

function isAssetKey(key: string): boolean {
  if (!key.startsWith("uploads/") && !key.startsWith("videos/")) {
    return false;
  }

  const segments = key.split("/");

  return (
    segments.length >= 3 &&
    segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..")
  );
}

const accessParamsSchema = z.object({
  id: z.string().min(1).refine(isAssetKey, "id must be an S3 key under uploads/ or videos/"),
});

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
