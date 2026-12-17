import type { Server } from "node:http";

export const HTTP_SHUTDOWN_TIMEOUT_MS = 10_000;
export const WORKER_SHUTDOWN_GRACE_MS = 20_000;

export interface ClosableWorker {
  close(force?: boolean): Promise<void>;
}

export function closeHttpServer(
  server: Server,
  timeoutMs = HTTP_SHUTDOWN_TIMEOUT_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const forceTimer = setTimeout(() => {
      server.closeAllConnections();
    }, timeoutMs);
    forceTimer.unref();

    server.close((error) => {
      clearTimeout(forceTimer);
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });

    server.closeIdleConnections();
  });
}

export async function closeWorkerGracefully(
  worker: ClosableWorker,
  abortActiveJob: () => void,
  graceMs = WORKER_SHUTDOWN_GRACE_MS,
): Promise<void> {
  const abortTimer = setTimeout(abortActiveJob, graceMs);
  abortTimer.unref();

  try {
    await worker.close();
  } finally {
    clearTimeout(abortTimer);
  }
}
