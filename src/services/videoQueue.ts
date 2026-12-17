import { Queue } from "bullmq";
import IORedis from "ioredis";
import { getConfig } from "../config";

export const VIDEO_QUEUE_NAME = "video-transcode";
export const VIDEO_JOB_ATTEMPTS = 3;
export const VIDEO_JOB_BACKOFF_MS = 2000;

export interface VideoJobData {
  key: string;
}

export type VideoJobStatus = "queued" | "processing" | "done" | "failed";

export interface VideoJobState {
  status: VideoJobStatus;
  progress: number;
}

export function createRedisConnection(): IORedis {
  // BullMQ workers issue blocking commands, so ioredis must not fail them on the first retry.
  return new IORedis(getConfig().REDIS_URL, { maxRetriesPerRequest: null });
}

let queue: Queue<VideoJobData> | undefined;

function getVideoQueue(): Queue<VideoJobData> {
  if (!queue) {
    queue = new Queue<VideoJobData>(VIDEO_QUEUE_NAME, {
      connection: createRedisConnection(),
      defaultJobOptions: {
        attempts: VIDEO_JOB_ATTEMPTS,
        backoff: { type: "exponential", delay: VIDEO_JOB_BACKOFF_MS },
      },
    });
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
