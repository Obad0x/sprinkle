import { Worker } from "bullmq";
import type { Job } from "bullmq";
import { logger } from "./logger";
import { processVideoJob } from "./services/videoProcessor";
import { VIDEO_QUEUE_NAME, createRedisConnection, type VideoJobData } from "./services/videoQueue";

export const VIDEO_JOB_TIMEOUT_MS = 15 * 60 * 1000;

async function processWithTimeout(job: Job<VideoJobData>): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort(new Error(`Video job exceeded the ${VIDEO_JOB_TIMEOUT_MS / 1000}s timeout`));
  }, VIDEO_JOB_TIMEOUT_MS);

  try {
    await processVideoJob(job, controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

const worker = new Worker<VideoJobData>(VIDEO_QUEUE_NAME, processWithTimeout, {
  connection: createRedisConnection(),
  concurrency: 1,
});

worker.on("completed", (job) => {
  logger.info({ jobId: job.id }, "video job completed");
});

worker.on("failed", (job, error) => {
  logger.error({ jobId: job?.id, attemptsMade: job?.attemptsMade, err: error }, "video job failed");
});

worker.on("error", (error) => {
  logger.error({ err: error }, "video worker error");
});
