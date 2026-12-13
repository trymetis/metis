import "server-only";
import { ORPCError } from "@orpc/server";

import { resolveDriveAccount } from "@/drive/aggregate";
import {
  addPin,
  beginUpload,
  createFolder,
  deleteFile,
  getFile,
  listFolder,
  moveFile,
  pinnedFolders,
  quotasOf,
  removePin,
  renameFile,
  searchFiles,
} from "@/ops/drive";
import type { FileValue } from "@/ops/records";
import type { DriveSourceError, TaggedDriveEntry } from "@/types/drive";

import { driveSession } from "../middlewares/drive-session";
import {
  beginDriveUploadInputSchema,
  beginDriveUploadOutputSchema,
  createDriveFolderInputSchema,
  createDrivePinInputSchema,
  deleteDrivePinInputSchema,
  driveEntryInputSchema,
  driveEntrySchema,
  driveListingOutputSchema,
  driveQuotasOutputSchema,
  driveScopeSchema,
  listDriveFolderInputSchema,
  listDrivePinsOutputSchema,
  moveDriveEntryInputSchema,
  renameDriveEntryInputSchema,
  searchDriveInputSchema,
  successSchema,
} from "../schema";

function toEntry(file: FileValue): TaggedDriveEntry {
  return {
    id: file.id,
    name: file.name,
    kind: file.kind,
    mimeType: file.mimeType,
    size: file.size,
    modifiedAt: file.modifiedAt,
    parentId: file.parentId,
    webUrl: file.webUrl,
    native: file.native,
    driveId: file.driveId,
    driveSlug: file.driveSlug,
  };
}

function driveErrors(errors: DriveSourceError[]): DriveSourceError[] | undefined {
  return errors.length > 0 ? errors : undefined;
}

function fail(err: unknown): ORPCError<"BAD_GATEWAY", unknown> {
  return new ORPCError("BAD_GATEWAY", { cause: err });
}

export const driveRouter = {
  quotas: driveSession(driveScopeSchema)
    .output(driveQuotasOutputSchema)
    .handler(async ({ context }) => quotasOf(context.drive.drives)),

  list: driveSession(listDriveFolderInputSchema)
    .output(driveListingOutputSchema)
    .handler(async ({ input, context }) => {
      try {
        const listed = await listFolder(context.drive.surface, {
          folderId: input.parentId,
          cursor: input.cursor,
        });
        return {
          entries: listed.files.map(toEntry),
          cursor: listed.cursor,
          driveErrors: driveErrors(listed.errors),
        };
      } catch (err) {
        throw fail(err);
      }
    }),

  search: driveSession(searchDriveInputSchema)
    .output(driveListingOutputSchema)
    .handler(async ({ input, context }) => {
      try {
        const found = await searchFiles(context.drive.surface, {
          query: input.query,
          cursor: input.cursor,
        });
        return {
          entries: found.files.map(toEntry),
          cursor: found.cursor,
          driveErrors: driveErrors(found.errors),
        };
      } catch (err) {
        throw fail(err);
      }
    }),

  get: driveSession(driveEntryInputSchema)
    .output(driveEntrySchema)
    .handler(async ({ input, context }) => {
      try {
        return toEntry(await getFile(context.drive.surface, input.fileId));
      } catch (err) {
        throw fail(err);
      }
    }),

  createFolder: driveSession(createDriveFolderInputSchema)
    .output(driveEntrySchema)
    .handler(async ({ input, context }) => {
      try {
        return toEntry(
          await createFolder(context.drive.surface, {
            parentFolderId: input.parentId,
            name: input.name,
          }),
        );
      } catch (err) {
        throw fail(err);
      }
    }),

  rename: driveSession(renameDriveEntryInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      try {
        await renameFile(context.drive.surface, input.fileId, input.name);
        return { success: true as const };
      } catch (err) {
        throw fail(err);
      }
    }),

  move: driveSession(moveDriveEntryInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      try {
        await moveFile(context.drive.surface, input.fileId, input.parentId);
        return { success: true as const };
      } catch (err) {
        throw fail(err);
      }
    }),

  delete: driveSession(driveEntryInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      try {
        await deleteFile(context.drive.surface, input.fileId);
        return { success: true as const };
      } catch (err) {
        throw fail(err);
      }
    }),

  pins: driveSession(driveScopeSchema)
    .output(listDrivePinsOutputSchema)
    .handler(async ({ context }) => ({
      pins: await pinnedFolders(context.appUser.userId, context.drive.drives),
    })),

  pin: driveSession(createDrivePinInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      const account = resolveDriveAccount(context.drive.drives, input.driveId);
      await addPin(context.appUser.userId, {
        driveId: account.driveId,
        folderId: input.folderId,
        label: input.label,
      });
      return { success: true as const };
    }),

  unpin: driveSession(deleteDrivePinInputSchema)
    .output(successSchema)
    .handler(async ({ input, context }) => {
      await removePin(context.appUser.userId, input.pinId);
      return { success: true as const };
    }),

  beginUpload: driveSession(beginDriveUploadInputSchema)
    .output(beginDriveUploadOutputSchema)
    .handler(async ({ input, context }) => {
      try {
        return await beginUpload(context.drive.surface, input.parentId ?? null, {
          name: input.name,
          size: input.size,
          mime: input.mime,
        });
      } catch (err) {
        throw fail(err);
      }
    }),
};
