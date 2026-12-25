import "server-only";
import { type ModelMessage, modelMessagesToUIMessages, type UIMessage } from "@tanstack/ai";
import type { MessageStore } from "@tanstack/ai-persistence";
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { assistantMessage, assistantThread } from "@/db/schema";

import type { ThinkingTimes } from "./thinking-times";
import { ANSWERED_METADATA_KEY, withoutTurnText } from "./turn";

const TITLE_MAX = 80;
const MESSAGES_PER_STATEMENT = 50;

export type AssistantThread = typeof assistantThread.$inferSelect;

export interface ThreadOwner {
  userId: string;
  workspaceId: string;
}

function ownedBy(owner: ThreadOwner) {
  return and(
    eq(assistantThread.userId, owner.userId),
    eq(assistantThread.workspaceId, owner.workspaceId),
  );
}

function revive(message: ModelMessage): ModelMessage {
  return message.createdAt ? { ...message, createdAt: new Date(message.createdAt) } : message;
}

export async function loadThread(threadId: string): Promise<ModelMessage[]> {
  const rows = await db
    .select({ message: assistantMessage.message })
    .from(assistantMessage)
    .where(eq(assistantMessage.threadId, threadId))
    .orderBy(asc(assistantMessage.position));
  return rows.map((row) => revive(row.message));
}

async function saveThread(threadId: string, messages: readonly ModelMessage[]): Promise<void> {
  const [thread] = await db
    .select({ id: assistantThread.id })
    .from(assistantThread)
    .where(eq(assistantThread.id, threadId))
    .limit(1);
  if (!thread) return;
  const rows = messages.map((message, position) => ({ threadId, position, message }));
  const chunks = Array.from({ length: Math.ceil(rows.length / MESSAGES_PER_STATEMENT) }, (_, i) =>
    rows.slice(i * MESSAGES_PER_STATEMENT, (i + 1) * MESSAGES_PER_STATEMENT),
  );
  await db.batch([
    db
      .delete(assistantMessage)
      .where(
        and(
          eq(assistantMessage.threadId, threadId),
          gte(assistantMessage.position, messages.length),
        ),
      ),
    ...chunks.map((chunk) =>
      db
        .insert(assistantMessage)
        .values(chunk)
        .onConflictDoUpdate({
          target: [assistantMessage.threadId, assistantMessage.position],
          set: { message: sql`excluded.message` },
          setWhere: sql`${assistantMessage.message} IS NOT excluded.message`,
        }),
    ),
  ]);
}

export function threadStore(times: ThinkingTimes): MessageStore {
  return {
    loadThread,
    saveThread: (threadId, messages) => saveThread(threadId, times.stamp(messages)),
  };
}

export async function markAnswered(threadId: string): Promise<void> {
  const messages = await loadThread(threadId);
  const asked = messages.findLastIndex((message) => message.role === "assistant");
  await saveThread(
    threadId,
    messages.map((message, index) =>
      index === asked
        ? { ...message, metadata: { ...message.metadata, [ANSWERED_METADATA_KEY]: true } }
        : message,
    ),
  );
}

export async function findThread(
  threadId: string,
  owner: ThreadOwner,
): Promise<AssistantThread | "missing" | "foreign"> {
  const [thread] = await db
    .select()
    .from(assistantThread)
    .where(eq(assistantThread.id, threadId))
    .limit(1);
  if (!thread) return "missing";
  return thread.userId === owner.userId && thread.workspaceId === owner.workspaceId
    ? thread
    : "foreign";
}

export async function createAssistantThread(
  owner: ThreadOwner,
  firstMessage?: string,
  id: string = crypto.randomUUID(),
): Promise<AssistantThread> {
  const now = new Date();
  const [thread] = await db
    .insert(assistantThread)
    .values({
      id,
      userId: owner.userId,
      workspaceId: owner.workspaceId,
      draftTitle: threadTitle(firstMessage ?? "") || null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!thread) throw new Error(`[assistant] thread ${id} was not created`);
  return thread;
}

export async function updateThread(
  threadId: string,
  set: Partial<Pick<AssistantThread, "title" | "pinned" | "archived" | "updatedAt">>,
): Promise<void> {
  await db.update(assistantThread).set(set).where(eq(assistantThread.id, threadId));
}

export async function titleUntitledThread(threadId: string, title: string): Promise<void> {
  await db
    .update(assistantThread)
    .set({ title })
    .where(and(eq(assistantThread.id, threadId), isNull(assistantThread.title)));
}

export function threadTitle(title: string): string {
  return title.trim().slice(0, TITLE_MAX);
}

export function assistantThreadTitle(thread: AssistantThread): string {
  return thread.title ?? thread.draftTitle ?? "New chat";
}

export function listAssistantThreads(owner: ThreadOwner): Promise<AssistantThread[]> {
  return db
    .select()
    .from(assistantThread)
    .where(ownedBy(owner))
    .orderBy(desc(assistantThread.updatedAt), asc(assistantThread.id));
}

export async function deleteAssistantThread(threadId: string): Promise<void> {
  await db.delete(assistantThread).where(eq(assistantThread.id, threadId));
}

export function messageText(message: ModelMessage): string {
  const { content } = message;
  const text =
    typeof content === "string"
      ? content
      : (content ?? []).flatMap((part) => (part.type === "text" ? [part.content] : [])).join(" ");
  return message.role === "user" ? withoutTurnText(text) : text;
}

export async function assistantThreadTexts(
  userId: string,
  threadIds: string[],
): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  if (threadIds.length === 0) return texts;
  const rows = await db
    .select({ threadId: assistantMessage.threadId, message: assistantMessage.message })
    .from(assistantMessage)
    .innerJoin(assistantThread, eq(assistantThread.id, assistantMessage.threadId))
    .where(and(inArray(assistantMessage.threadId, threadIds), eq(assistantThread.userId, userId)))
    .orderBy(asc(assistantMessage.threadId), asc(assistantMessage.position));
  for (const { threadId, message } of rows) {
    if (message.role === "tool") continue;
    const text = messageText(message);
    if (text) texts.set(threadId, `${texts.get(threadId) ?? ""} ${text}`.trim());
  }
  return texts;
}

export async function exportAssistantThreads(
  userId: string,
): Promise<{ thread: AssistantThread; messages: UIMessage[] }[]> {
  const threads = await db
    .select()
    .from(assistantThread)
    .where(eq(assistantThread.userId, userId))
    .orderBy(asc(assistantThread.createdAt));
  return Promise.all(
    threads.map(async (thread) => ({
      thread,
      messages: modelMessagesToUIMessages(await loadThread(thread.id)),
    })),
  );
}
