import "server-only";
import { type ChatMiddleware, EventType, type ModelMessage } from "@tanstack/ai";

import { THINKING_METADATA_KEY } from "./turn";

export interface ThinkingTimes {
  middleware: ChatMiddleware;
  stamp: (messages: readonly ModelMessage[]) => ModelMessage[];
}

export function thinkingTimes(): ThinkingTimes {
  const saved = new Map<string, number[]>();
  let started: number | null = null;
  let measured: number[] = [];

  return {
    middleware: {
      name: "metis:thinking-times",
      onIteration() {
        started = null;
        measured = [];
      },
      onChunk(_ctx, chunk) {
        switch (chunk.type) {
          case EventType.REASONING_MESSAGE_START:
            started = performance.now();
            return;
          case EventType.REASONING_MESSAGE_END: {
            if (started === null) return;
            measured = [...measured, Math.round(performance.now() - started)];
            started = null;
            const { messageId, timestamp } = chunk;
            return [
              {
                type: EventType.REASONING_MESSAGE_CONTENT,
                messageId,
                delta: "",
                timestamp,
                metadata: { [THINKING_METADATA_KEY]: measured },
              },
              chunk,
            ];
          }
          case EventType.TEXT_MESSAGE_START:
            if (measured.length > 0) saved.set(chunk.messageId, measured);
            return;
          case EventType.TOOL_CALL_START:
            if (measured.length > 0) saved.set(chunk.toolCallId, measured);
            return;
          default:
            return;
        }
      },
    },
    stamp: (messages) =>
      messages.map((message) => {
        const ids = [message.id ?? "", ...(message.toolCalls ?? []).map((call) => call.id)];
        const times = ids.map((id) => saved.get(id)).find((ms) => ms !== undefined);
        return times
          ? { ...message, metadata: { ...message.metadata, [THINKING_METADATA_KEY]: times } }
          : message;
      }),
  };
}
