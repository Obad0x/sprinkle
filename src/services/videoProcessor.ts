import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Job } from "bullmq";
import { buildFfmpegArgs, selectRenditions } from "./ffmpeg";
import { probeVideo, runFfmpeg } from "./ffmpegRunner";
import type { VideoJobData } from "./videoQueue";
import { downloadSource, uploadOutputs } from "./videoStorage";

export async function processVideoJob(job: Job<VideoJobData>, signal: AbortSignal): Promise<void> {
  const jobId = job.id;

  if (!jobId) {
    throw new Error("Video job has no id");
  }

  const workDir = await mkdtemp(path.join(tmpdir(), "sprinkle-video-"));

  try {
    const inputPath = path.join(workDir, "source");
    const outputDir = path.join(workDir, "hls");

    await downloadSource(job.data.key, inputPath, signal);
    const metadata = await probeVideo(inputPath, signal);
    const renditions = selectRenditions(metadata.height);

    if (renditions.length === 0) {
      throw new Error(`Video height ${metadata.height}px is below the lowest rendition (360p)`);
    }

    for (const rendition of renditions) {
      await mkdir(path.join(outputDir, rendition.name), { recursive: true });
    }

    const args = buildFfmpegArgs({
      inputPath,
      outputDir,
      sourceHeight: metadata.height,
      hasAudio: metadata.hasAudio,
    });

    await runFfmpeg(
      args,
      metadata.duration,
      async (percent) => {
        await job.updateProgress(percent);
      },
      signal,
    );

    await uploadOutputs(jobId, outputDir, signal);
    await job.updateProgress(100);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
