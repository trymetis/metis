import "server-only";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { access, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import { config } from "@/config";
import type { DriveStream, SpoolState } from "@/types/drive";

export interface SpooledFile {
  body: ReadableStream<Uint8Array>;
  discard(): Promise<void>;
}

export class SpoolFolderError extends Error {}

export function spoolDir(): string | null {
  return config.drive.spoolDir ?? null;
}

export async function spoolState(): Promise<SpoolState> {
  const dir = spoolDir();
  if (!dir) return "unset";
  try {
    await access(dir, constants.W_OK);
    return "ready";
  } catch {
    return "broken";
  }
}

function folderError(dir: string, err: unknown): SpoolFolderError {
  const reason = err instanceof Error ? err.message : String(err);
  return new SpoolFolderError(`the spool folder ${dir} could not hold the file: ${reason}`, {
    cause: err,
  });
}

export async function spoolToDisk(
  dir: string,
  stream: DriveStream,
  signal: AbortSignal,
): Promise<SpooledFile> {
  let folder: string | null = null;
  const discard = async () => {
    if (folder) await rm(folder, { recursive: true, force: true });
  };
  try {
    try {
      folder = await mkdtemp(join(dir, "metis-copy-"));
    } catch (err) {
      throw folderError(dir, err);
    }
    const file = join(folder, "file");
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the global ReadableStream is Node's web stream at runtime; @types/node and lib.dom declare them separately
    const source = Readable.fromWeb(stream.body as NodeReadableStream<Uint8Array>);
    const target = createWriteStream(file);
    let sourceFailed = false;
    let writeFailed: unknown = null;
    source.once("error", () => {
      sourceFailed = true;
    });
    target.once("error", (err) => {
      if (!sourceFailed) writeFailed = err;
    });
    try {
      await pipeline(source, target, { signal });
    } catch (err) {
      if (signal.aborted || sourceFailed || !writeFailed) throw err;
      throw folderError(dir, writeFailed);
    }
    return {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node's web streams are the global ReadableStream at runtime; @types/node and lib.dom declare them separately
      body: Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>,
      discard,
    };
  } catch (err) {
    await discard();
    throw err;
  } finally {
    stream.release();
  }
}
