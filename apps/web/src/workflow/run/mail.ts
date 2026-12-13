import "server-only";
import type { SenderContext } from "@/mail/signatures";
import { strictSurface, resolveFolderPath, writeFileBytes } from "@/ops/drive";
import { muteThread } from "@/ops/inbox";
import { labelMessage } from "@/ops/labels";
import {
  archive as archiveMessage,
  attachmentBlob,
  createDraft,
  getMessage,
  getThread,
  listMessages,
  type MailHandle,
  mailValue,
  markRead as markMessagesRead,
  rawBlob,
  restore,
  searchMessages,
  send as sendMessage,
  star as starMessage,
  trash as trashMessages,
} from "@/ops/mail";
import type { MailValue } from "@/ops/records";
import type { DraftAttachment, DraftPayload, MailFolder, MailSignatureKind } from "@/types/mail";
import { isMailFolder } from "@/types/mail";

import { sendFingerprint } from "../fingerprint";
import { emptyValue, T } from "../values";
import { POLICY_RUNNERS } from "./policy";
import {
  BlockedError,
  boolOf,
  emit,
  list,
  nothing,
  numberOf,
  type Params,
  record,
  type Runner,
  type StepCtx,
  type StepResult,
  str,
  text,
} from "./types";

interface MessageRef {
  id: string;
  mailboxId: string;
  threadId: string;
  value: Record<string, unknown>;
}

function messageOf(params: Params, name = "message"): MessageRef {
  const value = record(params[name]);
  const id = typeof value.id === "string" ? value.id : "";
  const mailboxId = typeof value.mailboxId === "string" ? value.mailboxId : "";
  if (!id || !mailboxId) throw new Error("This step needs a message, and got something else");
  return {
    id,
    mailboxId,
    threadId: typeof value.threadId === "string" ? value.threadId : "",
    value,
  };
}

function principalOf(ctx: StepCtx): string {
  if (!ctx.principal.userId) throw new BlockedError("This workflow has no execution principal");
  return ctx.principal.userId;
}

function folderOf(params: Params, name = "folder"): MailFolder {
  const value = text(params, name) || "inbox";
  return isMailFolder(value) ? value : "inbox";
}

function updated(message: MessageRef, patch: Record<string, unknown>): StepResult {
  return emit({ ...message.value, ...patch });
}

async function blobsToAttachments(ctx: StepCtx, value: unknown): Promise<DraftAttachment[]> {
  if (!Array.isArray(value)) return [];
  const ids = value.flatMap((entry) => {
    const id = record(entry).id;
    return typeof id === "string" && id ? [id] : [];
  });
  const loaded = await Promise.all(ids.map((id) => ctx.getBlob(id)));
  return loaded.map((blob) => ({
    filename: blob.name,
    mimeType: blob.mimeType,
    contentBase64: blob.data.toString("base64"),
  }));
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function textToHtml(value: string): string {
  return value
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`)
    .join("");
}

function senderOf(ctx: StepCtx, handle: MailHandle): SenderContext | null {
  const workspaceId = ctx.principal.workspaceId ?? ctx.definition.workspaceId;
  if (!workspaceId) return null;
  return {
    workspaceId,
    mailboxId: handle.mailboxId,
    mailboxEmail: handle.email,
    userId: ctx.principal.userId,
  };
}

function signatureOf(params: Params, kind: MailSignatureKind): MailSignatureKind | null {
  return boolOf(params, "signature", true) ? kind : null;
}

async function payloadOf(ctx: StepCtx, params: Params): Promise<DraftPayload> {
  const body = text(params, "body");
  return {
    to: list(params, "to"),
    cc: list(params, "cc"),
    bcc: list(params, "bcc"),
    subject: text(params, "subject"),
    bodyText: body,
    bodyHtml: textToHtml(body),
    attachments: await blobsToAttachments(ctx, params.attachments),
  };
}

function sentValue(handle: MailHandle, id: string | null, payload: DraftPayload) {
  return mailValue(handle, {
    id: id ?? "",
    from: handle.email,
    to: payload.to,
    cc: payload.cc,
    subject: payload.subject,
    bodyText: payload.bodyText,
    date: new Date().toISOString(),
    isRead: true,
    folder: "sent",
  });
}

async function dispatchSend(
  handle: MailHandle,
  sender: SenderContext | null,
  draft: DraftPayload,
  opts: { signature: MailSignatureKind | null; policy?: boolean },
): Promise<StepResult> {
  const dispatchedAt = new Date().toISOString();
  const sent = await sendMessage(handle, sender, draft, opts);
  const { payload, addedBcc } = sent;
  const detail = [
    sent.id ? `sent as ${sent.id}` : "sent",
    ...(addedBcc.length > 0 ? [`Bcc added: ${addedBcc.join(", ")}`] : []),
  ].join(" · ");
  return emit(sentValue(handle, sent.id, payload), detail, {
    operation: "send",
    providerMessageId: sent.id,
    resourceId: handle.mailboxId,
    dispatchedAt,
    settledAt: new Date().toISOString(),
    fingerprint: sendFingerprint(payload),
    message: { subject: payload.subject || "(no subject)", from: handle.email },
  });
}

function previewSent(
  payload: Pick<DraftPayload, "to" | "cc" | "subject" | "bodyText">,
  mailboxId: string,
): StepResult {
  return emit(
    {
      ...record(emptyValue(T.mail)),
      mailboxId,
      to: payload.to,
      cc: payload.cc ?? [],
      subject: payload.subject,
      body: payload.bodyText ?? "",
      folder: "sent",
    },
    `would send to ${payload.to.join(", ") || "nobody"}`,
  );
}

const get: Runner = {
  async run(ctx, params) {
    const handle = await ctx.mailbox(text(params, "mailbox"));
    return emit(await getMessage(handle, text(params, "id")), handle.email);
  },
};

function listing(load: (handle: MailHandle, params: Params) => Promise<MailValue[]>): Runner {
  return {
    async run(ctx, params) {
      const handle = await ctx.mailbox(text(params, "mailbox"));
      const values = await load(handle, params);
      return {
        kind: "emit",
        emits: values.map((value) => ({ result: value, key: `${value.mailboxId}:${value.id}` })),
        detail: `${values.length} message(s) in ${handle.email}`,
      };
    },
  };
}

const listRunner = listing(async (handle, params) => {
  const limit = numberOf(params, "limit", 25);
  const listed = await listMessages(handle, { folder: folderOf(params), limit });
  return listed.emails.slice(0, limit);
});
const searchRunner = listing(async (handle, params) => {
  const found = await searchMessages([handle], text(params, "query"));
  const [failed] = found.errors;
  if (failed) throw failed.cause ?? new Error(failed.error);
  return found.emails.slice(0, numberOf(params, "limit", 25));
});

const thread: Runner = {
  async run(ctx, params) {
    const message = messageOf(params);
    const handle = await ctx.mailbox(message.mailboxId);
    return emit(await getThread(handle, message.threadId || message.id));
  },
};

function action(
  act: (
    ctx: StepCtx,
    handle: MailHandle,
    message: MessageRef,
    params: Params,
  ) => Promise<StepResult>,
): Runner {
  return {
    async run(ctx, params) {
      const message = messageOf(params);
      const handle = await ctx.mailbox(message.mailboxId);
      return act(ctx, handle, message, params);
    },
    preview(_ctx, params) {
      const message = messageOf(params);
      return emit(message.value, "would change this message");
    },
  };
}

const markRead = action(async (_ctx, handle, message, params) => {
  const read = boolOf(params, "read", true);
  await markMessagesRead(handle, [message.id], read);
  return updated(message, { isRead: read });
});

const star = action(async (_ctx, handle, message, params) => {
  const starred = boolOf(params, "starred", true);
  await starMessage(handle, message.id, starred);
  return updated(message, { isStarred: starred });
});

const label = action(async (ctx, _handle, message, params) => {
  const key = text(params, "label");
  const remove = text(params, "action") === "remove";
  const labeled = await labelMessage({
    userId: principalOf(ctx),
    mailboxId: message.mailboxId,
    messageId: message.id,
    label: key,
    action: remove ? "remove" : "add",
    validate: ctx.definition.kind === "user",
  });
  if ("error" in labeled) throw new Error(labeled.error);
  const labels = Array.isArray(message.value.labels) ? message.value.labels.map(String) : [];
  return updated(message, {
    labels: remove ? labels.filter((l) => l !== key) : [...new Set([...labels, key])],
  });
});

const mute = action(async (ctx, handle, message) => {
  if (!message.threadId) return { ...updated(message, {}), detail: `${handle.email} · no thread` };
  await muteThread({
    userId: principalOf(ctx),
    mailboxId: message.mailboxId,
    threadId: message.threadId,
  });
  return updated(message, {});
});

const archive = action(async (_ctx, handle, message) => {
  const moved = await archiveMessage(handle, message.id);
  return updated(message, { id: moved.id, folder: "archive" });
});

const trash = action(async (_ctx, handle, message) => {
  const { ids } = await trashMessages(handle, [message.id]);
  return updated(message, { id: ids[0] ?? message.id, folder: "trash" });
});

const toInbox = action(async (_ctx, handle, message) => {
  const moved = await restore(handle, message.id);
  return updated(message, { id: moved.id, folder: "inbox" });
});

const draft: Runner = {
  async run(ctx, params) {
    const handle = await ctx.mailbox(text(params, "mailbox"));
    const payload = await payloadOf(ctx, params);
    const created = await createDraft(handle, senderOf(ctx, handle), payload, {
      signature: signatureOf(params, "new"),
    });
    return emit(
      {
        id: created.id,
        mailboxId: handle.mailboxId,
        to: payload.to,
        cc: payload.cc ?? [],
        bcc: payload.bcc ?? [],
        subject: payload.subject,
        body: payload.bodyText ?? "",
        html: payload.bodyHtml,
        replyToMessageId: "",
        attachments: [],
      },
      `draft in ${handle.email}`,
    );
  },
  async preview(ctx, params) {
    const payload = await payloadOf(ctx, params);
    return emit(
      {
        ...record(emptyValue(T.draft)),
        mailboxId: text(params, "mailbox"),
        to: payload.to,
        subject: payload.subject,
        body: payload.bodyText ?? "",
      },
      "would save a draft",
    );
  },
};

function expectFrom(params: Params): Record<string, unknown> {
  return {
    mailboxId: text(params, "mailbox"),
    to: list(params, "to"),
    cc: list(params, "cc"),
    bcc: list(params, "bcc"),
    subject: text(params, "subject"),
  };
}

const send: Runner = {
  expect: expectFrom,
  async run(ctx, params) {
    const handle = await ctx.mailbox(text(params, "mailbox"));
    return dispatchSend(handle, senderOf(ctx, handle), await payloadOf(ctx, params), {
      signature: signatureOf(params, "new"),
    });
  },
  async preview(ctx, params) {
    return previewSent(await payloadOf(ctx, params), text(params, "mailbox"));
  },
};

async function replyPayload(
  handle: MailHandle,
  message: MessageRef,
  params: Params,
): Promise<DraftPayload> {
  const original = await getMessage(handle, message.id, { lookupAttachments: false });
  const self = handle.email.toLowerCase();
  const sender = original.replyTo?.[0]?.email ?? original.from ?? str(message.value.from);
  const everyone = boolOf(params, "replyAll", false)
    ? [...(original.to ?? []), ...(original.cc ?? [])].filter(
        (a) => !a.toLowerCase().includes(self),
      )
    : [];
  const subject = original.subject ?? str(message.value.subject);
  const body = text(params, "body");
  return {
    to: [sender],
    cc: everyone.filter((a) => a !== sender),
    subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    bodyText: body,
    bodyHtml: textToHtml(body),
    inReplyTo: original.messageIdHeader,
    references:
      [original.references, original.messageIdHeader].filter(Boolean).join(" ") || undefined,
    replyToMessageId: message.id,
  };
}

const reply: Runner = {
  expect(params) {
    const message = messageOf(params);
    const subject = str(message.value.subject);
    return {
      mailboxId: message.mailboxId,
      to: [str(message.value.from)],
      cc: [],
      bcc: [],
      subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
    };
  },
  async run(ctx, params) {
    const message = messageOf(params);
    const handle = await ctx.mailbox(message.mailboxId);
    return dispatchSend(
      handle,
      senderOf(ctx, handle),
      await replyPayload(handle, message, params),
      { signature: signatureOf(params, "reply") },
    );
  },
  preview(_ctx, params) {
    const message = messageOf(params);
    const subject = str(message.value.subject);
    return previewSent(
      { to: [str(message.value.from)], subject: `Re: ${subject}`, bodyText: text(params, "body") },
      message.mailboxId,
    );
  },
};

const FORWARD_ATTACHMENT_LIMIT = 15 * 1024 * 1024;

const forward: Runner = {
  expect(params) {
    const message = messageOf(params);
    const subject = str(message.value.subject);
    return {
      mailboxId: message.mailboxId,
      to: list(params, "to"),
      cc: [],
      bcc: [],
      subject: /^fwd?:/i.test(subject) ? subject : `Fwd: ${subject}`,
    };
  },
  async run(ctx, params) {
    const message = messageOf(params);
    const handle = await ctx.mailbox(message.mailboxId);
    const original = await getMessage(handle, message.id);
    const attachments: DraftAttachment[] = [];
    let total = 0;
    for (const attachment of original.attachments ?? []) {
      total += attachment.size;
      if (total > FORWARD_ATTACHMENT_LIMIT) break;
      // oxlint-disable-next-line eslint/no-await-in-loop -- attachments download one at a time to bound memory
      const downloaded = await attachmentBlob(handle, message.id, attachment.id);
      attachments.push({
        filename: downloaded.name,
        mimeType: downloaded.mimeType,
        contentBase64: downloaded.data.toString("base64"),
      });
    }
    const note = text(params, "note");
    const from = original.from ?? "";
    const subject = original.subject ?? "";
    const body = `${note}\n\n---------- Forwarded message ----------\nFrom: ${original.fromName ? `${original.fromName} <${from}>` : from}\nSubject: ${subject}\n\n${original.body ?? ""}`;
    return dispatchSend(
      handle,
      senderOf(ctx, handle),
      {
        to: list(params, "to"),
        subject: /^fwd?:/i.test(subject) ? subject : `Fwd: ${subject}`,
        bodyText: body,
        bodyHtml: textToHtml(body),
        attachments,
      },
      { signature: signatureOf(params, "reply") },
    );
  },
  preview(_ctx, params) {
    const message = messageOf(params);
    return previewSent(
      {
        to: list(params, "to"),
        subject: `Fwd: ${str(message.value.subject)}`,
        bodyText: text(params, "note"),
      },
      message.mailboxId,
    );
  },
};

const sendScheduled: Runner = {
  async run(ctx, params) {
    const payload = await ctx.draftPayload();
    if (!payload) return nothing("no payload left to send");
    const handle = await ctx.mailbox(text(params, "mailbox"));
    return dispatchSend(handle, null, payload, { signature: null, policy: false });
  },
  async preview(ctx, params) {
    const payload = await ctx.draftPayload();
    return previewSent(
      { to: payload?.to ?? [], subject: payload?.subject ?? "", bodyText: payload?.bodyText },
      text(params, "mailbox"),
    );
  },
};

function safeName(name: string, fallback: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || fallback).slice(0, 150);
}

function attachmentName(params: Params, fallback: string): string {
  return safeName(text(params, "name") || fallback, "attachment");
}

function emlName(params: Params): string {
  const base = text(params, "name") || str(record(params.message).subject) || "message";
  return safeName(base.endsWith(".eml") ? base : `${base}.eml`, "message.eml");
}

const saveAttachment: Runner = {
  expect(params) {
    return {
      driveId: text(params, "drive"),
      folder: text(params, "folder"),
      name: attachmentName(params, str(record(params.attachment).filename)),
    };
  },
  async run(ctx, params) {
    const attachment = record(params.attachment);
    const mailboxId = str(attachment.mailboxId);
    const messageId = str(attachment.messageId);
    const attachmentId = str(attachment.id);
    if (!mailboxId || !messageId || !attachmentId) throw new Error("This step needs an attachment");
    const handle = await ctx.mailbox(mailboxId);
    const downloaded = await attachmentBlob(handle, messageId, attachmentId);
    const drive = await ctx.drive(text(params, "drive"));
    const surface = strictSurface(drive);
    const parentId = await resolveFolderPath(surface, text(params, "folder"));
    const file = await writeFileBytes(surface, {
      parentId,
      name: attachmentName(params, downloaded.name),
      mimeType: downloaded.mimeType,
      data: downloaded.data,
      signal: ctx.signal,
    });
    return emit(file, `saved ${file.name}`, {
      operation: "upload",
      providerMessageId: file.id,
      resourceId: drive.driveId,
    });
  },
  preview(_ctx, params) {
    const attachment = record(params.attachment);
    return emit(
      {
        ...record(emptyValue(T.file)),
        driveId: text(params, "drive"),
        name: text(params, "name") || str(attachment.filename) || "attachment",
      },
      `would save to ${text(params, "folder") || "the top of the drive"}`,
    );
  },
};

const saveEml: Runner = {
  expect(params) {
    return {
      driveId: text(params, "drive"),
      folder: text(params, "folder"),
      name: emlName(params),
    };
  },
  async run(ctx, params) {
    const message = messageOf(params);
    const handle = await ctx.mailbox(message.mailboxId);
    const data = await rawBlob(handle, message.id);
    const drive = await ctx.drive(text(params, "drive"));
    const surface = strictSurface(drive);
    const parentId = await resolveFolderPath(surface, text(params, "folder"));
    const name = emlName(params);
    const file = await writeFileBytes(surface, {
      parentId,
      name,
      mimeType: "message/rfc822",
      data,
      signal: ctx.signal,
    });
    return emit(file, `saved ${file.name}`, {
      operation: "upload",
      providerMessageId: file.id,
      resourceId: drive.driveId,
    });
  },
  preview(_ctx, params) {
    return emit(
      {
        ...record(emptyValue(T.file)),
        driveId: text(params, "drive"),
        name: text(params, "name") || "message.eml",
      },
      `would save to ${text(params, "folder") || "the top of the drive"}`,
    );
  },
};

export const MAIL_RUNNERS = {
  "mail.get": get,
  "mail.list": listRunner,
  "mail.search": searchRunner,
  "mail.thread": thread,
  "mail.markRead": markRead,
  "mail.star": star,
  "mail.label": label,
  "mail.mute": mute,
  "mail.archive": archive,
  "mail.trash": trash,
  "mail.toInbox": toInbox,
  "mail.draft": draft,
  "mail.send": send,
  "mail.reply": reply,
  "mail.forward": forward,
  "mail.addBcc": POLICY_RUNNERS["mail.addBcc"],
  "mail.sendScheduled": sendScheduled,
  "mail.saveAttachment": saveAttachment,
  "mail.saveEml": saveEml,
} as const satisfies Record<string, Runner>;
