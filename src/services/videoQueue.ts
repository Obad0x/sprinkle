import { Queue, type RedisOptions } from "bullmq";
import { getConfig } from "../config";
import { logger } from "../logger";

export const VIDEO_QUEUE_NAME = "video-transcode";
export const VIDEO_JOB_ATTEMPTS = 3;
export const VIDEO_JOB_BACKOFF_MS = 2000;
export const REDIS_RETRY_MAX_DELAY_MS = 30_000;
export const REDIS_ERROR_LOG_INTERVAL_MS = 30_000;

type RedisRole = "producer" | "worker";

interface RedisTarget {
  host: string;
  port: number;
  tls: boolean;
}

export interface VideoJobData {
  key: string;
}

export type VideoJobStatus = "queued" | "processing" | "done" | "failed";

export interface VideoJobState {
  status: VideoJobStatus;
  progress: number;
}

function decodeRedisUrlPart(value: string): string | undefined {
  if (!value) {
    return undefined;
  }

  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error("REDIS_URL contains invalid percent-encoding");
  }
}

function parseRedisTarget(redisUrl: string): RedisTarget {
  const parsed = new URL(redisUrl);

  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    throw new Error("REDIS_URL must use redis:// or rediss://");
  }

  const host =
    parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")
      ? parsed.hostname.slice(1, -1)
      : parsed.hostname;

  return {
    host,
    port: parsed.port ? Number(parsed.port) : 6379,
    tls: parsed.protocol === "rediss:",
  };
}

export function formatRedisTarget(redisUrl = getConfig().REDIS_URL): string {
  const target = parseRedisTarget(redisUrl);
  return `${target.tls ? "rediss" : "redis"}://${target.host}:${target.port}`;
}

export function createRedisConnectionOptions(role: RedisRole = "producer"): RedisOptions {
  const redisUrl = getConfig().REDIS_URL;
  const parsed = new URL(redisUrl);
  const target = parseRedisTarget(redisUrl);
  const dbPath = parsed.pathname.replace(/^\/+/, "");
  const db = dbPath ? Number(dbPath) : undefined;

  if (db !== undefined && (!Number.isInteger(db) || db < 0)) {
    throw new Error("REDIS_URL contains an invalid database number");
  }

  const options: RedisOptions = {
    host: target.host,
    port: target.port,
    username: decodeRedisUrlPart(parsed.username),
    password: decodeRedisUrlPart(parsed.password),
    db,
    // BullMQ blocking worker connections must not fail commands on the first
    // retry. Producers should fail requests instead of hanging forever.
    maxRetriesPerRequest: role === "worker" ? null : 2,
    connectTimeout: 10_000,
    retryStrategy(times) {
      return Math.min(times * 500, REDIS_RETRY_MAX_DELAY_MS);
    },
  };

  if (target.tls) {
    options.tls = {};
  }

  return options;
}

let queue: Queue<VideoJobData> | undefined;

function getVideoQueue(): Queue<VideoJobData> {
  if (!queue) {
    const created = new Queue<VideoJobData>(VIDEO_QUEUE_NAME, {
      connection: createRedisConnectionOptions("producer"),
      defaultJobOptions: {
        attempts: VIDEO_JOB_ATTEMPTS,
        backoff: { type: "exponential", delay: VIDEO_JOB_BACKOFF_MS },
      },
    });

    const redisTarget = formatRedisTarget();
    let lastErrorLogAt = 0;

    created.on("error", (error) => {
      const now = Date.now();

      if (now - lastErrorLogAt >= REDIS_ERROR_LOG_INTERVAL_MS) {
        lastErrorLogAt = now;
        logger.error(
          { err: error, redis: redisTarget, role: "producer" },
          "redis connection error",
        );
      }
    });

    queue = created;
  }

  return queue;
}

export async function enqueueVideoJob(key: string): Promise<string> {
  const job = await getVideoQueue().add("transcode", { key });

  if (!job.id) {
    throw new Error("Redis did not return a job id");
  }

  return job.id;
}

export async function getVideoJob(jobId: string): Promise<VideoJobState | undefined> {
  const job = await getVideoQueue().getJob(jobId);

  if (!job) {
    return undefined;
  }

  const state = await job.getState();

  if (state === "unknown") {
    return undefined;
  }

  const rawProgress = typeof job.progress === "number" ? job.progress : 0;
  const progress = Math.max(0, Math.min(100, Math.round(rawProgress)));

  if (state === "completed") {
    return { status: "done", progress: 100 };
  }

  if (state === "failed") {
    return { status: "failed", progress };
  }

  if (state === "active") {
    return { status: "processing", progress };
  }

  return { status: "queued", progress };
}

export async function closeVideoQueue(): Promise<void> {
  if (!queue) {
    return;
  }

  const current = queue;
  queue = undefined;
  await current.close();
}
