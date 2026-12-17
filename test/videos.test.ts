import request from "supertest";
import { createApp } from "../src/app";
import { enqueueVideoJob, getVideoJob } from "../src/services/videoQueue";

jest.mock("../src/services/videoQueue", () => ({
  enqueueVideoJob: jest.fn(),
  getVideoJob: jest.fn(),
}));

const enqueueMock = enqueueVideoJob as jest.MockedFunction<typeof enqueueVideoJob>;
const getJobMock = getVideoJob as jest.MockedFunction<typeof getVideoJob>;
const app = createApp();

beforeEach(() => {
  jest.clearAllMocks();
});

describe("POST /videos", () => {
  it("queues a transcode job for an uploaded key", async () => {
    enqueueMock.mockResolvedValue("job-1");

    const response = await request(app).post("/videos").send({ key: "uploads/abc/clip.mp4" });

    expect(response.status).toBe(202);
    expect(response.body).toEqual({ jobId: "job-1" });
    expect(enqueueMock).toHaveBeenCalledWith("uploads/abc/clip.mp4");
  });

  it("rejects a key outside the uploads prefix", async () => {
    const response = await request(app).post("/videos").send({ key: "somewhere/else/clip.mp4" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("rejects a missing key", async () => {
    const response = await request(app).post("/videos").send({});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(enqueueMock).not.toHaveBeenCalled();
  });
});

describe("GET /videos/jobs/:jobId", () => {
  it("returns the job status and progress", async () => {
    getJobMock.mockResolvedValue({ status: "processing", progress: 42 });

    const response = await request(app).get("/videos/jobs/job-1");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "processing", progress: 42 });
    expect(getJobMock).toHaveBeenCalledWith("job-1");
  });

  it("returns 404 when the job does not exist", async () => {
    getJobMock.mockResolvedValue(undefined);

    const response = await request(app).get("/videos/jobs/missing");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });
});
