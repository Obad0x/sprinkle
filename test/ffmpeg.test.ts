import { buildFfmpegArgs, selectRenditions } from "../src/services/ffmpeg";

const baseInput = {
  inputPath: "/tmp/input.mp4",
  outputDir: "/tmp/output",
  sourceHeight: 1080,
  hasAudio: true,
};

describe("selectRenditions", () => {
  it("keeps only renditions at or below the source height", () => {
    expect(selectRenditions(480).map((rendition) => rendition.name)).toEqual(["360p"]);
    expect(selectRenditions(720).map((rendition) => rendition.name)).toEqual(["360p", "720p"]);
    expect(selectRenditions(1080).map((rendition) => rendition.name)).toEqual([
      "360p",
      "720p",
      "1080p",
    ]);
    expect(selectRenditions(2160).map((rendition) => rendition.name)).toEqual([
      "360p",
      "720p",
      "1080p",
    ]);
  });
});

describe("buildFfmpegArgs", () => {
  it("builds a three-rendition HLS command with audio for a 1080p source", () => {
    const args = buildFfmpegArgs(baseInput);

    expect(args).toContain("-progress");
    expect(args[args.indexOf("-progress") + 1]).toBe("pipe:1");
    expect(args[args.indexOf("-hls_time") + 1]).toBe("6");
    expect(args[args.indexOf("-hls_playlist_type") + 1]).toBe("vod");
    expect(args[args.indexOf("-master_pl_name") + 1]).toBe("master.m3u8");
    expect(args[args.indexOf("-force_key_frames") + 1]).toBe("expr:gte(t,n_forced*6)");
    expect(args[args.indexOf("-hls_segment_filename") + 1]).toBe("/tmp/output/%v/seg_%03d.ts");
    expect(args.at(-1)).toBe("/tmp/output/%v/index.m3u8");

    expect(args[args.indexOf("-var_stream_map") + 1]).toBe(
      "v:0,a:0,name:360p v:1,a:1,name:720p v:2,a:2,name:1080p",
    );

    const filter = args[args.indexOf("-filter_complex") + 1];
    expect(filter).toContain("[0:v:0]split=3[s0][s1][s2]");
    expect(filter).toContain("[s0]scale=w=-2:h=360[v0]");
    expect(filter).toContain("[s1]scale=w=-2:h=720[v1]");
    expect(filter).toContain("[s2]scale=w=-2:h=1080[v2]");

    expect(args.filter((arg) => arg === "[v0]" || arg === "[v2]")).toHaveLength(2);
    expect(args.filter((arg) => arg === "0:a:0")).toHaveLength(3);
    expect(args[args.indexOf("-b:v:2") + 1]).toBe("5000k");
    expect(args[args.indexOf("-c:a") + 1]).toBe("aac");
  });

  it("drops the 1080p rendition for a 720p source", () => {
    const args = buildFfmpegArgs({ ...baseInput, sourceHeight: 720 });

    expect(args[args.indexOf("-var_stream_map") + 1]).toBe("v:0,a:0,name:360p v:1,a:1,name:720p");
    expect(args).not.toContain("1080p");
    expect(args).not.toContain("-b:v:2");
  });

  it("omits audio mapping and encoding when the source has no audio", () => {
    const args = buildFfmpegArgs({ ...baseInput, sourceHeight: 480, hasAudio: false });

    expect(args[args.indexOf("-var_stream_map") + 1]).toBe("v:0,name:360p");
    expect(args).not.toContain("0:a:0");
    expect(args).not.toContain("-c:a");
    expect(args[args.indexOf("-filter_complex") + 1]).toContain("[0:v:0]split=1[s0]");
  });

  it("rejects a source smaller than the lowest rendition", () => {
    expect(() => buildFfmpegArgs({ ...baseInput, sourceHeight: 240 })).toThrow(/360p/);
  });
});
