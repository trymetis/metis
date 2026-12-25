import "server-only";
import {
  chat,
  type ChatMiddleware,
  convertMessagesToModelMessages,
  EventType,
  type ModelMessage,
  type RunAgentResumeItem,
  type StreamChunk,
  type SystemPrompt,
  type UIMessage,
} from "@tanstack/ai";
import { withPersistence } from "@tanstack/ai-persistence";
import { inArray } from "drizzle-orm";

import type { CalendarSession } from "@/calendar/session";
import type { AddressBookSession } from "@/contacts/session";
import { db } from "@/db";
import { mailboxLabel } from "@/db/schema";
import type { DriveSession } from "@/drive/session";
import { type MailSession, mailboxIds } from "@/mail/session";
import { getLlm } from "@/services/llm";
import type { WorkspaceRole } from "@/types/workspace";

import { calendarAgent } from "./agents/calendar-agent";
import { contactsAgent } from "./agents/contacts-agent";
import type { AgentDefinition } from "./agents/define";
import { driveAgent } from "./agents/drive-agent";
import { mailboxAgent } from "./agents/mailbox-agent";
import { workspaceAgent } from "./agents/workspace-agent";
import { ALREADY_ANSWERED } from "./approval";
import {
  calendarAccountScope,
  contactsViewScope,
  driveViewScope,
  mailboxLabelDirectory,
  mailboxScope,
} from "./chat-context";
import { referenceLegend } from "./reference-legend";
import { WORKSPACE_REFERENCE_TYPES } from "./references";
import { assistantPersistence, claimAnswers, dismissPending } from "./run-store";
import { type AgentScope, panelScope, workspaceCtxReferenceScope, workspaceScope } from "./scope";
import { sortedTools, stepBudget, withinStepBudget } from "./step-budget";
import { mapStreamError } from "./stream-error";
import { thinkingTimes, type ThinkingTimes } from "./thinking-times";
import { claimedOnce, keepUnfinishedTurn, threadActivity, threadTitles } from "./thread-middleware";
import { type AssistantThread, loadThread, threadStore } from "./threads";
import { meterRun, type RunMeter } from "./token-usage";
import { turnEnvelopes } from "./turn-envelope";
import { recordAiUsage } from "./usage";
import type { AiUsageFeature } from "./usage-features";

export type ChatStream = AsyncIterable<StreamChunk>;

export interface ChatTurn {
  messages: (UIMessage | ModelMessage)[];
  threadId: string;
  runId: string;
  parentRunId?: string;
  resume?: RunAgentResumeItem[];
  abortController?: AbortController;
}

interface ChatRun {
  agent: AgentDefinition;
  scope: AgentScope;
  context: string[];
  feature: AiUsageFeature;
  owner: { userId: string; workspaceId: string };
  turn: ChatTurn;
  times?: ThinkingTimes;
  middleware?: ChatMiddleware[];
}

function errorChunk(message: string): StreamChunk {
  return { type: EventType.RUN_ERROR, message, timestamp: Date.now() };
}

async function* readable(stream: ChatStream): ChatStream {
  try {
    for await (const chunk of stream) {
      if (chunk.type !== EventType.RUN_ERROR) {
        yield chunk;
        continue;
      }
      const { rawEvent: _raw, message, code, ...rest } = chunk;
      const unanswerable = code === "unknown-interrupt" || code === "conflict" || code === "stale";
      yield {
        ...rest,
        ...(code ? { code } : {}),
        message: unanswerable
          ? ALREADY_ANSWERED
          : mapStreamError(
              Object.assign(new Error(message), { status: chunk.metadata?.tanstack?.status }),
            ),
      };
    }
  } catch (err) {
    yield errorChunk(mapStreamError(err));
  }
}

function runChat(run: ChatRun): ChatStream {
  const { agent, scope, owner, turn } = run;
  const adapter = getLlm().chat;
  const meter: RunMeter = { calls: 0 };
  const record = () => {
    if (meter.calls === 0) return;
    recordAiUsage({
      ...owner,
      feature: run.feature,
      model: adapter.model,
      usage: meter.usage,
      steps: meter.calls,
      finishReason: meter.finishReason,
      runId: turn.runId,
    });
  };
  const systemPrompts: SystemPrompt[] = [
    agent.instructions(),
    ...run.context.map((text) => `\n${text}`),
  ];
  const middleware: ChatMiddleware[] = [
    (run.times ?? thinkingTimes()).middleware,
    ...(run.middleware ?? []),
    turnEnvelopes,
    stepBudget,
    sortedTools,
    meterRun(meter, record),
  ];
  return readable(
    chat({
      adapter,
      messages: turn.messages,
      threadId: turn.threadId,
      runId: turn.runId,
      ...(turn.parentRunId ? { parentRunId: turn.parentRunId } : {}),
      ...(turn.resume?.length ? { resume: turn.resume } : {}),
      systemPrompts,
      tools: agent.tools(scope),
      lazyToolsConfig: { catalog: "search" },
      context: scope,
      agentLoopStrategy: withinStepBudget,
      middleware,
      ...(turn.abortController ? { abortController: turn.abortController } : {}),
      debug: false,
    }),
  );
}

export async function streamMailboxChat(
  session: MailSession,
  headers: Headers,
  turn: ChatTurn,
): Promise<ChatStream | null> {
  const scope = await panelScope({ kind: "mailbox", session }, headers);
  if (!scope) return null;
  const customLabels = await db
    .selectDistinct({ key: mailboxLabel.key, name: mailboxLabel.name })
    .from(mailboxLabel)
    .where(inArray(mailboxLabel.mailboxId, mailboxIds(session)));
  return runChat({
    agent: mailboxAgent,
    scope,
    context: [mailboxScope(session), mailboxLabelDirectory(customLabels)],
    feature: "mailbox-chat",
    owner: { userId: session.userId, workspaceId: session.workspaceId },
    turn,
  });
}

export async function streamCalendarChat(
  session: CalendarSession,
  headers: Headers,
  turn: ChatTurn,
): Promise<ChatStream | null> {
  const scope = await panelScope({ kind: "calendar", session }, headers);
  if (!scope) return null;
  return runChat({
    agent: calendarAgent,
    scope,
    context: [calendarAccountScope(session)],
    feature: "calendar-chat",
    owner: { userId: session.userId, workspaceId: session.workspaceId },
    turn,
  });
}

export async function streamContactsChat(
  session: AddressBookSession,
  headers: Headers,
  turn: ChatTurn,
): Promise<ChatStream | null> {
  const scope = await panelScope({ kind: "contacts", session }, headers);
  if (!scope) return null;
  return runChat({
    agent: contactsAgent,
    scope,
    context: [contactsViewScope(session)],
    feature: "contacts-chat",
    owner: { userId: session.userId, workspaceId: session.workspaceId },
    turn,
  });
}

export async function streamDriveChat(
  session: DriveSession,
  headers: Headers,
  turn: ChatTurn,
): Promise<ChatStream | null> {
  const scope = await panelScope({ kind: "drive", session }, headers);
  if (!scope) return null;
  return runChat({
    agent: driveAgent,
    scope,
    context: [driveViewScope(session)],
    feature: "drive-chat",
    owner: { userId: session.userId, workspaceId: session.workspaceId },
    turn,
  });
}

export async function streamWorkspaceChat(
  session: { userId: string; workspaceId: string; workspaceRole: WorkspaceRole },
  headers: Headers,
  thread: AssistantThread,
  turn: ChatTurn,
): Promise<ChatStream | null> {
  const scope = await workspaceScope(session, headers);
  if (!scope) return null;

  const threadId = thread.id;
  const answers = turn.resume?.length ? turn.resume : null;
  const claim = answers ? await claimAnswers(threadId, turn.parentRunId ?? "") : null;
  if (answers && !claim) return readable(alreadyAnswered());
  if (!answers) await dismissPending(threadId);

  const history =
    turn.messages.length > 0
      ? convertMessagesToModelMessages(turn.messages)
      : await loadThread(threadId);
  const legend = await referenceLegend(
    workspaceCtxReferenceScope(scope.ws, WORKSPACE_REFERENCE_TYPES),
    history,
  );

  const times = thinkingTimes();
  const store = threadStore(times);
  return runChat({
    agent: workspaceAgent,
    scope,
    context: legend ? [legend] : [],
    feature: "workspace-chat",
    owner: { userId: session.userId, workspaceId: session.workspaceId },
    turn: { ...turn, threadId },
    times,
    middleware: [
      ...(claim ? [claimedOnce(threadId, claim)] : []),
      keepUnfinishedTurn(threadId, store),
      withPersistence(assistantPersistence(threadId, store), { tenantId: thread.workspaceId }),
      threadActivity(threadId),
      threadTitles(thread),
    ],
  });
}

async function* alreadyAnswered(): ChatStream {
  yield { type: EventType.RUN_ERROR, message: "", code: "conflict", timestamp: Date.now() };
}
