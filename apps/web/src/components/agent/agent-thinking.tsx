"use client";

import { Brain } from "lucide-react";

import { MessageResponse } from "../ai-elements/message";
import { StepRow } from "./step-row";

const MARKDOWN_MARKS = /\*\*|__|`|^#+\s+/g;

function lineOf(text: string, isThinking: boolean): string {
  const lines = text
    .split("\n")
    .map((line) => line.replace(MARKDOWN_MARKS, "").trim())
    .filter(Boolean);
  return (isThinking ? lines.at(-1) : lines.join(" ").slice(0, 400)) ?? "";
}

export function AgentThinking({
  text,
  isThinking,
  durationMs,
}: {
  text: string;
  isThinking: boolean;
  durationMs?: number;
}) {
  return (
    <StepRow
      durationMs={durationMs}
      hint={isThinking ? "Thinking" : "Thought"}
      icon={Brain}
      isRunning={isThinking}
      text={lineOf(text, isThinking)}
    >
      <div className="max-h-72 overflow-auto px-2.5 py-2 text-muted-foreground select-text">
        <MessageResponse className="text-[13px]">{text.trim()}</MessageResponse>
      </div>
    </StepRow>
  );
}
