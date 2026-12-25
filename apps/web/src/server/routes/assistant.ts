import "server-only";
import { ORPCError } from "@orpc/server";
import { modelMessagesToUIMessages } from "@tanstack/ai";

import { isAnswering, pendingAnswers } from "@/ai/run-store";
import {
  type AssistantThread,
  assistantThreadTitle,
  createAssistantThread,
  deleteAssistantThread,
  findThread,
  listAssistantThreads,
  loadThread,
  type ThreadOwner,
  threadTitle,
  updateThread,
} from "@/ai/threads";

import { workspaceSession } from "../middlewares/workspace-session";
import {
  archiveAssistantThreadInputSchema,
  assistantThreadIdInputSchema,
  assistantThreadMessagesOutputSchema,
  createAssistantThreadInputSchema,
  createAssistantThreadOutputSchema,
  listAssistantThreadsOutputSchema,
  okOutputSchema,
  pinAssistantThreadInputSchema,
  renameAssistantThreadInputSchema,
  workspaceScopeSchema,
} from "../schema";

function ownerOf(appUser: { userId: string; workspaceId: string | null }): ThreadOwner {
  if (!appUser.workspaceId) {
    throw new ORPCError("BAD_REQUEST", { message: "No active workspace" });
  }
  return { userId: appUser.userId, workspaceId: appUser.workspaceId };
}

async function requireOwnedThread(threadId: string, owner: ThreadOwner): Promise<AssistantThread> {
  const thread = await findThread(threadId, owner);
  if (typeof thread === "string") {
    throw new ORPCError("NOT_FOUND", { message: "Thread not found" });
  }
  return thread;
}

async function requireArchivedThread(threadId: string, owner: ThreadOwner) {
  const thread = await requireOwnedThread(threadId, owner);
  if (!thread.archived) {
    throw new ORPCError("BAD_REQUEST", { message: "Archive the conversation before deleting it" });
  }
  return thread;
}

function toRow(thread: AssistantThread) {
  return {
    id: thread.id,
    title: assistantThreadTitle(thread),
    updatedAt: thread.updatedAt.toISOString(),
    pinned: thread.pinned,
  };
}

export const assistantRouter = {
  listThreads: workspaceSession(workspaceScopeSchema)
    .output(listAssistantThreadsOutputSchema)
    .handler(async ({ context }) => {
      const { appUser } = context;
      if (!appUser.workspaceId) return { threads: [], archived: [] };
      const entries = await listAssistantThreads(ownerOf(appUser));
      return {
        threads: entries
          .filter((entry) => !entry.archived)
          .toSorted((a, b) => Number(b.pinned) - Number(a.pinned))
          .map(toRow),
        archived: entries.filter((entry) => entry.archived).map(toRow),
      };
    }),

  createThread: workspaceSession(createAssistantThreadInputSchema)
    .output(createAssistantThreadOutputSchema)
    .handler(async ({ input, context }) => {
      const thread = await createAssistantThread(ownerOf(context.appUser), input.title);
      return { id: thread.id, title: assistantThreadTitle(thread) };
    }),

  threadMessages: workspaceSession(assistantThreadIdInputSchema)
    .output(assistantThreadMessagesOutputSchema)
    .handler(async ({ input, context }) => {
      const { id: threadId } = await requireOwnedThread(input.threadId, ownerOf(context.appUser));
      const [waiting, answering] = await Promise.all([
        pendingAnswers(threadId),
        isAnswering(threadId),
      ]);
      const messages = modelMessagesToUIMessages(await loadThread(threadId));
      return { messages, waiting, answering };
    }),

  renameThread: workspaceSession(renameAssistantThreadInputSchema)
    .output(okOutputSchema)
    .handler(async ({ input, context }) => {
      const thread = await requireOwnedThread(input.threadId, ownerOf(context.appUser));
      await updateThread(thread.id, { title: threadTitle(input.title) });
      return { success: true as const };
    }),

  pinThread: workspaceSession(pinAssistantThreadInputSchema)
    .output(okOutputSchema)
    .handler(async ({ input, context }) => {
      const thread = await requireOwnedThread(input.threadId, ownerOf(context.appUser));
      await updateThread(thread.id, { pinned: input.pinned });
      return { success: true as const };
    }),

  archiveThread: workspaceSession(archiveAssistantThreadInputSchema)
    .output(okOutputSchema)
    .handler(async ({ input, context }) => {
      const thread = await requireOwnedThread(input.threadId, ownerOf(context.appUser));
      await updateThread(thread.id, { archived: input.archived, pinned: false });
      return { success: true as const };
    }),

  deleteThread: workspaceSession(assistantThreadIdInputSchema)
    .output(okOutputSchema)
    .handler(async ({ input, context }) => {
      const thread = await requireArchivedThread(input.threadId, ownerOf(context.appUser));
      await deleteAssistantThread(thread.id);
      return { success: true as const };
    }),
};
