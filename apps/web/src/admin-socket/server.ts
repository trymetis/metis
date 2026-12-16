import "server-only";
import { chmod, lstat, unlink } from "node:fs/promises";
import { createServer, type Server } from "node:http";

import { connectNodeAdapter } from "@connectrpc/connect-node";

import { config } from "@/config";

import { adminRoutes } from "./service";

const SOCKET_MODE = 0o600;

let listening: Server | undefined;

function missing(err: unknown): boolean {
  return err instanceof Error && "code" in err && err.code === "ENOENT";
}

async function removeStale(path: string): Promise<void> {
  try {
    const stat = await lstat(path);
    if (!stat.isSocket()) {
      throw new Error(`${path} exists and is not a socket`);
    }
    await unlink(path);
  } catch (err) {
    if (!missing(err)) throw err;
  }
}

export async function startAdminSocket(): Promise<void> {
  const path = config.admin.socketPath;
  if (!path) return;
  if (listening) return;

  await removeStale(path);
  const server = createServer(connectNodeAdapter({ routes: adminRoutes }));
  listening = server;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve();
    });
  });
  await chmod(path, SOCKET_MODE);
  server.on("error", (err) => console.error("[admin-socket] server error", err));
  console.log(`[admin-socket] listening on ${path}`);
}
