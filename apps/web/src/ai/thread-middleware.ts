import "server-only";
import type { ChatMiddleware, ChatMiddlewareContext, ModelMessage } from "@tanstack/ai";
import type { MessageStore } from "@tanstack/ai-persistence";

import { getLlm } from "@/services/llm";

import { generateText } from "./generate";
import type { AnswerClaim } from "./run-store";
import {
  type AssistantThread,
  markAnswered,
  messageText,
  threadTitle,
  titleUntitledThread,
  updateThread,
} from "./threads";
import { STOPPED_METADATA_KEY } from "./turn";

const TITLE_INSTRUCTIONS =
  "Write a title of at most six words naming what the user is trying to do. No quotes, no trailing punctuation, no prefix like 'Title:'.";
const TITLE_SOURCE_MAX = 2000;

export function claimedOnce(threadId: string, claim: AnswerClaim): ChatMiddleware {
  let ran = false;
  const release = async () => {
    if (!ran) await claim.release();
  };
  return {
    name: "metis:claimed-once",
    async onBeforeToolCall() {
      if (ran) return;
      ran = true;
      await markAnswered(threadId);
    },
    onAbort: release,
    onError: release,
  };
}

function unfinished(ctx: ChatMiddlewareContext): ModelMessage[] {
  const messages = [...ctx.messages];
  const isAnswering = ctx.phase === "modelStream" || ctx.phase === "afterModel";
  const text = isAnswering ? ctx.accumulatedContent : "";
  if (text && messages.at(-1)?.role !== "assistant") {
    messages.push({
      role: "assistant",
      content: text,
      ...(ctx.currentMessageId ? { id: ctx.currentMessageId } : {}),
    });
  }
  const last = messages.findLastIndex((message) => message.role === "assistant");
  const asked = messages.findLastIndex((message) => message.role === "user");
  if (last <= asked) return messages;
  return messages.map((message, index) =>
    index === last
      ? { ...message, metadata: { ...message.metadata, [STOPPED_METADATA_KEY]: true } }
      : message,
  );
}

function turnsIn(messages: readonly ModelMessage[]): number {
  return messages.filter((message) => message.role === "user").length;
}

export function keepUnfinishedTurn(threadId: string, store: MessageStore): ChatMiddleware {
  const save = async (ctx: ChatMiddlewareContext) => {
    if (ctx.phase === "init") return;
    const stored = await store.loadThread(threadId);
    if (turnsIn(stored) > turnsIn(ctx.messages)) return;
    await store.saveThread(threadId, unfinished(ctx));
  };
  return { name: "metis:unfinished-turn", onAbort: save, onError: save };
}

export function threadActivity(threadId: string): ChatMiddleware {
  const touch = () => updateThread(threadId, { updatedAt: new Date() });
  return {
    name: "metis:thread-activity",
    onStart: () => updateThread(threadId, { updatedAt: new Date(), archived: false }),
    onFinish: touch,
    onAbort: touch,
    onError: touch,
  };
}

function cleanTitle(answer: string): string {
  const line = answer.trim().split("\n")[0] ?? "";
  return threadTitle(line.replace(/^["'`]+|["'`]+$/g, ""));
}

async function nameThread(threadId: string, messages: readonly ModelMessage[]) {
  const first = messages.find((message) => message.role === "user");
  const prompt = first ? messageText(first).slice(0, TITLE_SOURCE_MAX) : "";
  if (!prompt) return;
  const { text } = await generateText({
    adapter: getLlm().summary,
    feature: "thread-title",
    instructions: TITLE_INSTRUCTIONS,
    prompt,
  });
  const title = cleanTitle(text);
  if (title) await titleUntitledThread(threadId, title);
}

export function threadTitles(thread: AssistantThread): ChatMiddleware {
  return {
    name: "metis:thread-titles",
    onStart(ctx) {
      if (thread.title) return;
      ctx.defer(
        nameThread(thread.id, ctx.messages).catch((err: unknown) => {
          console.error("[assistant] could not title a thread:", err);
        }),
      );
    },
  };
}
