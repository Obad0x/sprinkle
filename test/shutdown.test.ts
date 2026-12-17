import http, { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { closeHttpServer, closeWorkerGracefully } from "../src/shutdown";

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve((server.address() as AddressInfo).port);
    });
  });
}

describe("closeHttpServer", () => {
  it("finishes an in-flight request before resolving", async () => {
    let markRequestStarted: () => void = () => undefined;
    const requestStarted = new Promise<void>((resolve) => {
      markRequestStarted = resolve;
    });

    const server = createServer((_req, res) => {
      markRequestStarted();
      setTimeout(() => {
        res.end("done");
      }, 30);
    });
    const port = await listen(server);

    const responseBody = new Promise<string>((resolve, reject) => {
      const req = http.get(
        { host: "127.0.0.1", port, path: "/slow", headers: { connection: "close" } },
        (res) => {
          let body = "";
          res.on("data", (chunk: Buffer) => {
            body += chunk.toString();
          });
          res.on("end", () => resolve(body));
        },
      );
      req.on("error", reject);
    });

    await requestStarted;
    await closeHttpServer(server);

    expect(await responseBody).toBe("done");
  });

  it("force-closes a connection that does not finish before the timeout", async () => {
    let markRequestStarted: () => void = () => undefined;
    const requestStarted = new Promise<void>((resolve) => {
      markRequestStarted = resolve;
    });

    const server = createServer(() => {
      markRequestStarted();
    });
    const port = await listen(server);

    const req = http.get(
      { host: "127.0.0.1", port, path: "/hang", headers: { connection: "close" } },
      () => undefined,
    );
    req.on("error", () => undefined);

    await requestStarted;
    const closing = closeHttpServer(server, 30);
    await closing;

    expect(server.listening).toBe(false);
  });
});

describe("closeWorkerGracefully", () => {
  it("closes the worker without aborting when work finishes in time", async () => {
    let finishClose: () => void = () => undefined;
    const worker = {
      close: jest.fn(
        () =>
          new Promise<void>((resolve) => {
            finishClose = resolve;
          }),
      ),
    };
    const abortActiveJob = jest.fn();

    const closing = closeWorkerGracefully(worker, abortActiveJob, 1000);
    expect(worker.close).toHaveBeenCalledTimes(1);
    expect(abortActiveJob).not.toHaveBeenCalled();

    finishClose();
    await closing;
    expect(abortActiveJob).not.toHaveBeenCalled();
  });

  it("aborts the active job when the grace period runs out", async () => {
    let finishClose: () => void = () => undefined;
    const worker = {
      close: jest.fn(
        () =>
          new Promise<void>((resolve) => {
            finishClose = resolve;
          }),
      ),
    };
    const abortActiveJob = jest.fn(() => finishClose());

    const closing = closeWorkerGracefully(worker, abortActiveJob, 20);
    expect(abortActiveJob).not.toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve, 50));
    await closing;

    expect(abortActiveJob).toHaveBeenCalledTimes(1);
  });
});
