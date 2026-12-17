import { isToolUIPart, type UIMessage } from "ai";

export function approvalsAnswered({ messages }: { messages: UIMessage[] }): boolean {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return false;
  const stepStart = last.parts.findLastIndex((part) => part.type === "step-start");
  const calls = last.parts.slice(stepStart + 1).filter(isToolUIPart);
  return (
    calls.some((part) => part.state === "approval-responded") &&
    calls.every((part) => part.state !== "approval-requested" && part.state !== "input-streaming")
  );
}
