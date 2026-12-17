import { Router } from "express";
import { z } from "zod";
import { NotFoundError } from "../errors/notFoundError";
import { enqueueVideoJob, getVideoJob } from "../services/videoQueue";
import { isUploadKey, parse } from "../validation";

const createVideoSchema = z
  .object({
    key: z.string().refine(isUploadKey, "key must be a safe S3 key under uploads/"),
  })
  .strict();

const jobParamsSchema = z
  .object({
    jobId: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9._-]+$/, "jobId contains invalid characters"),
  })
  .strict();

export const videosRouter = Router();

videosRouter.post("/videos", async (req, res) => {
  const { key } = parse(createVideoSchema, req.body);
  const jobId = await enqueueVideoJob(key);
  res.status(202).json({ jobId });
});

videosRouter.get("/videos/jobs/:jobId", async (req, res) => {
  const { jobId } = parse(jobParamsSchema, req.params);
  const job = await getVideoJob(jobId);

  if (!job) {
    throw new NotFoundError("Video job not found");
  }

  res.json(job);
});
