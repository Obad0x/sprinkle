import {
  createRedisConnectionOptions,
  formatRedisTarget,
  REDIS_RETRY_MAX_DELAY_MS,
} from "../src/services/videoQueue";

const originalRedisUrl = process.env.REDIS_URL;

describe("Redis connection configuration", () => {
  beforeAll(() => {
    process.env.REDIS_URL = "rediss://default:p%40ss@red-abc.example.com:6380/2";
  });

  afterAll(() => {
    if (originalRedisUrl === undefined) {
      delete process.env.REDIS_URL;
    } else {
      process.env.REDIS_URL = originalRedisUrl;
    }
  });

  it("parses credentials, database, port and TLS from a rediss URL", () => {
    expect(formatRedisTarget()).toBe("rediss://red-abc.example.com:6380");

    const options = createRedisConnectionOptions("worker");

    expect(options).toMatchObject({
      host: "red-abc.example.com",
      port: 6380,
      username: "default",
      password: "p@ss",
      db: 2,
      maxRetriesPerRequest: null,
      tls: {},
    });
    expect(options.retryStrategy?.(1)).toBe(500);
    expect(options.retryStrategy?.(1000)).toBe(REDIS_RETRY_MAX_DELAY_MS);
  });

  it("uses bounded retries for producer connections", () => {
    const options = createRedisConnectionOptions("producer");

    expect(options.maxRetriesPerRequest).toBe(2);
    expect(options.tls).toEqual({});
  });

  it("keeps credentials out of the formatted target", () => {
    expect(formatRedisTarget("redis://default:secret@red-local:6379")).toBe(
      "redis://red-local:6379",
    );
  });
});
