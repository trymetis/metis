import "server-only";
import {
  type ConnectionAuthRow,
  type DriveProvider,
  getDriveById,
  resolveConnectionAuth,
} from "@/connections";
import { type DriveAdapter, getDriveAdapter } from "@/drive/adapter";
import {
  type DriveSurface,
  driveSurfaceFor,
  type ResolvedDrive,
  sourceError,
  splitCompositeId,
} from "@/drive/aggregate";
import { listDrivePins, pinDriveFolder, unpinDriveFolder } from "@/drive/pins";
import { driveQuotas } from "@/drive/quota";
import { NoServerStreamError } from "@/drive/relay";
import type { RelayGrant } from "@/drive/relay-signature";
import { SpoolFolderError, spoolDir, spoolToDisk } from "@/drive/spool";
import { looksTextual, TEXT_LIMIT } from "@/lib/file-utils";
import { truncate } from "@/lib/utils";
import type {
  DriveSourceError,
  DriveStream,
  MovedEntry,
  NewUpload,
  TaggedDriveEntry,
} from "@/types/drive";

import type { OrFailure, Output } from "./output";
import type { FileChange, FileValue } from "./records";
import {
  getDriveQuotaOutput,
  listDrivesOutput,
  listPinsOutput,
  pinFolderOutput,
  unpinFolderOutput,
} from "./schema";

export const MAX_BLOB_BYTES = 10 * 1024 * 1024;
const TEXT_BYTE_LIMIT = TEXT_LIMIT * 4 + 4;
const TEXT_TIMEOUT_MS = 30_000;
const COPY_TIMEOUT_MS = 30 * 60_000;

export interface FileListing {
  files: FileValue[];
  cursor: string | null;
  errors: DriveSourceError[];
}

export const NOT_PLAIN_TEXT = "That file is not plain text";

export class FileTextError extends Error {
  constructor(message: string, providerUrl?: string | null) {
    super(message);
    this.providerUrl = providerUrl;
  }

  readonly providerUrl: string | null | undefined;
}

export class CopyNotPossibleError extends Error {
  constructor(detail: string) {
    super(
      "This copy can't be done on this drive. Ask your administrator to fix it, then click Retry failed steps on this run.",
    );
    this.detail = detail;
  }

  readonly detail: string;
}

export function strictSurface(drive: ResolvedDrive): DriveSurface {
  return driveSurfaceFor(drive, { strictVisibility: true });
}

export function fileValue(entry: TaggedDriveEntry): FileValue {
  return {
    id: entry.id,
    driveId: entry.driveId,
    driveSlug: entry.driveSlug,
    name: entry.name,
    kind: entry.kind,
    mimeType: entry.mimeType,
    size: entry.size,
    modifiedAt: entry.modifiedAt,
    parentId: entry.parentId,
    webUrl: entry.webUrl,
    native: entry.native,
  };
}

function changed(driveId: string, moved: MovedEntry<TaggedDriveEntry>): FileValue | FileChange {
  return moved.entry
    ? fileValue(moved.entry)
    : { id: moved.id, driveId, name: moved.name, parentId: moved.parentId };
}

function driveIdOf(surface: DriveSurface, fileId: string): string {
  return surface.isAggregate
    ? splitCompositeId(fileId).driveId
    : (surface.drives[0]?.driveId ?? "");
}

export function listDrives(drives: ResolvedDrive[]): Output<typeof listDrivesOutput> {
  return {
    count: drives.length,
    drives: drives.map((drive) => ({
      driveId: drive.driveId,
      email: drive.email,
      provider: drive.provider,
      scopedToFolders: drive.visibleRootIds.length > 0,
    })),
  };
}

export async function listFolder(
  surface: DriveSurface,
  args: { folderId?: string | null; cursor?: string },
): Promise<FileListing> {
  const listing = await surface.listFolder(args.folderId ?? null, args.cursor);
  return {
    files: listing.entries.map(fileValue),
    cursor: listing.cursor,
    errors: listing.driveErrors ?? [],
  };
}

export async function searchFiles(
  surface: DriveSurface,
  args: { query: string; cursor?: string },
): Promise<FileListing> {
  const listing = await surface.search(args.query, args.cursor);
  return {
    files: listing.entries.map(fileValue),
    cursor: listing.cursor,
    errors: listing.driveErrors ?? [],
  };
}

export async function searchAcross(
  drives: ResolvedDrive[],
  query: string,
): Promise<{ files: FileValue[]; errors: DriveSourceError[] }> {
  const errors: DriveSourceError[] = [];
  const groups = await Promise.all(
    drives.map(async (drive) => {
      try {
        const found = await searchFiles(driveSurfaceFor(drive), { query });
        errors.push(...found.errors);
        return found.files;
      } catch (err) {
        errors.push(sourceError(drive, err));
        return [];
      }
    }),
  );
  return { files: groups.flat(), errors };
}

export async function getFile(surface: DriveSurface, fileId: string): Promise<FileValue> {
  return fileValue(await surface.getEntry(fileId));
}

async function readPrefix(body: ReadableStream<Uint8Array>, limit: number): Promise<Buffer> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < limit) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a stream yields its chunks one read at a time
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks);
}

async function openStream(
  surface: DriveSurface,
  fileId: string,
  signal: AbortSignal,
): Promise<DriveStream | null> {
  try {
    return await surface.readStream(fileId, signal);
  } catch (err) {
    if (err instanceof NoServerStreamError) return null;
    throw err;
  }
}

export async function getFileText(
  surface: DriveSurface,
  fileId: string,
  signal: AbortSignal = AbortSignal.timeout(TEXT_TIMEOUT_MS),
): Promise<{ fileId: string; name: string; text: string; truncated: boolean }> {
  const entry = await surface.getEntry(fileId);
  if (entry.kind === "folder") throw new FileTextError("That is a folder, not a file");
  if (!looksTextual(entry.name, entry.mimeType)) {
    throw new FileTextError(NOT_PLAIN_TEXT, entry.webUrl);
  }

  let bytes: Buffer;
  const stream = await openStream(surface, fileId, signal);
  if (stream) {
    try {
      bytes = await readPrefix(stream.body, TEXT_BYTE_LIMIT);
    } finally {
      stream.release();
    }
  } else {
    const target = await surface.getDownloadTarget(fileId);
    if (target.kind === "unavailable") throw new FileTextError(target.reason, target.webUrl);
    const res = await fetch(target.url, { signal });
    if (!res.ok || !res.body) {
      throw new FileTextError(`The provider refused the download (${res.status})`);
    }
    bytes = await readPrefix(res.body, TEXT_BYTE_LIMIT);
  }
  const text = new TextDecoder().decode(bytes);
  return {
    fileId: entry.id,
    name: entry.name,
    text: truncate(text, TEXT_LIMIT),
    truncated: text.length > TEXT_LIMIT,
  };
}

export async function createFolder(
  surface: DriveSurface,
  args: { parentFolderId?: string | null; name: string },
): Promise<FileValue> {
  return fileValue(await surface.createFolder(args.parentFolderId ?? null, args.name));
}

export async function moveFile(
  surface: DriveSurface,
  fileId: string,
  parentFolderId: string | null,
): Promise<FileValue | FileChange> {
  return changed(driveIdOf(surface, fileId), await surface.move(fileId, parentFolderId));
}

export async function renameFile(
  surface: DriveSurface,
  fileId: string,
  name: string,
): Promise<FileValue | FileChange> {
  return changed(driveIdOf(surface, fileId), await surface.rename(fileId, name));
}

export async function deleteFile(
  surface: DriveSurface,
  fileId: string,
): Promise<{ fileId: string }> {
  await surface.delete(fileId);
  return { fileId };
}

const POOLED_PROVIDERS = new Set(["ftp", "sftp"]);

async function sharedPool(
  source: ResolvedDrive,
  target: ResolvedDrive,
): Promise<{ size: number; server: string; kind: string } | null> {
  if (!POOLED_PROVIDERS.has(source.provider)) return null;
  const shared =
    source.driveId === target.driveId ||
    (source.server !== null &&
      source.provider === target.provider &&
      source.server === target.server);
  if (!shared) return null;
  const auth = await source.auth();
  if (auth.kind !== "credentials") return null;
  const { credentials } = auth;
  return credentials.provider === "ftp" || credentials.provider === "sftp"
    ? {
        size: credentials.poolSize,
        server: credentials.server,
        kind: credentials.provider.toUpperCase(),
      }
    : null;
}

async function spooledOrBlocked(dir: string, stream: DriveStream, signal: AbortSignal) {
  try {
    return await spoolToDisk(dir, stream, signal);
  } catch (err) {
    if (err instanceof SpoolFolderError) {
      throw new CopyNotPossibleError(`${err.message} (METIS_WORKFLOW_SPOOL_DIR)`);
    }
    throw err;
  }
}

function onlyDrive(surface: DriveSurface): ResolvedDrive {
  const [drive] = surface.drives;
  if (!drive || surface.isAggregate) throw new Error("Pick one drive");
  return drive;
}

export async function copyFile(
  source: DriveSurface,
  fileId: string,
  target: DriveSurface,
  args: { parentId: string | null; name: string; signal?: AbortSignal },
): Promise<FileValue> {
  const from = onlyDrive(source);
  const to = onlyDrive(target);
  const entry = await source.getEntry(fileId);
  if (entry.kind === "folder") throw new Error("That is a folder, not a file");
  const name = args.name || entry.name;
  const sameDrive = from.driveId === to.driveId;
  if (sameDrive) {
    const copied = await source.copy(fileId, args.parentId, name);
    if (copied) {
      return fileValue({
        ...copied,
        mimeType: copied.mimeType ?? entry.mimeType,
        size: copied.size ?? entry.size,
      });
    }
  }
  if (sameDrive && (entry.parentId ?? null) === args.parentId && name === entry.name) {
    throw new Error("A file cannot be copied onto itself");
  }
  const pool = await sharedPool(from, to);
  const dir = pool === null ? null : spoolDir();
  if (pool?.size === 1 && !dir) {
    throw new CopyNotPossibleError(
      `the ${pool.kind} server "${pool.server}" has Pool size 1 and METIS_WORKFLOW_SPOOL_DIR is not set`,
    );
  }
  const signal = args.signal ?? AbortSignal.timeout(COPY_TIMEOUT_MS);
  const stream = await source.readStream(fileId, signal);
  const spooled = dir ? await spooledOrBlocked(dir, stream, signal) : null;
  try {
    const written = await target.writeStream(
      args.parentId,
      {
        name,
        size: entry.size ?? stream.size ?? 0,
        mime: entry.mimeType ?? stream.mimeType ?? "application/octet-stream",
      },
      spooled?.body ?? stream.body,
      signal,
    );
    return fileValue(written);
  } finally {
    if (spooled) await spooled.discard();
    else stream.release();
  }
}

export async function readFileBytes(
  surface: DriveSurface,
  fileId: string,
  signal?: AbortSignal,
): Promise<{ name: string; mimeType: string; data: Buffer }> {
  const entry = await surface.getEntry(fileId);
  if (entry.kind === "folder") throw new Error("That is a folder, not a file");
  if ((entry.size ?? 0) > MAX_BLOB_BYTES) throw new Error("That file is larger than 10 MB");
  const stream = await surface.readStream(fileId, signal ?? AbortSignal.timeout(60_000));
  try {
    const data = await readPrefix(stream.body, MAX_BLOB_BYTES + 1);
    if (data.byteLength > MAX_BLOB_BYTES) throw new Error("That file is larger than 10 MB");
    return {
      name: entry.name,
      mimeType: entry.mimeType ?? stream.mimeType ?? "application/octet-stream",
      data,
    };
  } finally {
    stream.release();
  }
}

export async function writeFileBytes(
  surface: DriveSurface,
  args: {
    parentId: string | null;
    name: string;
    mimeType: string;
    data: Buffer;
    signal?: AbortSignal;
  },
): Promise<FileValue> {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(args.data));
      controller.close();
    },
  });
  const entry = await surface.writeStream(
    args.parentId,
    { name: args.name, size: args.data.byteLength, mime: args.mimeType },
    body,
    args.signal ?? AbortSignal.timeout(120_000),
  );
  return fileValue(entry);
}

export async function listAll(
  surface: DriveSurface,
  folderId: string | null,
  limit: number,
): Promise<FileValue[]> {
  const files: FileValue[] = [];
  let cursor: string | undefined;
  do {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each page needs the previous page's cursor
    const page = await listFolder(surface, { folderId, cursor });
    const [failed] = page.errors;
    if (failed) throw new Error(failed.message);
    files.push(...page.files);
    cursor = page.cursor ?? undefined;
  } while (cursor && files.length < limit);
  return files.slice(0, limit);
}

export async function ensureFolder(
  surface: DriveSurface,
  parentId: string | null,
  name: string,
): Promise<FileValue> {
  const existing = (await listAll(surface, parentId, 500)).find(
    (entry) => entry.kind === "folder" && entry.name === name,
  );
  if (existing) return existing;
  return createFolder(surface, { parentFolderId: parentId, name });
}

function pathParts(path: string): string[] {
  return path
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
}

export async function resolveFolderPath(
  surface: DriveSurface,
  path: string,
): Promise<string | null> {
  let parent: string | null = null;
  for (const part of pathParts(path)) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each folder is looked up inside the previous one
    const folder = await ensureFolder(surface, parent, part);
    parent = folder.id;
  }
  return parent;
}

export async function findFolderPath(surface: DriveSurface, path: string): Promise<string | null> {
  let parent: string | null = null;
  for (const part of pathParts(path)) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each folder is looked up inside the previous one
    const entries = await listAll(surface, parent, 500);
    const folder = entries.find((entry) => entry.kind === "folder" && entry.name === part);
    if (!folder) throw new Error(`There is no folder "${path}" in that drive`);
    parent = folder.id;
  }
  return parent;
}

export async function listProviderRoots(
  target: ConnectionAuthRow & { provider: DriveProvider },
): Promise<{ id: string; name: string }[]> {
  const auth = await resolveConnectionAuth(target);
  if (!auth) throw new Error("Could not authenticate that account");
  const listing = await getDriveAdapter(target.provider, auth, target.email).listFolder(null);
  return listing.entries
    .filter((entry) => entry.kind === "folder")
    .map((entry) => ({ id: entry.id, name: entry.name }));
}

export async function pinnedFolders(userId: string, drives: ResolvedDrive[]) {
  return listDrivePins(userId, drives);
}

export async function addPin(
  userId: string,
  args: { driveId: string; folderId: string; label: string },
): Promise<void> {
  await pinDriveFolder({ userId, ...args });
}

export async function removePin(userId: string, pinId: string): Promise<boolean> {
  return unpinDriveFolder({ userId, pinId });
}

export async function quotasOf(drives: ResolvedDrive[]) {
  return driveQuotas(drives);
}

export async function beginUpload(
  surface: DriveSurface,
  parentId: string | null,
  file: Omit<NewUpload, "parentId">,
) {
  return surface.createUploadSession(parentId, file);
}

export async function downloadTarget(surface: DriveSurface, fileId: string) {
  return surface.getDownloadTarget(fileId);
}

async function relayDrive(grant: RelayGrant): Promise<DriveAdapter | null> {
  const found = await getDriveById(grant.driveId);
  if (!found) return null;
  const auth = await resolveConnectionAuth(found);
  if (!auth) return null;
  return getDriveAdapter(found.provider, auth, found.email);
}

export async function relayRead(
  grant: RelayGrant,
  signal: AbortSignal,
): Promise<DriveStream | null> {
  const adapter = await relayDrive(grant);
  return adapter ? adapter.readStream(grant.key, signal) : null;
}

export async function relayWrite(
  grant: RelayGrant,
  upload: NewUpload,
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<boolean> {
  const adapter = await relayDrive(grant);
  if (!adapter) return false;
  await adapter.writeStream(upload, body, signal);
  return true;
}

export async function listPins(
  userId: string,
  drives: ResolvedDrive[],
): Promise<Output<typeof listPinsOutput>> {
  const pins = await pinnedFolders(userId, drives);
  return {
    count: pins.length,
    pins: pins.map((p) => ({
      pinId: p.id,
      driveId: p.driveId,
      folderId: p.folderId,
      label: p.label,
    })),
  };
}

export async function pinFolder(
  userId: string,
  view: DriveSurface,
  args: { driveId: string; folderId: string; label?: string },
): Promise<OrFailure<typeof pinFolderOutput>> {
  const entry = await view.getEntry(args.folderId);
  if (entry.kind !== "folder") {
    return {
      error: "That is a file, not a folder — only folders can be pinned",
    };
  }
  const label = args.label ?? entry.name;
  await addPin(userId, { driveId: args.driveId, folderId: entry.id, label });
  return { pinned: true, driveId: args.driveId, folderId: entry.id, label };
}

export async function unpinFolder(
  userId: string,
  pinId: string,
): Promise<OrFailure<typeof unpinFolderOutput>> {
  const removed = await removePin(userId, pinId);
  if (!removed) return { error: `Unknown pinId "${pinId}" — see listPins` };
  return { unpinned: true, pinId };
}

export async function getDriveQuota(
  drives: ResolvedDrive[],
): Promise<Output<typeof getDriveQuotaOutput>> {
  const { quotas, driveErrors } = await quotasOf(drives);
  return {
    quotas: quotas.map((q) => ({
      driveId: q.driveId,
      email: q.email,
      provider: q.provider,
      usedBytes: q.usedBytes,
      totalBytes: q.totalBytes,
    })),
    errors: driveErrors?.map((e) => ({
      driveId: e.driveId,
      email: e.email,
      message: e.message,
    })),
  };
}

export async function deletedFile(surface: DriveSurface, fileId: string): Promise<FileValue> {
  const file = await getFile(surface, fileId);
  await deleteFile(surface, fileId);
  return file;
}
