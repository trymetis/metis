"use client";

import { fetchServerSentEvents, useChat, type UIMessage } from "@tanstack/ai-react";
import type { Interrupt } from "@tanstack/ai/client";
import { useMemo, useRef, useState } from "react";

import { ALREADY_ANSWERED, decline } from "@/ai/approval";
import { isToolKey, toolEntry } from "@/ai/roster/keys";
import { ANSWERED_METADATA_KEY, STOPPED_METADATA_KEY, TURN_METADATA_KEY } from "@/ai/turn";
import { isRecord } from "@/lib/guards";

import { type AnswerState, isInternalTool } from "./agent-tool-call";

const CONTINUE = "Continue from where you stopped.";
const CHECK_AND_CONTINUE = `${CONTINUE} The last step may have finished, so check before you repeat it.`;
const SAVED_POLL_MS = 1000;
const SAVED_POLLS = 30;

export interface WaitingAnswers {
  runId: string;
  pending: Interrupt[];
}

export interface PendingApproval {
  id: string;
  toolCallId: string;
  name: string;
  input: unknown;
  position: number;
  total: number;
}

export interface SavedChat {
  messages: UIMessage[];
  answering: boolean;
}

interface CaughtUp {
  messages: readonly UIMessage[];
  isUnsure: boolean;
}

export type TurnNotice = "stopped" | "expired" | "outdated";

async function chatFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  if (response.ok) return response;
  const body: unknown = await response.json().catch(() => null);
  const message = isRecord(body) && typeof body.error === "string" ? body.error : null;
  throw new Error(message ?? `The assistant answered with status ${response.status}.`);
}

function bindingOf(metadata: Readonly<Record<string, unknown>> | undefined) {
  const binding = metadata?.["tanstack:interruptBinding"];
  return isRecord(binding) && typeof binding.toolCallId === "string"
    ? { toolCallId: binding.toolCallId, input: binding.originalArgs }
    : null;
}

function resultIds(messages: readonly UIMessage[]): Set<string> {
  return new Set(
    messages.flatMap((message) =>
      message.parts.flatMap((part) => (part.type === "tool-result" ? [part.toolCallId] : [])),
    ),
  );
}

function openCalls(messages: readonly UIMessage[]) {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return [];
  const answered = resultIds(messages);
  return last.parts.flatMap((part) =>
    part.type === "tool-call" && !answered.has(part.id) && part.output === undefined ? [part] : [],
  );
}

function isFinished(messages: readonly UIMessage[]): boolean {
  const last = messages.at(-1);
  return (
    last?.role === "assistant" &&
    last.metadata?.[STOPPED_METADATA_KEY] !== true &&
    openCalls(messages).length === 0
  );
}

function needsApproval(name: string): boolean {
  return isToolKey(name) && toolEntry(name).sensitive;
}

export function useAgentChat(options: {
  api: string;
  body: Record<string, unknown>;
  threadId: string;
  logTag: string;
  initialMessages?: UIMessage[];
  waiting?: WaitingAnswers | null;
  isAnsweringElsewhere?: boolean;
  onFinish?: () => void;
  loadSaved?: () => Promise<SavedChat>;
}) {
  const { api, body, threadId, logTag, waiting, onFinish } = options;
  const connection = useMemo(() => fetchServerSentEvents(api, { fetchClient: chatFetch }), [api]);
  const [wasStopped, setStopped] = useState(false);
  const [decisions, setDecisions] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [interruptedIds, setInterrupted] = useState<ReadonlySet<string>>(new Set());
  const [isSyncing, setSyncing] = useState(false);
  const catchingUp = useRef<Promise<CaughtUp> | null>(null);
  const [isElsewhere, setElsewhere] = useState(options.isAnsweringElsewhere === true);
  const chat = useChat({
    connection,
    forwardedProps: body,
    threadId,
    initialMessages: options.initialMessages,
    ...(waiting
      ? {
          initialResumeSnapshot: {
            resumeState: { threadId, runId: waiting.runId },
            pendingInterrupts: waiting.pending,
          },
        }
      : {}),
    onError: (err) => console.error(`${logTag} chat error:`, err),
    onFinish: () => onFinish?.(),
  });
  const { messages, status, error, interrupts, isLoading, resuming } = chat;
  const isBusy = isLoading || resuming || isSyncing;

  const asked = interrupts.flatMap((interrupt) => {
    const binding = bindingOf(interrupt.metadata);
    const name = interrupt.metadata?.toolName;
    return binding && typeof name === "string" ? [{ interrupt, name, ...binding }] : [];
  });
  const next = isBusy ? undefined : asked.find(({ interrupt }) => interrupt.status === "pending");
  const approval: PendingApproval | null = next
    ? {
        id: next.interrupt.id,
        toolCallId: next.toolCallId,
        name: next.name,
        input: next.input,
        position: asked.filter(({ interrupt }) => interrupt.status !== "pending").length + 1,
        total: asked.length,
      }
    : null;

  const open = openCalls(messages);
  const isRefused = chat.interruptErrors.length > 0;
  const isWaiting = !isRefused && asked.length > 0;
  const wasAnswered = isElsewhere || messages.at(-1)?.metadata?.[ANSWERED_METADATA_KEY] === true;
  const cutOff =
    !isBusy &&
    !isWaiting &&
    (wasAnswered || open.every((part) => !needsApproval(part.name) || decisions.has(part.id)))
      ? open.filter(
          (part) =>
            decisions.get(part.id) !== false &&
            part.state !== "awaiting-input" &&
            part.state !== "input-streaming",
        )
      : [];
  const last = messages.at(-1);
  const isIdle = messages.length > 0 && !isBusy && !isWaiting && !error && !isElsewhere;
  let notice: TurnNotice | null = null;
  if (error?.message === ALREADY_ANSWERED) notice = "outdated";
  else if (isIdle && open.length > 0) {
    notice = wasStopped || cutOff.length > 0 ? "stopped" : "expired";
  } else if (
    isIdle &&
    (wasStopped || last?.role === "user" || last?.metadata?.[STOPPED_METADATA_KEY] === true)
  ) {
    notice = "stopped";
  }

  const answers = new Map<string, AnswerState>();
  for (const id of interruptedIds) answers.set(id, "interrupted");
  for (const { id } of cutOff) answers.set(id, "interrupted");
  if (!isRefused) {
    for (const { interrupt, toolCallId } of asked) {
      answers.set(toolCallId, interrupt.status === "pending" ? "asking" : "answered");
    }
  }

  async function savedChat(): Promise<UIMessage[] | null> {
    const { loadSaved } = options;
    if (!loadSaved) return null;
    setSyncing(true);
    try {
      for (let poll = 0; poll < SAVED_POLLS; poll++) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each poll waits for the stopped turn to finish on the server
        const saved = await loadSaved();
        if (!saved.answering) return saved.messages;
        // oxlint-disable-next-line eslint/no-await-in-loop -- each poll waits for the stopped turn to finish on the server
        await new Promise((resolve) => setTimeout(resolve, SAVED_POLL_MS));
      }
    } catch (err) {
      console.error(`${logTag} could not load the saved chat:`, err);
    } finally {
      setSyncing(false);
    }
    return null;
  }

  async function loadCaughtUp(): Promise<CaughtUp> {
    const saved = await savedChat();
    setElsewhere(false);
    if (saved) chat.setMessages(saved);
    const known = saved ?? messages;
    const stillOpen = new Set(openCalls(known).map((part) => part.id));
    const unresolved = cutOff.filter((part) => stillOpen.has(part.id)).map((part) => part.id);
    if (unresolved.length > 0) setInterrupted((before) => new Set([...before, ...unresolved]));
    return { messages: known, isUnsure: unresolved.length > 0 };
  }

  function catchUp(): Promise<CaughtUp> {
    if (catchingUp.current) return catchingUp.current;
    if (cutOff.length === 0 && !isElsewhere) return Promise.resolve({ messages, isUnsure: false });
    catchingUp.current = loadCaughtUp().finally(() => {
      catchingUp.current = null;
    });
    return catchingUp.current;
  }

  async function send(text: string, turn: object) {
    await catchUp();
    await deliver(text, turn);
  }

  async function deliver(text: string, turn: object) {
    setStopped(false);
    if (chat.hasPendingInterrupts) chat.stop();
    await chat.sendMessage({ content: text, metadata: { [TURN_METADATA_KEY]: turn } });
  }

  function answerApproval(approved: boolean, reason?: string) {
    if (!next || next.interrupt.kind !== "generic") return;
    const { toolCallId } = next;
    setDecisions((before) => new Map(before).set(toolCallId, approved));
    next.interrupt.resolveInterrupt(
      approved ? { approved: true } : { approved: false, payload: decline(reason) },
    );
  }

  function stop() {
    setStopped(true);
    chat.stop();
  }

  function clear() {
    setStopped(false);
    chat.stop();
    chat.clear();
  }

  async function retry(turn: object) {
    if (isBusy) return;
    const known = await catchUp();
    if (cutOff.length > 0 && isFinished(known.messages)) {
      setStopped(false);
      return;
    }
    if (known.isUnsure) {
      await deliver(CHECK_AND_CONTINUE, turn);
      return;
    }
    const lastAsked = known.messages.findLastIndex((message) => message.role === "user");
    const parts = known.messages.slice(lastAsked + 1).flatMap((message) => message.parts);
    const searches = new Set(
      parts.flatMap((part) =>
        part.type === "tool-call" && isInternalTool(part.name) ? [part.id] : [],
      ),
    );
    const hasFinishedWork = parts.some(
      (part) => part.type === "tool-result" && !searches.has(part.toolCallId),
    );
    if (hasFinishedWork) await deliver(CONTINUE, turn);
    else {
      setStopped(false);
      if (chat.hasPendingInterrupts) chat.stop();
      await chat.reload();
    }
  }

  return {
    chat,
    messages,
    status,
    error,
    isBusy,
    isWaiting,
    approval,
    notice,
    answers,
    send,
    answerApproval,
    stop,
    clear,
    retry,
  };
}

export type AgentChat = ReturnType<typeof useAgentChat>;
