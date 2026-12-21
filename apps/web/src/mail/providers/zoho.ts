import { createHash } from "node:crypto";

import { decodeHTML } from "entities";
import { z } from "zod";

import {
  parseZohoAccounts,
  pickZohoAccount,
  zohoAccountAddress,
} from "@/connections/zoho-accounts";
import { isZohoRegion, type ZohoRegion, zohoRegionOrder } from "@/connections/zoho-regions";
import { bind } from "@/lib/bind";
import { ProviderError, statusOf } from "@/lib/errors/provider-error";
import { isRecord, keysOf } from "@/lib/guards";
import { mergeHeaders } from "@/lib/headers";
import { isPlainTerm, type TagToken, tagKey, tagText } from "@/search/ast";
import { parseSearchDate } from "@/search/dates";
import { compileWith, type Dialect, planPushdown } from "@/search/pushdown";
import { type AstSearch, SEARCH_PAGE_SIZE } from "@/search/types";
import { getCache } from "@/services/cache";
import {
  type DraftPayload,
  type Email,
  isMailFolder,
  type MailFolder,
  type MessagesResponse,
  type UnsubscribeInfo,
} from "@/types/mail";

import type { MailAdapter, MailEnvelope } from "../adapter";
import { headersFromRaw, type MessageHeaders } from "../headers";
import { rawText } from "../raw";
import { parseRecipientList } from "../recipients";

export interface ZohoSession {
  accessToken: string;
  email: string;
}

export function zohoMail(session: ZohoSession): MailAdapter {
  return bind<MailAdapter, ZohoSession>(
    {
      listMessages,
      getMessage,
      getEnvelopes,
      sendMessage,
      deleteMessage,
      starMessage,
      markRead,
      batchMarkRead,
      search,
      searchAst,
      getRaw,
      getThread,
      listAllInFolder,
      batchDelete,
      archiveMessage,
      restoreMessage,
      createDraft,
      updateDraft,
      deleteDraft,
      getUnsubscribeInfo,
      getHeaders,
      listAttachments,
      downloadAttachment,
    },
    session,
  );
}

type Region = ZohoRegion;

type ZohoValue = string | number;

interface ZohoMessage {
  messageId?: ZohoValue;
  id?: ZohoValue;
  threadId?: ZohoValue;
  folderId?: ZohoValue;
  fromAddress?: string;
  sender?: string;
  toAddress?: string;
  ccAddress?: string;
  subject?: string;
  summary?: string;
  shortSummary?: string;
  status?: ZohoValue;
  flagid?: string;
  receivedTime?: ZohoValue;
  sentDateInGMT?: ZohoValue;
  mailFormat?: string;
  hasAttachment?: ZohoValue;
}

interface ZohoAttachmentInfo {
  attachmentId?: ZohoValue;
  partId?: ZohoValue;
  attachmentName?: string;
  fileName?: string;
  contentType?: string;
  size?: ZohoValue;
}

interface ZohoUploadedAttachment {
  storeName?: string;
  attachmentName?: string;
  attachmentPath?: string;
}

interface ZohoRawMessage {
  content?: string;
  originalMessage?: string;
  mailContent?: string;
  rawMessage?: string;
}

const REGION_TTL_SEC = 24 * 60 * 60;

const regionCache = new Map<string, Region>();

function tokenKey(prefix: string, session: ZohoSession): string {
  const digest = createHash("sha256").update(session.accessToken).digest("base64url").slice(0, 32);
  return `zoho:${prefix}:${digest}`;
}

function mailBase(region: Region): string {
  return `https://mail.zoho.${region}/api`;
}

async function detectRegion(session: ZohoSession): Promise<Region> {
  const local = regionCache.get(session.accessToken);
  if (local) return local;

  const key = tokenKey("region", session);
  const shared = await getCache().get(key);
  if (shared && isZohoRegion(shared)) {
    regionCache.set(session.accessToken, shared);
    return shared;
  }

  const ordered = zohoRegionOrder();

  const errors: string[] = [];
  for (const region of ordered) {
    try {
      /* oxlint-disable eslint/no-await-in-loop -- probes each Zoho region in order and stops at the one that owns the account */
      const res = await fetch(`https://mail.zoho.${region}/api/accounts`, {
        headers: { Authorization: `Zoho-oauthtoken ${session.accessToken}` },
      });
      if (res.ok) {
        regionCache.set(session.accessToken, region);
        await getCache().set(key, region, REGION_TTL_SEC);
        /* oxlint-enable eslint/no-await-in-loop */
        return region;
      }
      errors.push(`${region}:${res.status}`);
    } catch (err) {
      errors.push(`${region}:${err instanceof Error ? err.message : "err"}`);
    }
  }
  throw new Error(`Could not detect Zoho DC — tried: ${errors.join(", ")}`);
}

const FOLDER_NAMES: Record<MailFolder, string[]> = {
  inbox: ["Inbox"],
  sent: ["Sent"],
  drafts: ["Drafts"],
  starred: ["Starred"],
  trash: ["Trash"],
  archive: ["Archive"],
  spam: ["Spam", "Junk"],
};

const accountCacheSchema = z.object({
  accountId: z.string().min(1),
  folderIds: z.record(z.string(), z.string()),
  fromAddress: z.string(),
  ts: z.number(),
});

type AccountCache = z.infer<typeof accountCacheSchema>;

const ACCOUNT_CACHE_TTL_SEC = 5 * 60;
const ACCOUNT_CACHE_TTL_MS = ACCOUNT_CACHE_TTL_SEC * 1000;
const accountCache = new Map<string, AccountCache>();

function parseAccountCache(raw: string): AccountCache | null {
  try {
    const parsed = accountCacheSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function authHeaders(session: ZohoSession, extra: Record<string, string> = {}) {
  return {
    Authorization: `Zoho-oauthtoken ${session.accessToken}`,
    Accept: "application/json",
    ...extra,
  };
}

async function zohoFetch(
  session: ZohoSession,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const region = await detectRegion(session);
  const res = await fetch(`${mailBase(region)}${path}`, {
    ...init,
    headers: mergeHeaders(authHeaders(session), init?.headers),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new ProviderError("zoho", res.status, txt, `Zoho ${path}`);
  }
  return res;
}

async function zohoBaseUrl(session: ZohoSession): Promise<string> {
  const region = await detectRegion(session);
  return mailBase(region);
}

async function loadAccount(session: ZohoSession): Promise<AccountCache> {
  const local = accountCache.get(session.accessToken);
  if (local && Date.now() - local.ts < ACCOUNT_CACHE_TTL_MS) return local;

  const key = tokenKey("account", session);
  const raw = await getCache().get(key);
  const shared = raw ? parseAccountCache(raw) : null;
  if (shared && Date.now() - shared.ts < ACCOUNT_CACHE_TTL_MS) {
    accountCache.set(session.accessToken, shared);
    return shared;
  }

  const accountsRes = await zohoFetch(session, "/accounts");
  const account = pickZohoAccount(parseZohoAccounts(await accountsRes.json()), session.email);
  if (account?.accountId === undefined) throw new Error("No Zoho account found for user");

  const accountId = String(account.accountId);
  const fromAddress = zohoAccountAddress(account);

  const foldersRes = await zohoFetch(session, `/accounts/${accountId}/folders`);
  const foldersData = await foldersRes.json();
  const folderIds: Record<string, string> = {};
  for (const folder of foldersData?.data ?? []) {
    const name = String(folder?.folderName ?? "");
    if (name) folderIds[name.toLowerCase()] = String(folder.folderId);
  }

  const entry: AccountCache = {
    accountId,
    folderIds,
    fromAddress,
    ts: Date.now(),
  };
  accountCache.set(session.accessToken, entry);
  await getCache().set(key, JSON.stringify(entry), ACCOUNT_CACHE_TTL_SEC);
  return entry;
}

function resolveFolderId(cache: AccountCache, folder: MailFolder): string | undefined {
  for (const candidate of FOLDER_NAMES[folder]) {
    const id = cache.folderIds[candidate.toLowerCase()];
    if (id) return id;
  }
  return undefined;
}

function requireFolderId(cache: AccountCache, folder: MailFolder): string {
  const id = resolveFolderId(cache, folder);
  if (!id) throw new Error(`Zoho ${FOLDER_NAMES[folder][0]} folder not found`);
  return id;
}

interface MessageRef {
  folderId: string;
  messageId: string;
}

function encodeMessageId(ref: MessageRef): string {
  return Buffer.from(JSON.stringify([ref.folderId, ref.messageId]), "utf8").toString("base64url");
}

function decodeMessageId(id: string): MessageRef {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(id, "base64url").toString("utf8"));
  } catch {
    throw new Error("Malformed Zoho message id");
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) {
    throw new Error("Malformed Zoho message id");
  }
  const [folderId, messageId]: unknown[] = parsed;
  if (typeof folderId !== "string" || typeof messageId !== "string" || !folderId || !messageId) {
    throw new Error("Malformed Zoho message id");
  }
  return { folderId, messageId };
}

function zohoMessageToEmail(msg: ZohoMessage, folder: MailFolder, folderId: string): Email {
  const fromEntry = parseRecipientList(msg.fromAddress ?? msg.sender, {
    htmlEntities: true,
  })[0];
  const toEntries = parseRecipientList(msg.toAddress, { htmlEntities: true });
  const ccEntries = parseRecipientList(msg.ccAddress, { htmlEntities: true });
  const status = String(msg.status ?? "0");
  const flagid = msg.flagid ?? "";
  const receivedRaw = msg.receivedTime ?? msg.sentDateInGMT ?? Date.now();
  const receivedMs = Number(receivedRaw);
  const dateIso = Number.isFinite(receivedMs)
    ? new Date(receivedMs).toISOString()
    : new Date().toISOString();

  return {
    id: encodeMessageId({
      folderId: String(msg.folderId ?? folderId),
      messageId: String(msg.messageId ?? msg.id ?? ""),
    }),
    threadId: msg.threadId ? String(msg.threadId) : undefined,
    from: fromEntry?.email ?? "",
    fromName: fromEntry?.name ?? "",
    to: toEntries.map((r) => r.email),
    cc: ccEntries.map((r) => r.email),
    toRecipients: toEntries,
    ccRecipients: ccEntries,
    subject: decodeHTML(msg.subject ?? "") || "(no subject)",
    snippet: decodeHTML(msg.summary ?? msg.shortSummary ?? "").trim(),
    date: dateIso,
    isRead: status !== "0",
    isStarred: flagid !== "" && flagid !== "flag_not_set",
    hasAttachments: msg.hasAttachment === undefined ? undefined : String(msg.hasAttachment) !== "0",
    labels: [],
    provider: "zoho",
    folder,
  };
}

async function listMessages(
  session: ZohoSession,
  folder: MailFolder,
  pageToken?: string,
  max = 50,
): Promise<MessagesResponse> {
  const acc = await loadAccount(session);
  const folderId = resolveFolderId(acc, folder);
  if (!folderId) {
    console.warn(
      `[zoho-mail] listMessages: no folderId for "${folder}" (known: ${Object.keys(acc.folderIds).length})`,
    );
    return { emails: [] };
  }

  const start = pageToken ? Number(pageToken) : 1;
  const limit = Math.min(Math.max(max, 1), 200);

  const path = `/accounts/${acc.accountId}/messages/view?folderId=${folderId}&start=${start}&limit=${limit}`;
  const res = await zohoFetch(session, path);
  const data = await res.json();
  const items: ZohoMessage[] = data?.data ?? [];
  const emails = items.map((m) => zohoMessageToEmail(m, folder, folderId));

  const nextPageToken = items.length >= limit ? String(start + items.length) : undefined;

  return { emails, nextPageToken };
}

interface MessageContent {
  bodyHtml: string;
  bodyText: string;
  folderId?: string;
}

async function fetchMessageContent(
  session: ZohoSession,
  accountId: string,
  folderId: string,
  messageId: string,
): Promise<MessageContent> {
  const res = await zohoFetch(
    session,
    `/accounts/${accountId}/folders/${folderId}/messages/${messageId}/content`,
  );
  const data = await res.json();
  const content = data?.data?.content ?? data?.content ?? "";
  return {
    bodyHtml: typeof content === "string" ? content : "",
    bodyText: "",
    folderId,
  };
}

async function fetchEnvelope(
  session: ZohoSession,
  acc: AccountCache,
  id: string,
): Promise<MailEnvelope> {
  const ref = decodeMessageId(id);
  const res = await zohoFetch(
    session,
    `/accounts/${acc.accountId}/folders/${ref.folderId}/messages/${ref.messageId}/details`,
  );
  const data = await res.json();
  const msg: ZohoMessage = { folderId: ref.folderId, ...(data?.data ?? data) };
  return { ...zohoMessageToEmail(msg, folderOfMessage(acc, msg), ref.folderId), id };
}

async function getEnvelopes(session: ZohoSession, ids: string[]): Promise<MailEnvelope[]> {
  const acc = await loadAccount(session);
  const found = await Promise.all(
    ids.map(async (id) => {
      try {
        return await fetchEnvelope(session, acc, id);
      } catch (err) {
        if (statusOf(err) === 404) return null;
        throw err;
      }
    }),
  );
  return found.filter((envelope) => envelope !== null);
}

async function getMessage(session: ZohoSession, id: string): Promise<Partial<Email>> {
  const ref = decodeMessageId(id);
  const acc = await loadAccount(session);
  const [envelope, content] = await Promise.all([
    fetchEnvelope(session, acc, id),
    fetchMessageContent(session, acc.accountId, ref.folderId, ref.messageId),
  ]);
  return { ...envelope, bodyHtml: content.bodyHtml, bodyText: content.bodyText };
}

async function createDraft(session: ZohoSession, payload: DraftPayload): Promise<{ id: string }> {
  const acc = await loadAccount(session);
  const body: Record<string, unknown> = {
    fromAddress: acc.fromAddress,
    toAddress: payload.to.join(","),
    subject: payload.subject,
    content: payload.bodyHtml,
    mailFormat: "html",
    mode: "draft",
  };
  if (payload.cc?.length) body.ccAddress = payload.cc.join(",");
  if (payload.bcc?.length) body.bccAddress = payload.bcc.join(",");

  const res = await zohoFetch(session, `/accounts/${acc.accountId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  const messageId = String(data?.data?.messageId ?? data?.data?.id ?? data?.messageId ?? "");
  if (!messageId) throw new Error("Zoho returned no draft id");
  const folderId = String(data?.data?.folderId ?? requireFolderId(acc, "drafts"));
  return { id: encodeMessageId({ folderId, messageId }) };
}

async function updateDraft(
  session: ZohoSession,
  draftId: string,
  payload: DraftPayload,
): Promise<{ id: string }> {
  const created = await createDraft(session, payload);
  await deleteDraft(session, draftId).catch(() => {});
  return created;
}

async function deleteDraft(session: ZohoSession, draftId: string): Promise<void> {
  const acc = await loadAccount(session);
  const { folderId, messageId } = decodeMessageId(draftId);
  await zohoFetch(
    session,
    `/accounts/${acc.accountId}/folders/${folderId}/messages/${messageId}?expunge=true`,
    { method: "DELETE" },
  );
}

async function sendMessage(
  session: ZohoSession,
  payload: DraftPayload,
): Promise<{ id: string | null }> {
  const acc = await loadAccount(session);

  const attachmentRefs = await uploadAttachments(session, acc, payload.attachments ?? []);

  const body: Record<string, unknown> = {
    fromAddress: acc.fromAddress,
    toAddress: payload.to.join(","),
    subject: payload.subject,
    content: payload.bodyHtml,
    mailFormat: "html",
  };
  if (payload.cc?.length) body.ccAddress = payload.cc.join(",");
  if (payload.bcc?.length) body.bccAddress = payload.bcc.join(",");
  if (attachmentRefs.length > 0) body.attachments = attachmentRefs;

  const replyTarget = payload.replyToMessageId
    ? decodeMessageId(payload.replyToMessageId).messageId
    : null;
  if (replyTarget) body.action = "reply";

  const res = await zohoFetch(
    session,
    replyTarget
      ? `/accounts/${acc.accountId}/messages/${replyTarget}`
      : `/accounts/${acc.accountId}/messages`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const json: unknown = await res.json().catch(() => null);
  const messageId = isRecord(json) && isRecord(json.data) ? json.data.messageId : undefined;
  const sentId = resolveFolderId(acc, "sent");
  return {
    id:
      sentId && (typeof messageId === "string" || typeof messageId === "number")
        ? encodeMessageId({ folderId: sentId, messageId: String(messageId) })
        : null,
  };
}

async function uploadAttachments(
  session: ZohoSession,
  acc: AccountCache,
  attachments: NonNullable<DraftPayload["attachments"]>,
): Promise<{ storeName: string; attachmentPath: string; attachmentName: string }[]> {
  if (attachments.length === 0) return [];
  const form = new FormData();
  for (const att of attachments) {
    const buffer = Buffer.from(att.contentBase64, "base64");
    form.append("attach", new Blob([new Uint8Array(buffer)], { type: att.mimeType }), att.filename);
  }
  const res = await zohoFetch(
    session,
    `/accounts/${acc.accountId}/messages/attachments?uploadType=multipart&isInline=false`,
    { method: "POST", body: form },
  );
  const uploaded: unknown = await res.json();
  const data = isRecord(uploaded) ? uploaded.data : undefined;
  const refs: ZohoUploadedAttachment[] = Array.isArray(data) ? data : [];
  if (refs.length !== attachments.length) {
    throw new Error(
      `Zoho stored ${refs.length} of ${attachments.length} attachment${attachments.length === 1 ? "" : "s"}`,
    );
  }
  return refs.map((ref, index) => ({
    storeName: ref.storeName ?? "",
    attachmentPath: ref.attachmentPath ?? "",
    attachmentName: ref.attachmentName ?? attachments[index]?.filename ?? "attachment",
  }));
}

type ZohoUpdate =
  | { mode: "markAsRead" | "markAsUnread" }
  | { mode: "setFlag"; flagid: "important" | "flag_not_set" }
  | { mode: "moveMessage"; destfolderId: string };

async function modifyMessages(
  session: ZohoSession,
  ids: string[],
  update: ZohoUpdate,
): Promise<void> {
  if (ids.length === 0) return;
  const acc = await loadAccount(session);
  await zohoFetch(session, `/accounts/${acc.accountId}/updatemessage`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...update,
      messageId: ids.map((id) => decodeMessageId(id).messageId),
    }),
  });
}

async function trashMessages(session: ZohoSession, ids: string[]): Promise<void> {
  const acc = await loadAccount(session);
  await modifyMessages(session, ids, {
    mode: "moveMessage",
    destfolderId: requireFolderId(acc, "trash"),
  });
}

async function moveTo(session: ZohoSession, id: string, folder: MailFolder): Promise<string> {
  const acc = await loadAccount(session);
  const destfolderId = requireFolderId(acc, folder);
  const { messageId } = decodeMessageId(id);
  await zohoFetch(session, `/accounts/${acc.accountId}/updatemessage`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "moveMessage", messageId: [messageId], destfolderId }),
  });
  return encodeMessageId({ folderId: destfolderId, messageId });
}

async function trashedIds(session: ZohoSession, ids: string[]): Promise<Map<string, string>> {
  const acc = await loadAccount(session);
  const trashId = requireFolderId(acc, "trash");
  const moved = new Map<string, string>();
  for (const id of ids) {
    const next = encodeMessageId({ folderId: trashId, messageId: decodeMessageId(id).messageId });
    if (next !== id) moved.set(id, next);
  }
  return moved;
}

async function starMessage(session: ZohoSession, id: string, starred: boolean): Promise<void> {
  await modifyMessages(session, [id], {
    mode: "setFlag",
    flagid: starred ? "important" : "flag_not_set",
  });
}

async function markRead(session: ZohoSession, id: string, read: boolean): Promise<void> {
  await modifyMessages(session, [id], { mode: read ? "markAsRead" : "markAsUnread" });
}

async function batchMarkRead(session: ZohoSession, ids: string[], read: boolean): Promise<void> {
  await modifyMessages(session, ids, { mode: read ? "markAsRead" : "markAsUnread" });
}

async function deleteMessage(session: ZohoSession, id: string): Promise<string> {
  const moved = await trashedIds(session, [id]);
  await trashMessages(session, [id]);
  return moved.get(id) ?? id;
}

async function restoreMessage(session: ZohoSession, id: string): Promise<string> {
  return moveTo(session, id, "inbox");
}

async function archiveMessage(session: ZohoSession, id: string): Promise<string> {
  return moveTo(session, id, "archive");
}

async function batchDelete(session: ZohoSession, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const moved = await trashedIds(session, ids);
  await trashMessages(session, ids);
  return moved;
}

async function listAllInFolder(session: ZohoSession, folder: MailFolder): Promise<string[]> {
  const ids: string[] = [];
  let start = 1;
  const limit = 200;
  while (true) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each page starts where the previous page ended
    const res = await listMessages(session, folder, String(start), limit);
    for (const e of res.emails) ids.push(e.id);
    if (!res.nextPageToken || res.emails.length === 0) break;
    start = Number(res.nextPageToken);
    if (start > 5000) break;
  }
  return ids;
}

function folderOfMessage(acc: AccountCache, msg: ZohoMessage): MailFolder {
  const folderId = String(msg.folderId ?? "");
  const name = Object.entries(acc.folderIds).find(([, id]) => id === folderId)?.[0];
  if (!name) return "inbox";
  return (
    keysOf(FOLDER_NAMES).find((folder) =>
      FOLDER_NAMES[folder].some((c) => c.toLowerCase() === name),
    ) ?? "inbox"
  );
}

const ZOHO_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function zohoDate(ms: number): string {
  const date = new Date(ms);
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${day}-${ZOHO_MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()}`;
}

const ZOHO_TEXT_KEYS: Record<string, string> = {
  from: "sender",
  to: "to",
  cc: "cc",
  subject: "subject",
  filename: "fileName",
};

function zohoValue(text: string): string {
  return /\s/.test(text) ? `"${text.replaceAll('"', "")}"` : text;
}

function zohoDialect(timeZone: string): Dialect<string> {
  return {
    leaf(tag: TagToken) {
      const key = tagKey(tag);
      const text = tagText(tag) ?? "";
      if (key === "after" || key === "before" || key === "on") {
        const span = parseSearchDate(text, timeZone);
        if (!span) return null;
        if (key === "after") {
          return { native: `fromDate:${zohoDate(span.start)}`, exact: false };
        }
        if (key === "before") {
          return { native: `toDate:${zohoDate(span.start)}`, exact: false };
        }
        return {
          native: `fromDate:${zohoDate(span.start)}::toDate:${zohoDate(span.start)}`,
          exact: false,
        };
      }
      if (!isPlainTerm(tag)) return null;
      if (key === null) return { native: `entire:${zohoValue(text)}`, exact: true };
      const param = ZOHO_TEXT_KEYS[key];
      if (param) return { native: `${param}:${zohoValue(text)}`, exact: true };
      const value = text.toLowerCase();
      if (key === "has" && value === "attachment") {
        return { native: "has:attachment", exact: true };
      }
      if (key === "mail-folder" && isMailFolder(value)) {
        const name = FOLDER_NAMES[value][0];
        return name ? { native: `in:${name}`, exact: false } : null;
      }
      return null;
    },
    and: (parts) => parts.join("::"),
    or: () => null,
    not: () => null,
  };
}

async function searchAst(
  session: ZohoSession,
  astSearch: AstSearch<Email>,
): Promise<MessagesResponse> {
  const plan = planPushdown(astSearch.query, compileWith(zohoDialect(astSearch.timeZone)));
  if (plan.native.length === 0) {
    const page = await listMessages(session, "inbox", astSearch.cursor, SEARCH_PAGE_SIZE);
    return {
      emails: await astSearch.accept(plan.residual, page.emails),
      nextPageToken: page.nextPageToken,
    };
  }
  const acc = await loadAccount(session);
  const start = astSearch.cursor ? Number(astSearch.cursor) : 1;
  const key = encodeURIComponent(plan.native.join("::"));
  const path = `/accounts/${acc.accountId}/messages/search?searchKey=${key}&start=${start}&limit=${SEARCH_PAGE_SIZE}`;
  const res = await zohoFetch(session, path);
  const data = await res.json();
  const items: ZohoMessage[] = data?.data ?? [];
  const emails = items.map((m) =>
    zohoMessageToEmail(m, folderOfMessage(acc, m), requireFolderId(acc, "inbox")),
  );
  return {
    emails: await astSearch.accept(plan.residual, emails),
    nextPageToken: items.length >= SEARCH_PAGE_SIZE ? String(start + items.length) : undefined,
  };
}

async function search(session: ZohoSession, query: string, limit = 25): Promise<MessagesResponse> {
  const acc = await loadAccount(session);
  const path = `/accounts/${acc.accountId}/messages/search?searchKey=${encodeURIComponent(query)}&start=1&limit=${limit}`;
  const res = await zohoFetch(session, path);
  const data = await res.json();
  const items: ZohoMessage[] = data?.data ?? [];
  return {
    emails: items.map((m) => zohoMessageToEmail(m, "inbox", requireFolderId(acc, "inbox"))),
  };
}

async function getHeaders(
  session: ZohoSession,
  id: string,
  names: string[],
): Promise<MessageHeaders> {
  return headersFromRaw(rawText(await getRaw(session, id)), names);
}

async function getUnsubscribeInfo(
  session: ZohoSession,
  id: string,
): Promise<UnsubscribeInfo | null> {
  const mime = rawText(await getRaw(session, id));

  const headerBlock = mime.split(/\r?\n\r?\n/, 1)[0] ?? "";
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  const find = (name: string) => {
    const m = unfolded.match(new RegExp(`^${name}:[ \\t]*(.+)$`, "im"));
    return m?.[1]?.trim();
  };
  const listUnsubscribe = find("List-Unsubscribe");
  if (!listUnsubscribe) return null;
  return {
    listUnsubscribe,
    listUnsubscribePost: find("List-Unsubscribe-Post"),
  };
}

async function getRaw(session: ZohoSession, encodedId: string): Promise<Buffer> {
  const { folderId, messageId: id } = decodeMessageId(encodedId);
  const acc = await loadAccount(session);
  const base = await zohoBaseUrl(session);

  const candidates: { url: string; note: string }[] = [
    {
      url: `${base}/accounts/${acc.accountId}/messages/${id}/originalmessage`,
      note: "no-folder",
    },
    {
      url: `${base}/accounts/${acc.accountId}/folders/${folderId}/messages/${id}/originalmessage`,
      note: `folder=${folderId}`,
    },
    {
      url: `${base}/accounts/${acc.accountId}/messages/${id}/emlview`,
      note: "emlview",
    },
  ];

  const attempts: string[] = [];
  for (const c of candidates) {
    try {
      /* oxlint-disable eslint/no-await-in-loop -- tries each raw-message endpoint in order and stops at the first that returns content */
      const res = await fetch(c.url, { headers: authHeaders(session) });
      if (res.ok) {
        const bytes = Buffer.from(await res.arrayBuffer());
        /* oxlint-enable eslint/no-await-in-loop */
        if (bytes.length === 0) {
          attempts.push(`${c.note}:empty`);
          continue;
        }

        const text = bytes.toString("utf8");
        const trimmed = text.trimStart();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          try {
            const parsed: { data?: string | ZohoRawMessage } = JSON.parse(text);
            const data = parsed.data;
            const mime =
              typeof data === "string"
                ? data
                : data
                  ? (data.content ??
                    data.originalMessage ??
                    data.mailContent ??
                    data.rawMessage ??
                    "")
                  : text;
            if (!mime) {
              attempts.push(`${c.note}:empty-json`);
              continue;
            }
            return Buffer.from(mime, "utf8");
          } catch {}
        }
        return bytes;
      }
      attempts.push(`${c.note}:${res.status}`);
    } catch (err) {
      attempts.push(`${c.note}:${err instanceof Error ? err.message.slice(0, 40) : "err"}`);
    }
  }

  try {
    const detailsRes = await fetch(
      `${base}/accounts/${acc.accountId}/folders/${folderId}/messages/${id}/details`,
      { headers: authHeaders(session) },
    );
    const contentRes = await fetch(
      `${base}/accounts/${acc.accountId}/folders/${folderId}/messages/${id}/content`,
      { headers: authHeaders(session) },
    );
    if (detailsRes.ok && contentRes.ok) {
      const details = await detailsRes.json();
      const content = await contentRes.json();
      const m: ZohoMessage = details?.data ?? details ?? {};
      const body = String(content?.data?.content ?? content?.content ?? "");
      const header = (k: string, v: ZohoValue | undefined) => (v ? `${k}: ${String(v)}\r\n` : "");
      const mime =
        header("From", m.fromAddress ?? m.sender) +
        header("To", m.toAddress) +
        header("Cc", m.ccAddress) +
        header("Subject", m.subject) +
        header("Date", m.receivedTime) +
        header("Message-ID", m.messageId) +
        header(
          "Content-Type",
          m.mailFormat === "html" ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
        ) +
        "\r\n" +
        body;
      return Buffer.from(mime, "utf8");
    }
  } catch {}

  throw new Error(
    `Zoho raw fetch failed (attempts: ${attempts.slice(0, 6).join(", ")}${
      attempts.length > 6 ? "…" : ""
    })`,
  );
}

async function getThread(session: ZohoSession, threadId: string): Promise<Email[]> {
  const acc = await loadAccount(session);
  const path = `/accounts/${acc.accountId}/messages/view?threadId=${threadId}&start=1&limit=50`;
  const res = await zohoFetch(session, path);
  const data = await res.json();
  const items: ZohoMessage[] = data?.data ?? [];
  return items.map((m) => zohoMessageToEmail(m, "inbox", requireFolderId(acc, "inbox")));
}

async function listAttachments(
  session: ZohoSession,
  id: string,
): Promise<{ id: string; filename: string; mimeType: string; size: number }[]> {
  const { folderId, messageId } = decodeMessageId(id);
  const acc = await loadAccount(session);
  const res = await zohoFetch(
    session,
    `/accounts/${acc.accountId}/folders/${folderId}/messages/${messageId}/attachmentinfo`,
  );
  const data = await res.json();
  const list: ZohoAttachmentInfo[] = data?.data?.attachments ?? data?.attachments ?? [];
  return list.map((a) => ({
    id: String(a.attachmentId ?? a.partId ?? ""),
    filename: a.attachmentName ?? a.fileName ?? "attachment",
    mimeType: a.contentType ?? "application/octet-stream",
    size: Number(a.size ?? 0),
  }));
}

async function downloadAttachment(
  session: ZohoSession,
  id: string,
  attachmentId: string,
): Promise<{ buffer: Buffer; mimeType: string }> {
  const { folderId, messageId } = decodeMessageId(id);
  const acc = await loadAccount(session);
  const res = await zohoFetch(
    session,
    `/accounts/${acc.accountId}/folders/${folderId}/messages/${messageId}/attachments/${encodeURIComponent(attachmentId)}`,
    { headers: { Accept: "application/octet-stream" } },
  );
  const buf = Buffer.from(await res.arrayBuffer());
  const mimeType = res.headers.get("content-type") ?? "application/octet-stream";
  return { buffer: buf, mimeType };
}
