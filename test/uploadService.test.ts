import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  ListPartsCommand,
  NoSuchUpload,
  S3Client,
} from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import { NotFoundError } from "../src/errors/notFoundError";
import {
  abortUpload,
  completeUpload,
  createUpload,
  listUploadedParts,
} from "../src/services/uploadService";

const s3 = mockClient(S3Client);

beforeEach(() => {
  s3.reset();
});

describe("uploadService", () => {
  it("creates one part for a file up to 8 MiB", async () => {
    s3.on(CreateMultipartUploadCommand).resolves({ UploadId: "upload-1" });

    const upload = await createUpload({
      filename: "small.png",
      contentType: "image/png",
      size: 8 * 1024 * 1024,
    });

    expect(upload.totalParts).toBe(1);
  });

  it("splits the maximum 500 MB file into 63 parts", async () => {
    s3.on(CreateMultipartUploadCommand).resolves({ UploadId: "upload-1" });

    const upload = await createUpload({
      filename: "big.mp4",
      contentType: "video/mp4",
      size: 500 * 1024 * 1024,
    });

    expect(upload.totalParts).toBe(63);
  });

  it("never puts the raw filename in the key", async () => {
    s3.on(CreateMultipartUploadCommand).resolves({ UploadId: "upload-1" });

    const upload = await createUpload({
      filename: "../../etc/passwd",
      contentType: "image/png",
      size: 1024,
    });

    expect(upload.key).toMatch(/^uploads\/[0-9a-f-]{36}\/passwd$/);
  });

  it("strips path separators and unsafe filename characters", async () => {
    s3.on(CreateMultipartUploadCommand).resolves({ UploadId: "upload-1" });

    const upload = await createUpload({
      filename: "..\\..\\evil script;rm -rf.png",
      contentType: "image/png",
      size: 1024,
    });

    expect(upload.key).toMatch(/^uploads\/[0-9a-f-]{36}\/evil-script-rm-rf\.png$/);
  });

  it("turns a missing upload into NotFoundError on list, complete and abort", async () => {
    s3.on(ListPartsCommand).rejects(new NoSuchUpload({ message: "gone", $metadata: {} }));
    s3.on(CompleteMultipartUploadCommand).rejects(
      new NoSuchUpload({ message: "gone", $metadata: {} }),
    );
    s3.on(AbortMultipartUploadCommand).rejects(
      new NoSuchUpload({ message: "gone", $metadata: {} }),
    );

    await expect(listUploadedParts("missing", "uploads/abc/a.jpg")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      completeUpload({
        uploadId: "missing",
        key: "uploads/abc/a.jpg",
        parts: [{ partNumber: 1, etag: "x" }],
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(abortUpload("missing", "uploads/abc/a.jpg")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("stops listing when S3 says there are no more pages", async () => {
    s3.on(ListPartsCommand).resolves({
      Parts: [{ PartNumber: 1, ETag: '"etag-1"', Size: 10 }],
      IsTruncated: false,
    });

    const parts = await listUploadedParts("upload-1", "uploads/abc/a.jpg");

    expect(parts).toEqual([{ partNumber: 1, etag: '"etag-1"', size: 10 }]);
    expect(s3.commandCalls(ListPartsCommand)).toHaveLength(1);
  });
});
