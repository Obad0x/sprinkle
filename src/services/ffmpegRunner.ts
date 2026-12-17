import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export interface VideoMetadata {
  height: number;
  duration: number;
  hasAudio: boolean;
}

interface FfprobeOutput {
  streams?: Array<{ codec_type?: string; height?: number }>;
  format?: { duration?: string };
}

function runCapture(command: string, args: string[], signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], signal });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once("error", reject);
    child.once("close", (code, signalName) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(new Error(`${command} failed (${signalName ?? `exit ${code}`}): ${stderr.trim()}`));
      }
    });
  });
}

export async function probeVideo(inputPath: string, signal: AbortSignal): Promise<VideoMetadata> {
  const args = [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,height:format=duration",
    "-of",
    "json",
    inputPath,
  ];
  const output = await runCapture("ffprobe", args, signal);
  const parsed = JSON.parse(output) as FfprobeOutput;
  const video = parsed.streams?.find((stream) => stream.codec_type === "video");
  const height = video?.height;
  const duration = Number(parsed.format?.duration);

  if (!height || !Number.isFinite(duration) || duration <= 0) {
    throw new Error("Could not read video metadata");
  }

  return {
    height,
    duration,
    hasAudio: parsed.streams?.some((stream) => stream.codec_type === "audio") ?? false,
  };
}

export async function runFfmpeg(
  args: string[],
  durationSeconds: number,
  onProgress: (percent: number) => Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"], signal });
  let stderr = "";

  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
  });

  const exited = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signalName) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ffmpeg failed (${signalName ?? `exit ${code}`}): ${stderr.trim()}`));
      }
    });
  });
  exited.catch(() => undefined);

  const lines = createInterface({ input: child.stdout });
  let lastPercent = -1;

  try {
    for await (const line of lines) {
      if (!line.startsWith("out_time_us=")) {
        continue;
      }

      const microseconds = Number(line.slice("out_time_us=".length));
      if (!Number.isFinite(microseconds)) {
        continue;
      }

      const percent = Math.min(
        99,
        Math.max(0, Math.floor((microseconds / 1_000_000 / durationSeconds) * 100)),
      );
      if (percent <= lastPercent) {
        continue;
      }

      lastPercent = percent;
      await onProgress(percent);
    }

    await exited;
  } catch (error) {
    lines.close();
    child.kill("SIGKILL");
    await exited.catch(() => undefined);
    signal.throwIfAborted();
    throw error;
  }
}
