import { Client, ResponseType } from "@microsoft/microsoft-graph-client";
import type {
  Attachment as GraphAttachment,
  MailFolder as GraphMailFolder,
  Message,
  Recipient,
} from "@microsoft/microsoft-graph-types";

import { bind } from "@/lib/bind";
import { ProviderError } from "@/lib/errors/provider-error";
import { followGraphLink } from "@/lib/graph-link";
import { errorStatus } from "@/lib/token-map";
import { isPlainTerm, type TagToken, tagKey, tagText } from "@/search/ast";
import {
  compileWith,
  type Dialect,
  planPushdown,
  topLevelValues,
  withoutTopLevel,
} from "@/search/pushdown";
import { type AstSearch, SEARCH_PAGE_SIZE } from "@/search/types";
import {
  type Attachment,
  type DraftPayload,
  type Email,
  isMailFolder,
  type MailFolder,
  type MessagesResponse,
  type UnsubscribeInfo,
} from "@/types/mail";

import type { MailAdapter, MailChanges, MailEnvelope } from "../adapter";
import { type MessageHeaders, pickHeaders } from "../headers";

export function microsoftMail(accessToken: string): MailAdapter {
  return bind<MailAdapter, string>(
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
      inboxUnread,
      changes,
    },
    accessToken,
  );
}

const FOLDER_MAP: Record<MailFolder, string> = {
  inbox: "inbox",
  sent: "sentitems",
  drafts: "drafts",
  starred: "inbox",
  trash: "deleteditems",
  archive: "archive",
  spam: "junkemail",
};

async function inboxUnread(accessToken: string): Promise<number> {
  const folder: GraphMailFolder = await getGraphClient(accessToken)
    .api(`/me/mailFolders/${FOLDER_MAP.inbox}`)
    .select("unreadItemCount")
    .get();
  return folder.unreadItemCount ?? 0;
}

const DELTA_PAGES = 20;

interface DeltaPage {
  value?: { id?: string; "@removed"?: unknown }[];
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
}

async function changes(
  accessToken: string,
  folder: MailFolder,
  cursor: string | null,
): Promise<MailChanges | null> {
  if (folder === "starred") return null;
  const client = getGraphClient(accessToken);
  let url =
    cursor ??
    `/me/mailFolders/${FOLDER_MAP[folder]}/messages/delta?$select=id&$filter=receivedDateTime ge ${new Date().toISOString()}`;
  const ids: string[] = [];
  try {
    for (let page = 0; page < DELTA_PAGES; page += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each delta page needs the previous page's link
      const res: DeltaPage = await client.api(url).get();
      if (cursor) {
        for (const item of res.value ?? []) if (item.id && !item["@removed"]) ids.push(item.id);
      }
      const next = res["@odata.nextLink"];
      if (!next) return { cursor: res["@odata.deltaLink"] ?? url, ids };
      url = next;
    }
  } catch (err) {
    if (errorStatus(err) === 410) return { cursor: "", ids: [], expired: true };
    throw err;
  }
  return { cursor: url, ids };
}

interface MessagePage {
  value?: Message[];
  "@odata.nextLink"?: string;
}

const LIST_SELECT =
  "id,conversationId,internetMessageId,subject,bodyPreview,from,toRecipients,ccRecipients,replyTo,receivedDateTime,createdDateTime,isRead,flag,hasAttachments";

const EARLIEST_RECEIVED = "1900-01-01T00:00:00Z";

const THREAD_PAGE_SIZE = 100;

function getGraphClient(accessToken: string): Client {
  return Client.init({
    authProvider: (done) => done(null, accessToken),
  });
}

function odataString(value: string): string {
  return value.replaceAll("'", "''");
}

function recipients(list: Recipient[] | undefined | null) {
  return (list ?? [])
    .map((r) => ({
      email: r.emailAddress?.address ?? "",
      name: r.emailAddress?.name || undefined,
    }))
    .filter((r) => r.email);
}

function msMessageToEmail(msg: Message, folder: MailFolder): Email {
  if (!msg.id) throw new Error("Microsoft Graph returned a message without an id");
  const toEntries = recipients(msg.toRecipients);
  const ccEntries = recipients(msg.ccRecipients);

  return {
    id: msg.id,
    threadId: msg.conversationId ?? undefined,
    messageIdHeader: msg.internetMessageId ?? undefined,
    from: msg.from?.emailAddress?.address ?? "",
    fromName: msg.from?.emailAddress?.name ?? "",
    to: toEntries.map((r) => r.email),
    cc: ccEntries.map((r) => r.email),
    toRecipients: toEntries,
    ccRecipients: ccEntries,
    replyTo: recipients(msg.replyTo),
    subject: msg.subject || "(no subject)",
    snippet: msg.bodyPreview ?? "",
    date: msg.receivedDateTime ?? msg.createdDateTime ?? "",
    isRead: msg.isRead ?? false,
    isStarred: msg.flag?.flagStatus === "flagged",
    provider: "microsoft",
    folder,
    hasAttachments: msg.hasAttachments ?? undefined,
  };
}

function firstFolderPage(client: Client, folder: MailFolder, top: number): Promise<MessagePage> {
  if (folder === "starred") {
    return client
      .api("/me/messages")
      .select(LIST_SELECT)
      .filter(`receivedDateTime ge ${EARLIEST_RECEIVED} and flag/flagStatus eq 'flagged'`)
      .orderby("receivedDateTime desc")
      .top(top)
      .get();
  }
  return client
    .api(`/me/mailFolders/${FOLDER_MAP[folder]}/messages`)
    .select(LIST_SELECT)
    .orderby("receivedDateTime desc")
    .top(top)
    .get();
}

async function listMessages(
  accessToken: string,
  folder: MailFolder,
  pageToken?: string,
  top = 50,
): Promise<MessagesResponse> {
  const client = getGraphClient(accessToken);
  const data = pageToken
    ? await followGraphLink<MessagePage>(client, pageToken)
    : await firstFolderPage(client, folder, top);
  return {
    emails: (data.value ?? []).map((m) => msMessageToEmail(m, folder)),
    nextPageToken: data["@odata.nextLink"],
  };
}

function msEnvelope(msg: Message): MailEnvelope {
  const envelope: MailEnvelope = msMessageToEmail(msg, "inbox");
  delete envelope.folder;
  return envelope;
}

async function getEnvelopes(accessToken: string, ids: string[]): Promise<MailEnvelope[]> {
  const bodies = await graphBatch(
    getGraphClient(accessToken),
    ids.map((id) => ({ method: "GET", url: `/me/messages/${id}?$select=${LIST_SELECT}` })),
    { missingOk: true },
  );
  return bodies.flatMap((body) =>
    isGraphMessage(body) && body.id ? [{ ...msEnvelope(body), id: body.id }] : [],
  );
}

function isGraphMessage(body: unknown): body is Message {
  return typeof body === "object" && body !== null && "id" in body;
}

async function getMessage(accessToken: string, id: string): Promise<Partial<Email>> {
  const msg: Message = await getGraphClient(accessToken)
    .api(`/me/messages/${id}`)
    .select(`${LIST_SELECT},body,bccRecipients`)
    .get();

  const bcc = (msg.bccRecipients ?? [])
    .map((r) => r.emailAddress?.address)
    .filter((address): address is string => !!address);
  return {
    ...msEnvelope({ ...msg, id: msg.id ?? id }),
    id: msg.id ?? id,
    ...(bcc.length > 0 && { bcc }),
    bodyHtml: msg.body?.contentType === "html" ? (msg.body.content ?? undefined) : undefined,
    bodyText: msg.body?.contentType === "text" ? (msg.body.content ?? undefined) : undefined,
  };
}

function toRecipientList(addresses: string[] | undefined) {
  return (addresses ?? []).map((address) => ({ emailAddress: { address } }));
}

function msFileAttachments(payload: DraftPayload) {
  return (payload.attachments ?? []).map((a) => ({
    "@odata.type": "#microsoft.graph.fileAttachment",
    name: a.filename,
    contentType: a.mimeType,
    contentBytes: a.contentBase64,
  }));
}

function msMessageBody(payload: DraftPayload) {
  const attachments = msFileAttachments(payload);

  return {
    subject: payload.subject,
    body: { contentType: "HTML", content: payload.bodyHtml },
    toRecipients: toRecipientList(payload.to),
    ccRecipients: toRecipientList(payload.cc),
    bccRecipients: toRecipientList(payload.bcc),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

async function createReplyDraft(
  client: Client,
  replyToMessageId: string,
  payload: DraftPayload,
): Promise<string | null> {
  let draft: Message;
  try {
    draft = await client.api(`/me/messages/${replyToMessageId}/createReply`).post({});
  } catch (err) {
    if (errorStatus(err) === 404) return null;
    throw err;
  }
  if (!draft.id) throw new Error("Microsoft Graph returned no draft id");
  const draftId = draft.id;
  try {
    await client.api(`/me/messages/${draftId}`).patch({
      subject: payload.subject,
      body: { contentType: "HTML", content: payload.bodyHtml },
      toRecipients: toRecipientList(payload.to),
      ccRecipients: toRecipientList(payload.cc),
      bccRecipients: toRecipientList(payload.bcc),
    });
    await Promise.all(
      msFileAttachments(payload).map((attachment) =>
        client.api(`/me/messages/${draftId}/attachments`).post(attachment),
      ),
    );
  } catch (err) {
    await client
      .api(`/me/messages/${draftId}`)
      .delete()
      .catch(() => {});
    throw err;
  }
  return draftId;
}

async function createDraft(accessToken: string, payload: DraftPayload): Promise<{ id: string }> {
  const client = getGraphClient(accessToken);
  if (payload.replyToMessageId) {
    const id = await createReplyDraft(client, payload.replyToMessageId, payload);
    if (id) return { id };
  }
  const data: Message = await client.api("/me/messages").post(msMessageBody(payload));

  if (!data.id) throw new Error("Microsoft Graph returned no draft id");
  return { id: data.id };
}

async function updateDraft(
  accessToken: string,
  draftId: string,
  payload: DraftPayload,
): Promise<{ id: string }> {
  await getGraphClient(accessToken)
    .api(`/me/messages/${draftId}`)
    .patch({
      subject: payload.subject,
      body: { contentType: "HTML", content: payload.bodyHtml },
      toRecipients: toRecipientList(payload.to),
      ccRecipients: toRecipientList(payload.cc),
      bccRecipients: toRecipientList(payload.bcc),
    });
  return { id: draftId };
}

async function deleteDraft(accessToken: string, draftId: string): Promise<void> {
  await getGraphClient(accessToken).api(`/me/messages/${draftId}`).delete();
}

async function sendMessage(
  accessToken: string,
  payload: DraftPayload,
): Promise<{ id: string | null }> {
  const client = getGraphClient(accessToken);
  if (payload.replyToMessageId) {
    const draftId = await createReplyDraft(client, payload.replyToMessageId, payload);
    if (draftId) {
      await client.api(`/me/messages/${draftId}/send`).post(null);
      return { id: null };
    }
  }
  await client.api("/me/sendMail").post({ message: msMessageBody(payload) });
  return { id: null };
}

function receivedAt(email: Email): number {
  return Date.parse(email.date) || 0;
}

async function getThread(accessToken: string, conversationId: string): Promise<Email[]> {
  const client = getGraphClient(accessToken);
  const messages: Message[] = [];
  let data: MessagePage = await client
    .api("/me/messages")
    .select(LIST_SELECT)
    .filter(`conversationId eq '${odataString(conversationId)}'`)
    .top(THREAD_PAGE_SIZE)
    .get();
  while (true) {
    messages.push(...(data.value ?? []));
    const next = data["@odata.nextLink"];
    if (!next) break;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each page comes from the previous page's nextLink
    data = await client.api(next).get();
  }

  return messages
    .map((m) => msMessageToEmail(m, "inbox"))
    .toSorted((a, b) => receivedAt(a) - receivedAt(b));
}

async function getHeaders(
  accessToken: string,
  id: string,
  names: string[],
): Promise<MessageHeaders> {
  const msg: Message = await getGraphClient(accessToken)
    .api(`/me/messages/${id}`)
    .select("internetMessageHeaders")
    .get();
  return pickHeaders(msg.internetMessageHeaders ?? [], names);
}

async function getUnsubscribeInfo(
  accessToken: string,
  id: string,
): Promise<UnsubscribeInfo | null> {
  const msg: Message = await getGraphClient(accessToken)
    .api(`/me/messages/${id}`)
    .select("internetMessageHeaders")
    .get();

  const headers = msg.internetMessageHeaders ?? [];
  const find = (name: string) =>
    headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? undefined;

  const listUnsubscribe = find("List-Unsubscribe");
  if (!listUnsubscribe) return null;
  return {
    listUnsubscribe,
    listUnsubscribePost: find("List-Unsubscribe-Post"),
  };
}

async function getRaw(accessToken: string, id: string): Promise<Buffer> {
  const mime: ArrayBuffer = await getGraphClient(accessToken)
    .api(`/me/messages/${id}/$value`)
    .responseType(ResponseType.ARRAYBUFFER)
    .get();

  return Buffer.from(mime);
}

async function move(accessToken: string, id: string, destinationId: string): Promise<string> {
  const moved: { id?: string } = await getGraphClient(accessToken)
    .api(`/me/messages/${id}/move`)
    .post({ destinationId });
  return moved.id ?? id;
}

async function deleteMessage(accessToken: string, id: string): Promise<string> {
  return move(accessToken, id, "deleteditems");
}

async function restoreMessage(accessToken: string, id: string): Promise<string> {
  return move(accessToken, id, "inbox");
}

async function archiveMessage(accessToken: string, id: string): Promise<string> {
  return move(accessToken, id, "archive");
}

async function starMessage(accessToken: string, id: string, starred: boolean): Promise<void> {
  await getGraphClient(accessToken)
    .api(`/me/messages/${id}`)
    .patch({ flag: { flagStatus: starred ? "flagged" : "notFlagged" } });
}

async function markRead(accessToken: string, id: string, read: boolean): Promise<void> {
  await getGraphClient(accessToken).api(`/me/messages/${id}`).patch({ isRead: read });
}

async function batchMarkRead(accessToken: string, ids: string[], read: boolean): Promise<void> {
  await graphBatch(
    getGraphClient(accessToken),
    ids.map((id) => ({ method: "PATCH", url: `/me/messages/${id}`, body: { isRead: read } })),
  );
}

function kqlValue(text: string): string {
  return /[\s:()"]/.test(text) ? `"${text.replaceAll('"', "")}"` : text;
}

const KQL_TEXT_KEYS: Record<string, string> = {
  from: "from",
  to: "to",
  cc: "cc",
  subject: "subject",
  filename: "attachment",
};

const kqlDialect: Dialect<string> = {
  leaf(tag: TagToken) {
    if (!isPlainTerm(tag)) return null;
    const key = tagKey(tag);
    const text = tagText(tag) ?? "";
    if (key === null) return { native: kqlValue(text), exact: true };
    const property = KQL_TEXT_KEYS[key];
    if (property) return { native: `${property}:${kqlValue(text)}`, exact: true };
    if (key === "has" && text.toLowerCase() === "attachment") {
      return { native: "hasAttachments:true", exact: true };
    }
    return null;
  },
  and: (parts) => parts.join(" AND "),
  or: (parts) => `(${parts.join(" OR ")})`,
  not: (part) => (/\s/.test(part) ? `NOT (${part})` : `NOT ${part}`),
};

async function searchAst(
  accessToken: string,
  astSearch: AstSearch<Email>,
): Promise<MessagesResponse> {
  const folder = endpointFolder(astSearch.query);
  const query = folder ? withoutTopLevel(astSearch.query, "mail-folder") : astSearch.query;
  const plan = planPushdown(query, compileWith(kqlDialect));

  if (plan.native.length === 0) {
    const page = await listMessages(
      accessToken,
      folder ?? "inbox",
      astSearch.cursor,
      SEARCH_PAGE_SIZE,
    );
    return {
      emails: await astSearch.accept(plan.residual, page.emails),
      nextPageToken: page.nextPageToken,
    };
  }

  const kql = plan.native.join(" AND ").replaceAll('"', '\\"');
  const client = getGraphClient(accessToken);
  const data: MessagePage = astSearch.cursor
    ? await followGraphLink<MessagePage>(client, astSearch.cursor)
    : await client
        .api(folder ? `/me/mailFolders/${FOLDER_MAP[folder]}/messages` : "/me/messages")
        .select(LIST_SELECT)
        .search(`"${kql}"`)
        .top(SEARCH_PAGE_SIZE)
        .get();
  const emails = (data.value ?? []).map((m) => msMessageToEmail(m, folder ?? "inbox"));
  return {
    emails: await astSearch.accept(plan.residual, emails),
    nextPageToken: data["@odata.nextLink"],
  };
}

function endpointFolder(query: AstSearch<Email>["query"]): MailFolder | null {
  const [value] = topLevelValues(query, "mail-folder");
  const folder = value?.toLowerCase() ?? "";
  if (folder === "starred") return null;
  return isMailFolder(folder) ? folder : null;
}

async function search(accessToken: string, query: string, top = 20): Promise<MessagesResponse> {
  const data: MessagePage = await getGraphClient(accessToken)
    .api("/me/messages")
    .select(LIST_SELECT)
    .search(`"${query.replaceAll('"', '\\"')}"`)
    .top(top)
    .get();

  return {
    emails: (data.value ?? []).map((m) => msMessageToEmail(m, "inbox")),
  };
}

async function listAllInFolder(accessToken: string, folder: MailFolder): Promise<string[]> {
  const client = getGraphClient(accessToken);
  const ids: string[] = [];

  let page: MessagePage = await client
    .api(`/me/mailFolders/${FOLDER_MAP[folder]}/messages`)
    .select("id")
    .top(500)
    .get();

  while (true) {
    for (const message of page.value ?? []) {
      if (message.id) ids.push(message.id);
    }
    const next = page["@odata.nextLink"];
    if (!next) break;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each page comes from the previous page's nextLink
    page = await client.api(next).get();
  }

  return ids;
}

interface BatchCall {
  method: "GET" | "POST" | "PATCH";
  url: string;
  body?: unknown;
}

interface BatchOptions {
  missingOk?: boolean;
}

interface BatchResponse {
  id: string;
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
}

interface GraphBatchResponse {
  responses?: BatchResponse[];
}

const BATCH_SIZE = 20;
const BATCH_ATTEMPTS = 3;
const BATCH_MAX_WAIT_SEC = 10;

function retryAfterSec(response: BatchResponse): number {
  const header = Object.entries(response.headers ?? {}).find(
    ([name]) => name.toLowerCase() === "retry-after",
  )?.[1];
  const sec = Number(header);
  return Number.isFinite(sec) && sec > 0 ? Math.min(sec, BATCH_MAX_WAIT_SEC) : 1;
}

function batchFailure(response: BatchResponse): ProviderError {
  const body = response.body === undefined ? "" : JSON.stringify(response.body);
  return new ProviderError("microsoft", response.status, body, "Microsoft Graph");
}

async function runBatchChunk(
  client: Client,
  calls: BatchCall[],
  options: BatchOptions,
): Promise<unknown[]> {
  const bodies: unknown[] = Array.from({ length: calls.length });
  let pending = new Map(calls.map((call, index) => [String(index), call]));
  for (let attempt = 1; ; attempt += 1) {
    const requests = [...pending].map(([id, call]) =>
      call.body === undefined
        ? { id, method: call.method, url: call.url }
        : {
            id,
            method: call.method,
            url: call.url,
            headers: { "Content-Type": "application/json" },
            body: call.body,
          },
    );
    // oxlint-disable-next-line eslint/no-await-in-loop -- a throttled call is sent again only after the previous attempt's wait
    const data: GraphBatchResponse = await client.api("/$batch").post({ requests });
    const throttled: BatchResponse[] = [];
    for (const response of data.responses ?? []) {
      if (response.status === 429) throttled.push(response);
      else if (response.status === 404 && options.missingOk) continue;
      else if (response.status >= 400) throw batchFailure(response);
      else bodies[Number(response.id)] = response.body;
    }
    const [firstThrottled] = throttled;
    if (!firstThrottled) return bodies;
    if (attempt >= BATCH_ATTEMPTS) throw batchFailure(firstThrottled);
    const waitSec = Math.max(...throttled.map(retryAfterSec));
    // oxlint-disable-next-line eslint/no-await-in-loop -- Graph names the wait before a throttled call may be sent again
    await new Promise((resolve) => setTimeout(resolve, waitSec * 1000));
    const retry = new Map<string, BatchCall>();
    for (const response of throttled) {
      const call = pending.get(response.id);
      if (call) retry.set(response.id, call);
    }
    pending = retry;
  }
}

async function graphBatch(
  client: Client,
  calls: BatchCall[],
  options: BatchOptions = {},
): Promise<unknown[]> {
  const bodies: unknown[] = [];
  for (let i = 0; i < calls.length; i += BATCH_SIZE) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- $batch chunks of Graph's 20-request maximum run in order and stop at the first failure
    bodies.push(...(await runBatchChunk(client, calls.slice(i, i + BATCH_SIZE), options)));
  }
  return bodies;
}

async function batchDelete(accessToken: string, ids: string[]): Promise<Map<string, string>> {
  const bodies = await graphBatch(
    getGraphClient(accessToken),
    ids.map((id) => ({
      method: "POST",
      url: `/me/messages/${id}/move`,
      body: { destinationId: "deleteditems" },
    })),
  );
  const movedIds = new Map<string, string>();
  ids.forEach((from, index) => {
    const body = bodies[index];
    const to =
      typeof body === "object" && body !== null && "id" in body && typeof body.id === "string"
        ? body.id
        : undefined;
    if (to && to !== from) movedIds.set(from, to);
  });
  return movedIds;
}

async function listAttachments(accessToken: string, id: string): Promise<Attachment[]> {
  const data: { value?: GraphAttachment[] } = await getGraphClient(accessToken)
    .api(`/me/messages/${id}/attachments`)
    .select("id,name,contentType,size")
    .get();
  return (data.value ?? []).map((a) => ({
    id: a.id ?? "",
    filename: a.name ?? "attachment",
    mimeType: a.contentType ?? "application/octet-stream",
    size: a.size ?? 0,
  }));
}

async function downloadAttachment(
  accessToken: string,
  messageId: string,
  attachmentId: string,
): Promise<{ buffer: Buffer; mimeType?: string }> {
  const bytes: ArrayBuffer = await getGraphClient(accessToken)
    .api(`/me/messages/${messageId}/attachments/${attachmentId}/$value`)
    .responseType(ResponseType.ARRAYBUFFER)
    .get();
  return { buffer: Buffer.from(bytes) };
}
