import path from "node:path";

export interface Rendition {
  name: string;
  height: number;
  videoBitrate: string;
  maxrate: string;
  bufsize: string;
}

export const RENDITIONS: Rendition[] = [
  { name: "360p", height: 360, videoBitrate: "800k", maxrate: "856k", bufsize: "1200k" },
  { name: "720p", height: 720, videoBitrate: "2800k", maxrate: "2996k", bufsize: "4200k" },
  { name: "1080p", height: 1080, videoBitrate: "5000k", maxrate: "5350k", bufsize: "7500k" },
];

export interface FfmpegArgsInput {
  inputPath: string;
  outputDir: string;
  sourceHeight: number;
  hasAudio: boolean;
}

export function selectRenditions(sourceHeight: number): Rendition[] {
  return RENDITIONS.filter((rendition) => rendition.height <= sourceHeight);
}

export function buildFfmpegArgs(input: FfmpegArgsInput): string[] {
  const renditions = selectRenditions(input.sourceHeight);

  if (renditions.length === 0) {
    throw new Error(`Video height ${input.sourceHeight}px is below the lowest rendition (360p)`);
  }

  const splitOutputs = renditions.map((_, index) => `[s${index}]`).join("");
  const filter = [
    `[0:v:0]split=${renditions.length}${splitOutputs}`,
    ...renditions.map(
      (rendition, index) => `[s${index}]scale=w=-2:h=${rendition.height}[v${index}]`,
    ),
  ].join(";");

  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    input.inputPath,
    // Machine-readable progress on stdout; -nostats keeps stderr for errors only.
    "-progress",
    "pipe:1",
    "-nostats",
    // Split one decoded video per rendition; -2 keeps aspect ratio with an even width for H.264.
    "-filter_complex",
    filter,
  ];

  for (let index = 0; index < renditions.length; index++) {
    args.push("-map", `[v${index}]`);
    if (input.hasAudio) {
      args.push("-map", "0:a:0");
    }
  }

  args.push(
    // veryfast and yuv420p trade a little size for speed and broad player compatibility.
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    // Forced keyframes every 6s line up across all renditions; scene cuts would break the cadence.
    "-sc_threshold",
    "0",
    "-force_key_frames",
    "expr:gte(t,n_forced*6)",
  );

  renditions.forEach((rendition, index) => {
    // Target, peak and buffer bitrates for each rung of the adaptive ladder.
    args.push(
      `-b:v:${index}`,
      rendition.videoBitrate,
      `-maxrate:v:${index}`,
      rendition.maxrate,
      `-bufsize:v:${index}`,
      rendition.bufsize,
    );
  });

  if (input.hasAudio) {
    // AAC stereo is the baseline every HLS browser player supports.
    args.push("-c:a", "aac", "-b:a", "128k", "-ac", "2");
  }

  const streamMap = renditions
    .map((rendition, index) =>
      input.hasAudio
        ? `v:${index},a:${index},name:${rendition.name}`
        : `v:${index},name:${rendition.name}`,
    )
    .join(" ");

  args.push(
    "-f",
    "hls",
    // Segment target matches the 6s keyframe interval.
    "-hls_time",
    "6",
    // VOD adds EXT-X-ENDLIST so players know the stream is complete.
    "-hls_playlist_type",
    "vod",
    // Every segment starts with a keyframe and can be decoded without the previous one.
    "-hls_flags",
    "independent_segments",
    "-hls_segment_filename",
    path.join(input.outputDir, "%v", "seg_%03d.ts"),
    // FFmpeg generates the master playlist with bandwidth, resolution and codec entries.
    "-master_pl_name",
    "master.m3u8",
    // Pair each video with its audio and name its output folder (360p, 720p, 1080p).
    "-var_stream_map",
    streamMap,
    path.join(input.outputDir, "%v", "index.m3u8"),
  );

  return args;
}
