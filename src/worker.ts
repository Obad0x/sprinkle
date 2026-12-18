import { Worker } from "bullmq";
import type { Job } from "bullmq";
import { logger } from "./logger";
import { processVideoJob } from "./services/videoProcessor";
import {
  REDIS_ERROR_LOG_INTERVAL_MS,
  VIDEO_QUEUE_NAME,
  createRedisConnectionOptions,
  formatRedisTarget,
  type VideoJobData,
} from "./services/videoQueue";
import { closeWorkerGracefully } from "./shutdown";

export const VIDEO_JOB_TIMEOUT_MS = 15 * 60 * 1000;

const redisTarget = formatRedisTarget();
const shutdownController = new AbortController();

async function processWithTimeout(job: Job<VideoJobData>): Promise<void> {
  const controller = new AbortController();
  const abortOnShutdown = (): void => {
    controller.abort(shutdownController.signal.reason);
  };

  if (shutdownController.signal.aborted) {
    abortOnShutdown();
  }
  shutdownController.signal.addEventListener("abort", abortOnShutdown, { once: true });

  const timeout = setTimeout(() => {
    controller.abort(new Error(`Video job exceeded the ${VIDEO_JOB_TIMEOUT_MS / 1000}s timeout`));
  }, VIDEO_JOB_TIMEOUT_MS);

  try {
    await processVideoJob(job, controller.signal);
  } finally {
    clearTimeout(timeout);
    shutdownController.signal.removeEventListener("abort", abortOnShutdown);
  }
}

const worker = new Worker<VideoJobData>(VIDEO_QUEUE_NAME, processWithTimeout, {
  connection: createRedisConnectionOptions("worker"),
  concurrency: 1,
});

logger.info({ queue: VIDEO_QUEUE_NAME, redis: redisTarget }, "video worker starting");

worker.on("ready", () => {
  logger.info({ queue: VIDEO_QUEUE_NAME, redis: redisTarget }, "video worker ready");
});

worker.on("completed", (job) => {
  logger.info({ jobId: job.id }, "video job completed");
});

worker.on("failed", (job, error) => {
  logger.error({ jobId: job?.id, attemptsMade: job?.attemptsMade, err: error }, "video job failed");
});

let lastErrorLogAt = 0;

worker.on("error", (error) => {
  const now = Date.now();

  if (now - lastErrorLogAt >= REDIS_ERROR_LOG_INTERVAL_MS) {
    lastErrorLogAt = now;
    logger.error(
      { err: error, queue: VIDEO_QUEUE_NAME, redis: redisTarget },
      "video worker error",
    );
  }
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info({ signal }, "worker shutting down");

  try {
    await closeWorkerGracefully(worker, () => {
      shutdownController.abort(new Error("Worker is shutting down"));
    });
    logger.info("worker stopped");
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, "worker shutdown failed");
    process.exit(1);
  }
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});
process.once("SIGINT", () => {
  void shutdown("SIGINT");
});
