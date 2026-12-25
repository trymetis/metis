"use client";

import type { UIMessage } from "@tanstack/ai-react";
import { createChatUI } from "@tanstack/ai-react/ui";
import { CalendarDays, File, Mail, UserRound } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo } from "react";

import { hasReferences } from "@/ai/references";
import { TOOL_KEYS } from "@/ai/roster/keys";
import {
  THINKING_METADATA_KEY,
  TURN_METADATA_KEY,
  turnEnvelopeSchema,
  withoutTurnText,
} from "@/ai/turn";

import { Message, MessageContent, MessageResponse } from "../ai-elements/message";
import { AgentThinking } from "./agent-thinking";
import {
  isInternalTool,
  ranTooEarly,
  type ToolCallView,
  toolCallView,
  ToolRow,
} from "./agent-tool-call";
import { ApprovalSlot } from "./approval-card";
import { ReferenceText } from "./references/reference-text";
import { type Step, StepList } from "./step-row";
import { AttachmentChips } from "./turn-attachments";
import type { AgentChat } from "./use-agent-chat";

const AgentChatContext = createContext<AgentChat | null>(null);

export function useAgentChatContext(): AgentChat {
  const agent = useContext(AgentChatContext);
  if (!agent) throw new Error("[agent] the chat UI rendered outside its provider");
  return agent;
}

type ChatMessage = AgentChat["messages"][number];

const MessageContext = createContext<{ message: UIMessage; isLast: boolean } | null>(null);

type Part = UIMessage["parts"][number];
type ThinkingPart = Extract<Part, { type: "thinking" }>;
type ToolCallPart = Extract<Part, { type: "tool-call" }>;
type ToolResultPart = Extract<Part, { type: "tool-result" }>;

function turnChips(data: unknown) {
  const envelope = turnEnvelopeSchema.safeParse(data).data;
  if (envelope?.kind === "mail" && envelope.emails.length > 0) {
    return {
      icon: Mail,
      chips: envelope.emails.map((e) => ({
        id: e.id,
        title: e.subject,
        subtitle: e.from,
      })),
    };
  }
  if (envelope?.kind === "calendar" && envelope.events.length > 0) {
    return {
      icon: CalendarDays,
      chips: envelope.events.map((e) => ({
        id: e.id,
        title: e.title,
        subtitle: e.calendarName,
      })),
    };
  }
  if (envelope?.kind === "drive" && envelope.files.length > 0) {
    return {
      icon: File,
      chips: envelope.files.map((f) => ({ id: f.id, title: f.name })),
    };
  }
  if (envelope?.kind === "contacts" && envelope.contacts.length > 0) {
    return {
      icon: UserRound,
      chips: envelope.contacts.map((c) => ({
        id: `${c.addressBookId}:${c.bookId}:${c.contactId}`,
        title: c.name || c.email || "Contact",
        subtitle: c.email ?? c.bookName,
      })),
    };
  }
  return null;
}

function useToolCallView() {
  const { answers, isBusy, isWaiting } = useAgentChatContext();
  const isLast = useContext(MessageContext)?.isLast ?? false;
  return (part: ToolCallPart, result: ToolResultPart | undefined): ToolCallView =>
    toolCallView(
      part,
      result,
      answers.get(part.id) ?? (isLast && isWaiting ? "held" : undefined),
      isLast && isBusy,
    );
}

function ToolSlot({ part, result }: { part: ToolCallPart; result?: ToolResultPart }) {
  return <ToolRow call={useToolCallView()(part, result)} />;
}

function TextSlot({ part }: { part: Extract<Part, { type: "text" }> }) {
  const role = useContext(MessageContext)?.message.role;
  if (role !== "user") return <MessageResponse>{part.content}</MessageResponse>;
  const text = withoutTurnText(part.content);
  return hasReferences(text) ? (
    <ReferenceText text={text} />
  ) : (
    <MessageResponse>{text}</MessageResponse>
  );
}

function thinkingTimes(messages: readonly ChatMessage[]): Map<Part, number> {
  const times = new Map<Part, number>();
  for (const message of messages) {
    const saved = message.metadata?.[THINKING_METADATA_KEY];
    if (!Array.isArray(saved)) continue;
    message.parts
      .filter((part) => part.type === "thinking")
      .forEach((part, index) => {
        const ms: unknown = saved[index];
        if (typeof ms === "number") times.set(part, ms);
      });
  }
  return times;
}

type StepPart = ThinkingPart | ToolCallPart;
type Block = { kind: "part"; part: Part; index: number } | { kind: "steps"; parts: StepPart[] };

function toBlocks(parts: readonly Part[]): Block[] {
  const blocks: Block[] = [];
  parts.forEach((part, index) => {
    if (part.type === "tool-result") return;
    if (part.type !== "tool-call" && part.type !== "thinking") {
      if (part.type !== "text" || part.content.trim()) blocks.push({ kind: "part", part, index });
      return;
    }
    if (part.type === "tool-call" ? isInternalTool(part.name) : !part.content.trim()) return;
    const previous = blocks.at(-1);
    if (previous?.kind === "steps") previous.parts.push(part);
    else blocks.push({ kind: "steps", parts: [part] });
  });
  return blocks;
}

function StepsBlock({ parts }: { parts: StepPart[] }) {
  const { messages, isBusy, isWaiting, notice, error } = useAgentChatContext();
  const { message, isLast } = useContext(MessageContext) ?? {};
  const view = useToolCallView();
  const times = useMemo(() => thinkingTimes(messages), [messages]);
  const turn = message?.parts ?? [];

  const steps = parts.flatMap((part): Step[] => {
    if (part.type === "thinking") {
      const durationMs = times.get(part);
      const isThinking = isBusy && isLast === true && turn.at(-1) === part;
      return [
        {
          key: `thinking-${turn.indexOf(part)}`,
          row: (
            <AgentThinking durationMs={durationMs} isThinking={isThinking} text={part.content} />
          ),
          isFailed: false,
          durationMs,
        },
      ];
    }
    const result = turn.find(
      (other): other is ToolResultPart =>
        other.type === "tool-result" && other.toolCallId === part.id,
    );
    const call = view(part, result);
    if (ranTooEarly(call)) return [];
    return [
      {
        key: part.id,
        row: <ChatUI.Part part={{ key: "toolCall", part, result }} />,
        isFailed: call.status === "error",
        durationMs: call.durationMs,
      },
    ];
  });
  if (steps.length === 0) return null;
  const isOpenTurn = isLast === true && (isBusy || isWaiting || !!notice || !!error);
  return <StepList isFinished={!isOpenTurn} steps={steps} />;
}

function mergeTurns(messages: readonly ChatMessage[]): ChatMessage[] {
  const turns: ChatMessage[] = [];
  for (const message of messages) {
    const previous = turns.at(-1);
    if (message.role === "assistant" && previous?.role === "assistant") {
      turns[turns.length - 1] = { ...previous, parts: [...previous.parts, ...message.parts] };
    } else {
      turns.push(message);
    }
  }
  return turns;
}

function MessageSlot({ message }: { message: UIMessage }) {
  const { messages } = useAgentChatContext();
  const last = messages.at(-1);
  const isLast =
    last?.role === "assistant"
      ? message.role === "assistant" && message.parts.at(-1) === last.parts.at(-1)
      : last?.id === message.id;
  const chips = message.role === "user" ? turnChips(message.metadata?.[TURN_METADATA_KEY]) : null;
  const scope = useMemo(() => ({ message, isLast }), [message, isLast]);
  return (
    <MessageContext.Provider value={scope}>
      <Message from={message.role}>
        <MessageContent>
          {toBlocks(message.parts).map((block, position) =>
            block.kind === "steps" ? (
              <StepsBlock key={`${message.id}-steps-${position}`} parts={block.parts} />
            ) : (
              <ChatUI.Part key={`${message.id}-${block.index}`} part={block.part} />
            ),
          )}
          {chips && (
            <AttachmentChips
              chips={chips.chips}
              className="mb-1.5"
              icon={chips.icon}
              variant="transcript"
            />
          )}
        </MessageContent>
      </Message>
    </MessageContext.Provider>
  );
}

function Nothing() {
  return null;
}

const ChatUI = createChatUI(
  {},
  {
    components: { layout: ({ Messages }) => <Messages />, message: MessageSlot },
    partsComponents: { text: TextSlot, fallback: Nothing },
    toolsComponents: Object.fromEntries(TOOL_KEYS.map((key) => [key, ToolSlot])),
    interruptsComponents: { generic: { fallback: ApprovalSlot } },
  },
);

export function AgentChatProvider({ agent, children }: { agent: AgentChat; children: ReactNode }) {
  return (
    <AgentChatContext.Provider value={agent}>
      <ChatUI.Provider chat={agent.chat}>{children}</ChatUI.Provider>
    </AgentChatContext.Provider>
  );
}

export function AgentMessages() {
  const { messages } = useAgentChatContext();
  return mergeTurns(messages).map((message) => (
    <ChatUI.Message key={message.id} message={message} />
  ));
}

export const AgentInterrupts = ChatUI.Interrupts;
export const AgentInterrupt = ChatUI.Interrupt;
