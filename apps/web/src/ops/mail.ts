import "server-only";
import type { AuditActor } from "@/audit";
import { sanitizeError } from "@/lib/errors/sanitize-error";
import { looksTextual, TEXT_LIMIT } from "@/lib/file-utils";
import { htmlToText, truncate } from "@/lib/utils";
import type { MailAdapter } from "@/mail/adapter";
import { isParsableAttachment, parseAttachment } from "@/mail/attachment-data";
import { type AuthenticationResults, authenticationResults } from "@/mail/authentication";
import { getCachedSubjects } from "@/mail/cache";
import { rawText } from "@/mail/raw";
import type { MailScope } from "@/mail/session";
import {
  canEditWorkspaceSignatures,
  composeSignatures,
  deleteSignature as removeSignature,
  finishOutgoing,
  getMailFooter,
  listSignatures as storedSignatures,
  type MailFooter,
  ownsMailbox,
  saveSignature as storeSignature,
  type SenderContext,
  setMailFooter as storeMailFooter,
  type SignatureEditor,
  type SignatureInput,
  signatureOwnerFor,
  type StoredSignature,
  WORKSPACE_SIGNATURES_ADMIN_ONLY,
} from "@/mail/signatures";
import { suggestPeople } from "@/people";
import type {
  Attachment,
  DraftPayload,
  Email,
  MailboxError,
  MailFolder,
  MailSignatureKind,
  MailSignatureScope,
} from "@/types/mail";
import { prepareOutgoing } from "@/workflow/builtins/before-send";

import type { OrFailure, Output } from "./output";
import type { AttachmentValue, MailValue, PersonValue, ThreadValue } from "./records";
import {
  getAttachmentTextOutput,
  getRawEmailOutput,
  listMailboxesOutput,
  listSignaturesOutput,
  saveSignatureOutput,
  deleteSignatureOutput,
  setMailFooterOutput,
} from "./schema";
import { type AgentMailbox, auditedBy, type WorkspaceCtx } from "./scope";

export const MAX_BLOB_BYTES = 10 * 1024 * 1024;
const BODY_LIMIT = 20_000;
const RAW_LIMIT = 50_000;

export interface MailHandle {
  mailboxId: string;
  email: string;
  adapter: MailAdapter;
}

export interface MailFailure extends MailboxError {
  cause?: unknown;
}

export interface MailListing {
  mailbox: string;
  emails: MailValue[];
  nextPageToken?: string;
  total?: number;
  errors: MailFailure[];
}

export interface MailAcross {
  emails: MailValue[];
  errors: MailFailure[];
}

export class MissingAttachmentError extends Error {
  constructor() {
    super("That attachment is no longer available");
  }
}

export function mailHandleOf(mail: Pick<MailScope, "adapter" | "mailboxes">): MailHandle {
  const first = mail.mailboxes[0];
  return {
    mailboxId: first?.mailboxId ?? "",
    email: first?.mailboxEmail ?? "",
    adapter: mail.adapter,
  };
}

function attachmentValue(
  mailboxId: string,
  messageId: string,
  attachment: Attachment,
): AttachmentValue {
  return {
    id: attachment.id,
    mailboxId,
    messageId,
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    size: attachment.size,
  };
}

export function mailValue(
  handle: MailHandle,
  email: Partial<Email> & { id: string },
  attachments?: Attachment[],
): MailValue {
  const mailboxId = email.mailboxId ?? handle.mailboxId;
  const listed = attachments ?? email.attachments;
  const text = email.bodyText ?? (email.bodyHtml ? htmlToText(email.bodyHtml) : undefined);
  return {
    id: email.id,
    mailboxId,
    mailboxEmail: email.mailboxEmail ?? handle.email,
    mailboxSlug: email.mailboxSlug,
    provider: email.provider,
    threadId: email.threadId,
    from: email.from,
    fromName: email.fromName,
    to: email.to,
    cc: email.cc,
    bcc: email.bcc,
    toRecipients: email.toRecipients,
    ccRecipients: email.ccRecipients,
    replyTo: email.replyTo,
    messageIdHeader: email.messageIdHeader,
    references: email.references,
    subject: email.subject,
    snippet: email.snippet,
    body: text === undefined ? undefined : truncate(text, BODY_LIMIT),
    bodyHtml: email.bodyHtml,
    bodyText: email.bodyText,
    date: email.date,
    isRead: email.isRead,
    isStarred: email.isStarred,
    labels: email.labels,
    folder: email.folder,
    hasAttachments: email.hasAttachments ?? (listed ? listed.length > 0 : undefined),
    attachments: listed?.map((a) => attachmentValue(mailboxId, email.id, a)),
  };
}

export function messageText(value: Pick<MailValue, "bodyText" | "bodyHtml">): string {
  return value.bodyText ?? (value.bodyHtml ? htmlToText(value.bodyHtml) : "");
}

export async function listMessages(
  handle: MailHandle,
  args: { folder: MailFolder; limit?: number; pageToken?: string },
): Promise<MailListing> {
  const data = await handle.adapter.listMessages(args.folder, args.pageToken, args.limit);
  return {
    mailbox: handle.email,
    emails: (data.emails ?? []).map((email) => mailValue(handle, email)),
    nextPageToken: data.nextPageToken,
    total: data.total,
    errors: data.mailboxErrors ?? [],
  };
}

function failure(handle: MailHandle, err: unknown): MailFailure {
  console.error("[ops/mail]", err);
  return {
    mailboxId: handle.mailboxId,
    mailboxEmail: handle.email,
    error: sanitizeError(err),
    cause: err,
  };
}

export async function aggregateInbox(
  handles: MailHandle[],
  perMailbox: number,
): Promise<MailAcross> {
  const groups = await Promise.all(
    handles.map(async (handle) => {
      try {
        const listed = await listMessages(handle, { folder: "inbox", limit: perMailbox });
        return { emails: listed.emails, errors: listed.errors };
      } catch (err) {
        return { emails: [], errors: [failure(handle, err)] };
      }
    }),
  );
  return {
    emails: groups.flatMap((g) => g.emails),
    errors: groups.flatMap((g) => g.errors),
  };
}

export async function searchMessages(
  handles: MailHandle[],
  query: string,
): Promise<MailAcross & { nextPageToken?: string; total?: number }> {
  const groups = await Promise.all(
    handles.map(async (handle) => {
      try {
        const data = await handle.adapter.search(query);
        return {
          emails: (data.emails ?? []).map((email) => mailValue(handle, email)),
          errors: data.mailboxErrors ?? [],
          nextPageToken: data.nextPageToken,
          total: data.total,
        };
      } catch (err) {
        return { emails: [], errors: [failure(handle, err)] };
      }
    }),
  );
  const [only] = groups;
  return {
    emails: groups.flatMap((g) => g.emails),
    errors: groups.flatMap((g) => g.errors),
    ...(groups.length === 1 && only && { nextPageToken: only.nextPageToken, total: only.total }),
  };
}

export async function cachedSubjects(
  keys: { mailboxId: string; providerMessageId: string }[],
): ReturnType<typeof getCachedSubjects> {
  return getCachedSubjects(keys);
}

export function canListSince(handle: MailHandle): boolean {
  return handle.adapter.listSince !== undefined;
}

export async function listMessagesSince(
  handle: MailHandle,
  args: { folder: MailFolder; since: Date; pageToken?: string; limit: number },
): Promise<MailListing> {
  if (!handle.adapter.listSince) throw new Error("This mailbox cannot list messages by date");
  const data = await handle.adapter.listSince(args.folder, args.since, args.pageToken, args.limit);
  return {
    mailbox: handle.email,
    emails: (data.emails ?? []).map((email) => mailValue(handle, email)),
    nextPageToken: data.nextPageToken,
    total: data.total,
    errors: data.mailboxErrors ?? [],
  };
}

export async function getMessage(
  handle: MailHandle,
  id: string,
  opts: { lookupAttachments?: boolean; summary?: MailValue } = {},
): Promise<MailValue> {
  const full = await handle.adapter.getMessage(id);
  const lookup =
    opts.lookupAttachments !== false &&
    full.attachments === undefined &&
    (full.hasAttachments ?? opts.summary?.hasAttachments) !== false;
  const attachments = lookup
    ? await handle.adapter.listAttachments(id).catch(() => [])
    : full.attachments;
  const value = mailValue(handle, { ...full, id }, attachments);
  if (!opts.summary) return value;
  const known = Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
  return { ...opts.summary, ...known, id, mailboxId: value.mailboxId };
}

export async function getThread(handle: MailHandle, threadId: string): Promise<ThreadValue> {
  const emails = await handle.adapter.getThread(threadId);
  const messages = emails.map((email) => mailValue(handle, email));
  const last = messages.at(-1);
  return {
    id: threadId,
    mailboxId: handle.mailboxId,
    subject: messages[0]?.subject ?? "",
    count: messages.length,
    participants: [
      ...new Set(
        messages.flatMap((m) => [m.from ?? "", ...(m.to ?? []), ...(m.cc ?? [])]).filter(Boolean),
      ),
    ],
    lastDate: last?.date,
    messages,
  };
}

export async function inboxUnread(handle: MailHandle): Promise<number | null> {
  return (await handle.adapter.inboxUnread?.()) ?? null;
}

export async function messageAuthentication(
  handle: MailHandle,
  id: string,
): Promise<AuthenticationResults["results"]> {
  const headers = await handle.adapter.getHeaders(id, ["authentication-results"]);
  return authenticationResults(headers["authentication-results"]).results;
}

export async function markRead(
  handle: MailHandle,
  ids: string[],
  read: boolean,
): Promise<{ ids: string[]; read: boolean }> {
  const [only] = ids;
  if (ids.length === 1 && only) await handle.adapter.markRead(only, read);
  else if (ids.length > 1) await handle.adapter.batchMarkRead(ids, read);
  return { ids, read };
}

export async function trashFolder(
  handle: MailHandle,
  folder: MailFolder,
): Promise<{ ids: string[] }> {
  return trash(handle, await handle.adapter.listAllInFolder(folder));
}

export async function suggestRecipients(args: {
  userId: string;
  workspaceId: string;
  mailboxIds: string[];
  handle: MailHandle | null;
  between?: PersonValue[];
  throwWhenLimited?: boolean;
}): Promise<PersonValue[]> {
  const people = await suggestPeople({
    userId: args.userId,
    workspaceId: args.workspaceId,
    mailboxIds: args.mailboxIds,
    adapter: args.handle?.adapter ?? null,
    between: args.between,
    throwWhenLimited: args.throwWhenLimited,
  });
  return people.map(({ email, name }) => ({ email, ...(name ? { name } : {}) }));
}

export async function star(
  handle: MailHandle,
  id: string,
  starred: boolean,
): Promise<{ id: string; starred: boolean }> {
  await handle.adapter.starMessage(id, starred);
  return { id, starred };
}

export async function archive(handle: MailHandle, id: string): Promise<{ id: string }> {
  return { id: await handle.adapter.archiveMessage(id) };
}

export async function restore(handle: MailHandle, id: string): Promise<{ id: string }> {
  return { id: await handle.adapter.restoreMessage(id) };
}

export async function trash(handle: MailHandle, ids: string[]): Promise<{ ids: string[] }> {
  const [only] = ids;
  if (ids.length === 1 && only) {
    return { ids: [(await handle.adapter.deleteMessage(only)) ?? only] };
  }
  if (ids.length === 0) return { ids: [] };
  const moved = await handle.adapter.batchDelete(ids);
  return { ids: ids.map((id) => moved.get(id) ?? id) };
}

export async function send(
  handle: MailHandle,
  sender: SenderContext | null,
  payload: DraftPayload,
  opts: { signature: MailSignatureKind | null; policy?: boolean },
): Promise<{ id: string | null; addedBcc: string[]; payload: DraftPayload }> {
  const prepared =
    sender && opts.policy !== false
      ? await prepareOutgoing({ ...sender, payload, signature: opts.signature })
      : { payload, addedBcc: [] };
  const sent = await handle.adapter.sendMessage(prepared.payload);
  return { id: sent.id, addedBcc: prepared.addedBcc, payload: prepared.payload };
}

export async function createDraft(
  handle: MailHandle,
  sender: SenderContext | null,
  payload: DraftPayload,
  opts: { signature: MailSignatureKind | null },
): Promise<{ id: string }> {
  const signed =
    sender && opts.signature
      ? await finishOutgoing(sender, payload, { signature: opts.signature, footer: false })
      : payload;
  return handle.adapter.createDraft(signed);
}

export async function updateDraft(
  handle: MailHandle,
  draftId: string,
  payload: DraftPayload,
): Promise<{ id: string }> {
  return handle.adapter.updateDraft(draftId, payload);
}

export async function deleteDraft(handle: MailHandle, draftId: string): Promise<{ id: string }> {
  await handle.adapter.deleteDraft(draftId);
  return { id: draftId };
}

export async function listAttachments(handle: MailHandle, id: string): Promise<AttachmentValue[]> {
  const attachments = await handle.adapter.listAttachments(id);
  return attachments.map((a) => attachmentValue(handle.mailboxId, id, a));
}

export async function downloadAttachment(
  handle: MailHandle,
  messageId: string,
  attachmentId: string,
): Promise<{ data: Buffer; mimeType?: string }> {
  const downloaded = await handle.adapter.downloadAttachment(messageId, attachmentId);
  if (!downloaded) throw new MissingAttachmentError();
  return { data: downloaded.buffer, mimeType: downloaded.mimeType };
}

export async function getRaw(handle: MailHandle, id: string): Promise<Buffer> {
  return handle.adapter.getRaw(id);
}

export async function attachmentBlob(
  handle: MailHandle,
  messageId: string,
  attachmentId: string,
): Promise<{ name: string; mimeType: string; data: Buffer }> {
  const meta = (await listAttachments(handle, messageId)).find((a) => a.id === attachmentId);
  if (!meta) throw new Error("That attachment is no longer on the message");
  if (meta.size > MAX_BLOB_BYTES) throw new Error("That attachment is larger than 10 MB");
  const downloaded = await downloadAttachment(handle, messageId, attachmentId);
  return {
    name: meta.filename,
    mimeType: downloaded.mimeType ?? meta.mimeType,
    data: downloaded.data,
  };
}

export async function rawBlob(handle: MailHandle, id: string): Promise<Buffer> {
  const data = await getRaw(handle, id);
  if (data.byteLength > MAX_BLOB_BYTES) throw new Error("That message is larger than 10 MB");
  return data;
}

export function listMailboxes(mailboxes: AgentMailbox[]): Output<typeof listMailboxesOutput> {
  return {
    count: mailboxes.length,
    mailboxes: mailboxes.map((m) => ({
      mailboxId: m.mailboxId,
      provider: m.provider,
      email: m.email,
    })),
  };
}

export function senderOf(ctx: WorkspaceCtx, mailbox: AgentMailbox): SenderContext {
  return {
    workspaceId: ctx.workspaceId,
    mailboxId: mailbox.mailboxId,
    mailboxEmail: mailbox.email,
    userId: ctx.userId,
  };
}

export async function getAttachmentText(
  mailbox: AgentMailbox,
  id: string,
  attachmentId: string,
): Promise<OrFailure<typeof getAttachmentTextOutput>> {
  const attachments = await listAttachments(mailbox, id);
  const meta = attachments.find((a) => a.id === attachmentId);
  if (!meta) {
    return {
      error: `Unknown attachmentId "${attachmentId}" on this email. These are all of them: ${
        attachments.map((a) => `${a.id} (${a.filename})`).join(", ") || "none"
      }`,
    };
  }

  const described = { filename: meta.filename, mimeType: meta.mimeType, size: meta.size };
  const parsable = isParsableAttachment(described);
  if (!parsable && !looksTextual(meta.filename, meta.mimeType)) {
    return {
      error: `${meta.filename} (${meta.mimeType}) is not readable as text. PDFs, calendar invites, contact cards, wallet passes, forwarded emails and plain-text files can be read.`,
    };
  }

  let downloaded: { data: Buffer };
  try {
    downloaded = await downloadAttachment(mailbox, id, attachmentId);
  } catch (err) {
    if (err instanceof MissingAttachmentError) return { error: err.message };
    throw err;
  }

  const parsed = parsable ? await parseAttachment(described, downloaded.data) : null;
  const text = parsed
    ? JSON.stringify(parsed.data)
    : downloaded.data.subarray(0, TEXT_LIMIT * 4).toString("utf-8");

  return {
    attachmentId,
    filename: meta.filename,
    kind: parsed?.label ?? "text",
    truncated: text.length > TEXT_LIMIT,
    text: truncate(text, TEXT_LIMIT),
  };
}

export async function getRawEmail(
  mailbox: AgentMailbox,
  id: string,
): Promise<Output<typeof getRawEmailOutput>> {
  const raw = rawText(await getRaw(mailbox, id));
  return {
    mailboxId: mailbox.mailboxId,
    id,
    truncated: raw.length > RAW_LIMIT,
    raw: truncate(raw, RAW_LIMIT),
  };
}

function signatureValue(s: StoredSignature) {
  return {
    signatureId: s.id,
    name: s.name,
    html: s.html,
    defaultNew: s.defaultNew,
    defaultReply: s.defaultReply,
  };
}

export async function workspaceSignatures(
  editor: Pick<SignatureEditor, "workspaceId" | "workspaceRole">,
) {
  const [signatures, footer] = await Promise.all([
    storedSignatures({ scope: "workspace", workspaceId: editor.workspaceId }),
    getMailFooter(editor.workspaceId),
  ]);
  return { signatures, footer, canEdit: canEditWorkspaceSignatures(editor) };
}

export async function mailboxSignatures(userId: string, mailboxId: string) {
  const [mailbox, personal, canEdit] = await Promise.all([
    storedSignatures({ scope: "mailbox", mailboxId }),
    storedSignatures({ scope: "personal", mailboxId, userId }),
    ownsMailbox(userId, mailboxId),
  ]);
  return { mailbox, personal, canEdit };
}

export async function signaturesForCompose(sender: SenderContext) {
  return composeSignatures(sender);
}

export async function saveSignatureFor(
  editor: SignatureEditor,
  scope: MailSignatureScope,
  mailboxId: string | null,
  input: SignatureInput,
): Promise<StoredSignature | null | { error: string }> {
  const owner = await signatureOwnerFor(editor, scope, mailboxId);
  if ("error" in owner) return owner;
  return storeSignature(owner, input);
}

export async function deleteSignatureFor(
  editor: SignatureEditor,
  scope: MailSignatureScope,
  mailboxId: string | null,
  id: string,
): Promise<boolean | { error: string }> {
  const owner = await signatureOwnerFor(editor, scope, mailboxId);
  if ("error" in owner) return owner;
  return removeSignature(owner, id);
}

export async function updateMailFooter(
  editor: Pick<SignatureEditor, "workspaceId" | "workspaceRole">,
  footer: MailFooter,
  by: AuditActor,
): Promise<MailFooter | { error: string }> {
  if (!canEditWorkspaceSignatures(editor)) return { error: WORKSPACE_SIGNATURES_ADMIN_ONLY };
  return storeMailFooter(editor.workspaceId, footer, by);
}

export async function listSignatures(
  ctx: WorkspaceCtx,
  mailbox: AgentMailbox | null,
): Promise<Output<typeof listSignaturesOutput>> {
  const [shared, perMailbox] = await Promise.all([
    workspaceSignatures(ctx),
    mailbox ? mailboxSignatures(ctx.userId, mailbox.mailboxId) : Promise.resolve(null),
  ]);
  return {
    workspace: shared.signatures.map(signatureValue),
    canEditWorkspace: shared.canEdit,
    footer: shared.footer,
    ...(mailbox &&
      perMailbox && {
        mailbox: {
          mailboxId: mailbox.mailboxId,
          email: mailbox.email,
          signatures: perMailbox.mailbox.map(signatureValue),
          canEdit: perMailbox.canEdit,
          yours: perMailbox.personal.map(signatureValue),
        },
      }),
    note: "Your own default wins over the mailbox's, which wins over the workspace's, separately for new mail and for replies and forwards. The footer goes on every message sent from this workspace.",
  };
}

export async function saveSignature(
  ctx: WorkspaceCtx,
  scope: MailSignatureScope,
  mailbox: AgentMailbox | null,
  input: {
    signatureId?: string;
    name: string;
    html: string;
    defaultNew?: boolean;
    defaultReply?: boolean;
  },
): Promise<OrFailure<typeof saveSignatureOutput>> {
  const saved = await saveSignatureFor(ctx, scope, mailbox?.mailboxId ?? null, {
    id: input.signatureId,
    name: input.name,
    html: input.html,
    defaultNew: input.defaultNew,
    defaultReply: input.defaultReply,
  });
  if (saved && "error" in saved) return saved;
  if (!saved) return { error: `No ${scope} signature "${input.signatureId ?? ""}" here` };
  return { saved: true, scope, signature: signatureValue(saved) };
}

export async function deleteSignature(
  ctx: WorkspaceCtx,
  scope: MailSignatureScope,
  mailbox: AgentMailbox | null,
  signatureId: string,
): Promise<OrFailure<typeof deleteSignatureOutput>> {
  const deleted = await deleteSignatureFor(ctx, scope, mailbox?.mailboxId ?? null, signatureId);
  if (typeof deleted === "object") return deleted;
  if (!deleted) {
    return { error: `No ${scope} signature "${signatureId}" here` };
  }
  return { deleted: true, scope, signatureId };
}

export async function setMailFooter(
  ctx: WorkspaceCtx,
  footer: { html: string; enabled: boolean },
): Promise<OrFailure<typeof setMailFooterOutput>> {
  const saved = await updateMailFooter(ctx, footer, auditedBy(ctx));
  if ("error" in saved) return saved;
  return { updated: true, ...saved };
}
