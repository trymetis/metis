import { setTimeout as sleep } from "node:timers/promises";

import {
  APPROVAL_BATCH_CHAT,
  APPROVAL_CHAT,
  CALENDAR_CHAT,
  CONTACTS_CHAT,
  DRIVE_CHAT,
  MAIL_CHAT,
  REFERENCE_CHAT,
  VIEWER_TIME_ZONE,
  WORKSPACE_CHATS,
} from "@metis/e2e/lib/llm-scenarios";
import { ChatClient, fetchServerSentEvents } from "@tanstack/ai-client";
import { z } from "zod";

import { decline } from "../../../../src/ai/approval";
import { chatResponse, readChatRequest } from "../../../../src/ai/chat-request";
import {
  type ChatStream,
  type ChatTurn,
  streamCalendarChat,
  streamContactsChat,
  streamDriveChat,
  streamMailboxChat,
  streamWorkspaceChat,
} from "../../../../src/ai/chat-streams";
import { suggestReferences, workspaceReferenceScope } from "../../../../src/ai/reference-directory";
import { serializeReference, WORKSPACE_REFERENCE_TYPES } from "../../../../src/ai/references";
import { createAssistantThread, findThread } from "../../../../src/ai/threads";
import { toAgentEmail, TURN_METADATA_KEY } from "../../../../src/ai/turn";
import { viewRange } from "../../../../src/calendar/layout";
import { getCalendarSession } from "../../../../src/calendar/session";
import { getAddressBookSession } from "../../../../src/contacts/session";
import { driveName } from "../../../../src/drive/name";
import { getDriveSession } from "../../../../src/drive/session";
import type { RecordSession } from "../session";
import { removeApprovalFolders } from "./approval-folder";
import { findEmail, loadWorld, type StepContext } from "./context";

type Answer = (turn: ChatTurn) => Promise<ChatStream | null>;

const CHAT_URL = "http://chat.recorder/";
const TITLE_TIMEOUT_MS = 30_000;
const TITLE_POLL_MS = 500;

function openChat(threadId: string, what: string, answer: Answer) {
  const fetchClient = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = await readChatRequest(new Request(input, init), z.object({}));
    if (request instanceof Response) return request;
    const stream = await answer(request.turn);
    if (!stream) throw new Error(`AI is turned off for the ${what}`);
    return chatResponse(stream, request.turn);
  };
  return new ChatClient({
    threadId,
    connection: fetchServerSentEvents(CHAT_URL, { fetchClient }),
  });
}

type Chat = ReturnType<typeof openChat>;

function describeReply(chat: Chat): string {
  return (chat.getMessages().at(-1)?.parts ?? [])
    .map((part) => {
      if (part.type === "text") return `text: ${part.content}`;
      if (part.type === "tool-call") return `${part.name} (${part.state})`;
      return part.type;
    })
    .join(" | ");
}

async function settled(chat: Chat, name: string, answered?: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<undefined>();
  const check = () => {
    const { status, error, interruptState } = chat.getSnapshot();
    if (error) reject(new Error(`${name}: ${error.message}`));
    else if (
      status === "ready" &&
      !interruptState.resuming &&
      chat.getMessages().at(-1)?.id !== answered
    ) {
      resolve(undefined);
    }
  };
  const unsubscribe = chat.subscribeSnapshot(check);
  check();
  try {
    await promise;
  } finally {
    unsubscribe();
  }
}

async function say(
  chat: Chat,
  name: string,
  text: string,
  turn: Record<string, unknown>,
): Promise<void> {
  if (chat.getSnapshot().interruptState.hasPendingInterrupts) {
    throw new Error(`${name}: the turn before waits for an answer: ${describeReply(chat)}`);
  }
  await chat.sendMessage({
    content: text,
    metadata: {
      [TURN_METADATA_KEY]: {
        sentAt: new Date().toISOString(),
        timeZone: VIEWER_TIME_ZONE,
        ...turn,
      },
    },
  });
  await settled(chat, name);
  if (chat.getMessages().at(-1)?.role !== "assistant") throw new Error(`${name}: no reply`);
}

async function converse(
  name: string,
  turns: readonly string[],
  turnData: (index: number) => Record<string, unknown>,
  chat: Chat,
): Promise<void> {
  for (const [index, text] of turns.entries()) {
    await say(chat, `${name} turn ${index + 1}`, text, turnData(index));
    console.log(`[record] ${name} turn ${index + 1}/${turns.length}`);
  }
}

async function mailboxChat(ctx: StepContext): Promise<void> {
  const { mail, headers } = ctx.session;
  const attached = toAgentEmail(findEmail(await loadWorld(ctx), MAIL_CHAT.attachedSubject));
  await converse(
    "chat:mailbox",
    MAIL_CHAT.turns,
    (index) => ({
      kind: "mail",
      folder: MAIL_CHAT.folder,
      emails: index === 0 ? [attached] : [],
    }),
    openChat(crypto.randomUUID(), "mailbox", (turn) => streamMailboxChat(mail, headers, turn)),
  );
}

async function calendarChat(session: RecordSession): Promise<void> {
  const { headers, enrollment } = session;
  const calendar = await getCalendarSession(
    headers,
    enrollment.workspaceSlug,
    enrollment.calendarSlug,
  );
  if (!calendar) {
    throw new Error(`calendar ${enrollment.calendarSlug} not reachable`);
  }
  const range = viewRange(CALENDAR_CHAT.view, new Date(CALENDAR_CHAT.date));
  await converse(
    "chat:calendar",
    CALENDAR_CHAT.turns,
    () => ({
      kind: "calendar",
      view: CALENDAR_CHAT.view,
      visibleRange: {
        start: range.start.toISOString(),
        end: range.end.toISOString(),
      },
      events: [],
    }),
    openChat(crypto.randomUUID(), "calendar", (turn) =>
      streamCalendarChat(calendar, headers, turn),
    ),
  );
}

async function driveChat(session: RecordSession, kind: string): Promise<void> {
  const { headers, enrollment } = session;
  const driveSlug = enrollment.driveSlugs[kind];
  if (!driveSlug) throw new Error(`no ${kind} drive enrolled`);
  const drive = await getDriveSession(headers, enrollment.workspaceSlug, driveSlug);
  if (!drive) throw new Error(`drive ${kind} (${driveSlug}) not reachable`);
  const current = drive.drives.find((d) => d.driveSlug === driveSlug);
  const root = current ? driveName(current, drive.drives) : "Drive";
  await converse(
    `chat:drive:${kind}`,
    kind === DRIVE_CHAT.conversationDrive ? DRIVE_CHAT.turns : DRIVE_CHAT.turns.slice(0, 1),
    () => ({ kind: "drive", folderPath: [root], files: [] }),
    openChat(crypto.randomUUID(), `${kind} drive`, (turn) => streamDriveChat(drive, headers, turn)),
  );
}

async function contactsChat(session: RecordSession): Promise<void> {
  const { headers, enrollment } = session;
  const book = await getAddressBookSession(headers, enrollment.workspaceSlug, "all");
  if (!book) throw new Error("no address book enrolled");
  await converse(
    "chat:contacts",
    CONTACTS_CHAT.turns,
    () => ({ kind: "contacts", contacts: [] }),
    openChat(crypto.randomUUID(), "address book", (turn) =>
      streamContactsChat(book, headers, turn),
    ),
  );
}

async function referenceText(session: RecordSession): Promise<string> {
  const scope = await workspaceReferenceScope(session.appUser, WORKSPACE_REFERENCE_TYPES);
  const tokens = await Promise.all(
    REFERENCE_CHAT.picks.map(async (pick) => {
      const groups = await suggestReferences(scope, pick.query, 8);
      const found = groups
        .flatMap((group) => group.items)
        .find((item) => item.type === pick.type && item.label === pick.label);
      if (!found) throw new Error(`no ${pick.type} reference "${pick.label}" for "${pick.query}"`);
      return serializeReference(found);
    }),
  );
  return `${tokens.join(" ")} ${REFERENCE_CHAT.question}`;
}

async function assistantChat(session: RecordSession, name: string, firstTurn: string) {
  const { appUser, headers } = session;
  const { userId, workspaceId, workspaceRole } = appUser;
  const owner = { userId, workspaceId };
  const { id: threadId } = await createAssistantThread(owner, firstTurn);
  const chat = openChat(threadId, "workspace", async (turn) => {
    const thread = await findThread(threadId, owner);
    if (typeof thread === "string") throw new Error(`${name}: the thread is ${thread}`);
    return streamWorkspaceChat({ ...owner, workspaceRole }, headers, thread, turn);
  });
  const titled = async () => {
    const deadline = Date.now() + TITLE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const thread = await findThread(threadId, owner);
      if (typeof thread !== "string" && thread.title) return;
      await sleep(TITLE_POLL_MS);
    }
    console.log(`[record] ${name}: no thread title after ${TITLE_TIMEOUT_MS / 1000}s`);
  };
  return { chat, titled };
}

async function workspaceChat(
  session: RecordSession,
  name: string,
  turns: readonly string[],
): Promise<void> {
  const id = `chat:workspace:${name}`;
  const { chat, titled } = await assistantChat(session, id, turns[0] ?? "");
  await converse(id, turns, () => ({ kind: "workspace" }), chat);
  await titled();
}

const askedSchema = z.object({
  "tanstack:interruptBinding": z.object({ originalArgs: z.object({ name: z.string() }) }),
});

function askedFolders(chat: Chat) {
  return chat.getSnapshot().interruptState.interrupts.flatMap((interrupt) => {
    const asked = askedSchema.safeParse(interrupt.metadata).data;
    return interrupt.kind === "generic" && asked
      ? [{ interrupt, folder: asked["tanstack:interruptBinding"].originalArgs.name }]
      : [];
  });
}

async function approvalChat(
  session: RecordSession,
  name: string,
  turn: string,
  answers: Readonly<Record<string, { approved: boolean; reason?: string }>>,
): Promise<void> {
  const id = `chat:workspace:${name}`;
  let failure: unknown;
  try {
    const { chat, titled } = await assistantChat(session, id, turn);
    await say(chat, id, turn, { kind: "workspace" });
    const asked = askedFolders(chat);
    const expected = Object.keys(answers);
    if (asked.map(({ folder }) => folder).join("\n") !== expected.join("\n")) {
      throw new Error(
        `the folders waiting for approval are not ${expected.join(", ")}; the reply was: ${describeReply(chat)}`,
      );
    }
    const answered = chat.getMessages().at(-1)?.id;
    for (const { interrupt, folder } of asked) {
      const answer = answers[folder];
      interrupt.resolveInterrupt(
        answer?.approved
          ? { approved: true }
          : { approved: false, payload: decline(answer?.reason) },
      );
    }
    await settled(chat, `${id} continued`, answered);
    console.log(`[record] ${id} answered and continued`);
    await titled();
  } catch (err) {
    failure = err;
  }
  try {
    const removed = await removeApprovalFolders(session);
    console.log(`[record] removed ${removed} approval folder(s)`);
  } catch (err) {
    failure ??= err;
  }
  if (failure !== undefined) throw failure;
}

export async function run(ctx: StepContext): Promise<void> {
  const arg = ctx.scenario.arg ?? "";
  const [kind, name = ""] = arg.split(/:(.*)/s);
  if (kind === "mailbox") return mailboxChat(ctx);
  if (kind === "calendar") return calendarChat(ctx.session);
  if (kind === "drive") return driveChat(ctx.session, name);
  if (kind === "contacts") return contactsChat(ctx.session);
  if (kind === "workspace") {
    if (name === "approval") {
      return approvalChat(ctx.session, name, APPROVAL_CHAT.turn, {
        [APPROVAL_CHAT.folder]: { approved: true },
      });
    }
    if (name === "approval-batch") {
      return approvalChat(ctx.session, name, APPROVAL_BATCH_CHAT.turn, {
        [APPROVAL_BATCH_CHAT.approved]: { approved: true },
        [APPROVAL_BATCH_CHAT.declined]: { approved: false, reason: APPROVAL_BATCH_CHAT.reason },
      });
    }
    if (name === "stored") {
      return workspaceChat(ctx.session, name, WORKSPACE_CHATS.stored);
    }
    if (name === "live") {
      return workspaceChat(ctx.session, name, WORKSPACE_CHATS.live);
    }
    if (name === "references") {
      return workspaceChat(ctx.session, name, [await referenceText(ctx.session)]);
    }
    const chip = WORKSPACE_CHATS.liveChips[Number(name.replace("chip-", "")) - 1];
    if (chip) return workspaceChat(ctx.session, name, chip);
  }
  throw new Error(`unknown chat ${arg}`);
}
