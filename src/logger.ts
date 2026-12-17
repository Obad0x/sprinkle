import pino from "pino";

const isTest = process.env.NODE_ENV === "test";

// Call sites log IDs and paths only; redaction is a safety net for accidental secrets.
export const logger = pino({
  enabled: !isTest,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "headers.authorization",
      "headers.cookie",
      "password",
      "secret",
      "token",
      "privateKey",
      "url",
      "*.password",
      "*.secret",
      "*.token",
      "*.privateKey",
      "*.url",
    ],
    censor: "[redacted]",
  },
});
