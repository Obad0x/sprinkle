import {
  getSignedCookies,
  getSignedUrl,
  type CloudfrontSignedCookiesOutput,
} from "@aws-sdk/cloudfront-signer";
import { getConfig } from "../config";
import { CloudFrontNotConfiguredError } from "../errors/cloudFrontNotConfiguredError";

export const DEFAULT_ACCESS_EXPIRY_SECONDS = 10 * 60;
export const MAX_ACCESS_EXPIRY_SECONDS = 24 * 60 * 60;

export const ACCESS_MODES = ["url", "cookies"] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

export interface SignAccessInput {
  mode: AccessMode;
  expiresInSeconds?: number;
  now?: Date;
}

export type SignedAssetAccess =
  | { mode: "url"; url: string; expiresAt: Date }
  | {
      mode: "cookies";
      cookies: CloudfrontSignedCookiesOutput;
      expiresAt: Date;
      cookieDomain?: string;
    };

export function computeExpiresAt(
  now: Date,
  expiresInSeconds = DEFAULT_ACCESS_EXPIRY_SECONDS,
): Date {
  return new Date(now.getTime() + expiresInSeconds * 1000);
}

export function buildPolicy(resourceUrl: string, expiresAt: Date): string {
  return JSON.stringify({
    Statement: [
      {
        Resource: resourceUrl,
        Condition: {
          DateLessThan: {
            "AWS:EpochTime": Math.floor(expiresAt.getTime() / 1000),
          },
        },
      },
    ],
  });
}

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function encodeKeyPath(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

export function buildAssetUrl(baseUrl: string, key: string): string {
  return `${trimBaseUrl(baseUrl)}/${encodeKeyPath(key)}`;
}

export function buildCookieResource(baseUrl: string, key: string): string {
  const lastSlash = key.lastIndexOf("/");
  const prefix = key.slice(0, lastSlash + 1);

  return `${trimBaseUrl(baseUrl)}/${encodeKeyPath(prefix)}*`;
}

function normalizePrivateKey(privateKey: string): string {
  // Env files usually store a single-line PEM with literal \n escapes.
  return privateKey.replace(/\\n/g, "\n");
}

export function signAssetAccess(key: string, input: SignAccessInput): SignedAssetAccess {
  const config = getConfig();
  const baseUrl = config.CLOUDFRONT_URL;
  const keyPairId = config.CLOUDFRONT_KEY_PAIR_ID;
  const rawPrivateKey = config.CLOUDFRONT_PRIVATE_KEY;

  if (!baseUrl || !keyPairId || !rawPrivateKey) {
    throw new CloudFrontNotConfiguredError();
  }

  const expiresAt = computeExpiresAt(input.now ?? new Date(), input.expiresInSeconds);
  const privateKey = normalizePrivateKey(rawPrivateKey);

  if (input.mode === "url") {
    const url = getSignedUrl({
      url: buildAssetUrl(baseUrl, key),
      keyPairId,
      privateKey,
      dateLessThan: expiresAt,
    });

    return { mode: "url", url, expiresAt };
  }

  // A wildcard resource covers the playlist and every segment below its folder.
  const policy = buildPolicy(buildCookieResource(baseUrl, key), expiresAt);
  const cookies = getSignedCookies({ policy, keyPairId, privateKey });

  return {
    mode: "cookies",
    cookies,
    expiresAt,
    cookieDomain: config.CLOUDFRONT_COOKIE_DOMAIN,
  };
}
