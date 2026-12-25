import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, rm } from "node:fs/promises";

import Database from "better-sqlite3";

const APP_ROOT = new URL("../../", import.meta.url).pathname;

function fileIn(dir: string): string {
  return `${dir}/app.db`;
}

export async function createScratchDatabase(dir: string, seedSql?: URL): Promise<string> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });

  const { TSX_TSCONFIG_PATH: _, ...childEnv } = process.env;
  const exported = spawnSync("bunx", ["drizzle-kit", "export"], {
    cwd: APP_ROOT,
    env: childEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (exported.status !== 0) throw new Error("drizzle-kit export failed");

  const file = fileIn(dir);
  const sqlite = new Database(file);
  sqlite.exec(exported.stdout);
  if (seedSql) sqlite.exec(await readFile(seedSql, "utf8"));
  sqlite.close();
  return file;
}

export async function copyScratchDatabase(source: string, dir: string): Promise<string> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const file = fileIn(dir);
  await copyFile(source, file);
  return file;
}

export function scratchEnv(file: string): Record<string, string> {
  return {
    METIS_DB_DRIVER: "local",
    DATABASE_URL: `file:${file}`,
  };
}

export function applyScratchDatabase(file: string): void {
  Object.assign(process.env, scratchEnv(file));
  delete process.env.DATABASE_AUTH_TOKEN;
}
