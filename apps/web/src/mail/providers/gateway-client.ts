import {
  attachmentsResponseSchema,
  emailsResponseSchema,
  errorResponseSchema,
  healthResponseSchema,
  idResponseSchema,
  idsResponseSchema,
  listResponseSchema,
  pushResponseSchema,
  unsubscribeResponseSchema,
  type WireEmail,
  wireEmailSchema,
} from "@metis/gateway-contract/wire";
import { z } from "zod";

import type { GatewayConnectionCredentials } from "@/connections/types";
import { bind } from "@/lib/bind";
import { mergeHeaders } from "@/lib/headers";
import { freeText, pickText, topLevelValues, withoutTopLevel } from "@/search/pushdown";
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

import type { MailAdapter, MailEnvelope } from "../adapter";
import { headersFromRaw, type MessageHeaders } from "../headers";
import { rawText } from "../raw";

export function gatewayMail(target: GatewayTarget, from: string): MailAdapter {
  return bind<MailAdapter, GatewayTarget>(
    {
      listMessages,
      listSince,
      getMessage,
      getEnvelopes,
      sendMessage: (t, payload) => sendMessage(t, payload, from),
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
      createDraft: (t, payload) => createDraft(t, payload, from),
      updateDraft: (t, id, payload) => updateDraft(t, id, payload, from),
      deleteDraft,
      getUnsubscribeInfo,
      getHeaders,
      listAttachments,
      downloadAttachment,
    },
    target,
  );
}

const DEFAULT_PAGE_SIZE = 50;

export interface GatewayTarget {
  endpoint: string;
  token: string;
  label: string;
}

export function gatewayTarget(
  credentials: Omit<GatewayConnectionCredentials, "provider">,
): GatewayTarget {
  return {
    endpoint: credentials.endpoint,
    token: credentials.token,
    label: `The mail gateway ${credentials.server}`,
  };
}

function toEmail(wire: WireEmail): Email {
  return {
    id: wire.id,
    threadId: wire.threadId ?? wire.id,
    from: wire.from,
    fromName: wire.fromName,
    to: wire.to ?? [],
    cc: wire.cc,
    bcc: wire.bcc,
    subject: wire.subject ?? "",
    snippet: wire.snippet ?? "",
    bodyHtml: wire.bodyHtml,
    bodyText: wire.bodyText,
    date: wire.date,
    isRead: wire.isRead ?? false,
    isStarred: wire.isStarred ?? false,
    provider: "gateway",
    folder: wire.folder,
    messageIdHeader: wire.messageIdHeader,
    references: wire.references,
    attachments: wire.attachments,
    hasAttachments: wire.attachments ? wire.attachments.length > 0 : undefined,
  };
}

async function gatewayFetch(
  target: GatewayTarget,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const res = await fetch(`${target.endpoint}/v1${path}`, {
    ...init,
    headers: mergeHeaders(
      {
        Authorization: `Bearer ${target.token}`,
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
      },
      init?.headers,
    ),
    cache: "no-store",
  });

  if (!res.ok) {
    let detail = "";
    try {
      const body = errorResponseSchema.safeParse(await res.json());
      if (body.success) detail = body.data.error;
    } catch {}
    throw new GatewayResponseError(
      `${target.label} responded ${res.status}${detail ? `: ${detail}` : ""}`,
      res.status,
    );
  }

  return res;
}

class GatewayResponseError extends Error {
  readonly authenticationFailed: boolean;
  readonly httpStatus: number;

  constructor(message: string, httpStatus: number) {
    super(message);
    this.httpStatus = httpStatus;
    this.authenticationFailed = httpStatus === 401 || httpStatus === 403;
  }
}

async function gatewayJson<S extends z.ZodType>(
  schema: S,
  target: GatewayTarget,
  path: string,
  init?: RequestInit,
): Promise<z.infer<S>> {
  const res = await gatewayFetch(target, path, init);
  return schema.parse(await res.json());
}

export async function gatewayHealth(target: GatewayTarget): Promise<{
  domain: string | null;
  address: string | null;
  push: boolean;
}> {
  const body = await gatewayJson(healthResponseSchema.partial(), target, "/health");
  if (body.ok !== true) {
    throw new Error("That server did not identify itself as a Metis mailbox");
  }
  return {
    domain: body.domain ?? null,
    address: body.address ?? null,
    push: body.push === true,
  };
}

export type PushRegistration =
  | { kind: "registered"; changed: boolean }
  | { kind: "unsupported" }
  | { kind: "refused"; status: number }
  | { kind: "unreachable" };

async function pushCall(
  target: GatewayTarget,
  path: string,
  init?: RequestInit,
): Promise<Response | null> {
  try {
    return await fetch(`${target.endpoint}/v1${path}`, {
      ...init,
      headers: mergeHeaders(
        {
          Authorization: `Bearer ${target.token}`,
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
        },
        init?.headers,
      ),
      cache: "no-store",
    });
  } catch {
    return null;
  }
}

export async function registerPush(
  target: GatewayTarget,
  registration: { url: string; secret: string },
): Promise<PushRegistration> {
  const health = await pushCall(target, "/health");
  if (!health) return { kind: "unreachable" };
  if (!health.ok) return { kind: "refused", status: health.status };
  const supported = healthResponseSchema.partial().safeParse(await health.json().catch(() => null));
  if (supported.data?.push !== true) return { kind: "unsupported" };
  const put = await pushCall(target, "/push", {
    method: "PUT",
    body: JSON.stringify(registration),
  });
  if (!put) return { kind: "unreachable" };
  if (!put.ok) return { kind: "refused", status: put.status };
  const body = pushResponseSchema.safeParse(await put.json().catch(() => null));
  return { kind: "registered", changed: body.data?.changed ?? true };
}

export async function unregisterPush(target: GatewayTarget): Promise<void> {
  await gatewayFetch(target, "/push", { method: "DELETE" });
}

function listSince(
  target: GatewayTarget,
  folder: MailFolder,
  since: Date,
  pageToken?: string,
  max?: number,
): Promise<MessagesResponse> {
  return listMessages(target, folder, pageToken, max, since);
}

async function listMessages(
  target: GatewayTarget,
  folder: MailFolder,
  pageToken?: string,
  max?: number,
  since?: Date,
): Promise<MessagesResponse> {
  const params = new URLSearchParams({
    folder,
    limit: String(max ?? DEFAULT_PAGE_SIZE),
  });
  if (pageToken) params.set("cursor", pageToken);
  if (since) params.set("since", since.toISOString());
  const body = await gatewayJson(listResponseSchema, target, `/messages?${params}`);
  return {
    emails: body.emails.map((wire) => toEmail(wire)),
    nextPageToken: body.nextCursor,
    total: body.total,
  };
}

async function getEnvelopes(target: GatewayTarget, ids: string[]): Promise<MailEnvelope[]> {
  const found = await Promise.all(
    ids.map(async (id) => {
      try {
        return await getMessage(target, id);
      } catch (err) {
        if (err instanceof GatewayResponseError && err.httpStatus === 404) return null;
        throw err;
      }
    }),
  );
  return found.flatMap((email) => (email?.id ? [{ ...email, id: email.id }] : []));
}

async function getMessage(target: GatewayTarget, id: string): Promise<Partial<Email>> {
  const body = await gatewayJson(wireEmailSchema, target, `/messages/${encodeURIComponent(id)}`);
  return toEmail(body);
}

async function sendMessage(
  target: GatewayTarget,
  payload: DraftPayload,
  from: string,
): Promise<{ id: string | null }> {
  const body = await gatewayJson(idResponseSchema.partial(), target, "/send", {
    method: "POST",
    body: JSON.stringify({ ...payload, from }),
  });
  return { id: body.id ?? null };
}

async function deleteMessage(target: GatewayTarget, id: string): Promise<null> {
  await gatewayFetch(target, `/messages/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  return null;
}

async function starMessage(target: GatewayTarget, id: string, starred: boolean): Promise<void> {
  await gatewayFetch(target, `/messages/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ starred }),
  });
}

async function markRead(target: GatewayTarget, id: string, read: boolean): Promise<void> {
  await gatewayFetch(target, `/messages/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ read }),
  });
}

async function batchMarkRead(target: GatewayTarget, ids: string[], read: boolean): Promise<void> {
  if (ids.length === 0) return;
  await gatewayFetch(target, "/messages/mark-read", {
    method: "POST",
    body: JSON.stringify({ ids, read }),
  });
}

async function search(target: GatewayTarget, query: string): Promise<MessagesResponse> {
  const body = await gatewayJson(
    emailsResponseSchema,
    target,
    `/search?q=${encodeURIComponent(query)}`,
  );
  return { emails: body.emails.map((wire) => toEmail(wire)) };
}

async function searchAst(
  target: GatewayTarget,
  request: AstSearch<Email>,
): Promise<MessagesResponse> {
  const picked = pickText(request.query, freeText);
  if (picked.text) {
    const found = await search(target, picked.text);
    return { emails: await request.accept(picked.residual, found.emails) };
  }
  const [value] = topLevelValues(request.query, "mail-folder");
  const lowered = value?.toLowerCase();
  const folder = isMailFolder(lowered) ? lowered : null;
  const rest = folder ? withoutTopLevel(request.query, "mail-folder") : request.query;
  const page = await listMessages(target, folder ?? "inbox", request.cursor, SEARCH_PAGE_SIZE);
  return {
    emails: await request.accept(typeof rest === "boolean" ? null : rest, page.emails),
    nextPageToken: page.nextPageToken,
  };
}

async function getRaw(target: GatewayTarget, id: string): Promise<Buffer> {
  const res = await gatewayFetch(target, `/messages/${encodeURIComponent(id)}/raw`);
  return Buffer.from(await res.arrayBuffer());
}

async function getThread(target: GatewayTarget, threadId: string): Promise<Email[]> {
  const body = await gatewayJson(
    emailsResponseSchema,
    target,
    `/threads/${encodeURIComponent(threadId)}`,
  );
  return body.emails.map((wire) => toEmail(wire));
}

async function listAllInFolder(target: GatewayTarget, folder: MailFolder): Promise<string[]> {
  const body = await gatewayJson(idsResponseSchema, target, `/folders/${folder}/ids`);
  return body.ids;
}

async function batchDelete(target: GatewayTarget, ids: string[]): Promise<Map<string, string>> {
  if (ids.length > 0) {
    await gatewayFetch(target, "/messages/delete", {
      method: "POST",
      body: JSON.stringify({ ids }),
    });
  }
  return new Map();
}

async function archiveMessage(target: GatewayTarget, id: string): Promise<string> {
  await gatewayFetch(target, `/messages/${encodeURIComponent(id)}/archive`, {
    method: "POST",
  });
  return id;
}

async function restoreMessage(target: GatewayTarget, id: string): Promise<string> {
  await gatewayFetch(target, `/messages/${encodeURIComponent(id)}/restore`, {
    method: "POST",
  });
  return id;
}

async function createDraft(
  target: GatewayTarget,
  payload: DraftPayload,
  from: string,
): Promise<{ id: string }> {
  const body = await gatewayJson(z.object({ id: z.string() }), target, "/drafts", {
    method: "POST",
    body: JSON.stringify({ ...payload, from }),
  });
  return { id: body.id };
}

async function updateDraft(
  target: GatewayTarget,
  draftId: string,
  payload: DraftPayload,
  from: string,
): Promise<{ id: string }> {
  await gatewayFetch(target, `/drafts/${encodeURIComponent(draftId)}`, {
    method: "PUT",
    body: JSON.stringify({ ...payload, from }),
  });
  return { id: draftId };
}

async function deleteDraft(target: GatewayTarget, draftId: string): Promise<void> {
  await gatewayFetch(target, `/drafts/${encodeURIComponent(draftId)}`, {
    method: "DELETE",
  });
}

async function getHeaders(
  target: GatewayTarget,
  id: string,
  names: string[],
): Promise<MessageHeaders> {
  return headersFromRaw(rawText(await getRaw(target, id)), names);
}

async function getUnsubscribeInfo(
  target: GatewayTarget,
  id: string,
): Promise<UnsubscribeInfo | null> {
  const body = await gatewayJson(
    unsubscribeResponseSchema,
    target,
    `/messages/${encodeURIComponent(id)}/unsubscribe`,
  );
  return body.unsubscribe;
}

async function listAttachments(target: GatewayTarget, id: string): Promise<Attachment[]> {
  const body = await gatewayJson(
    attachmentsResponseSchema,
    target,
    `/messages/${encodeURIComponent(id)}/attachments`,
  );
  return body.attachments;
}

async function downloadAttachment(
  target: GatewayTarget,
  id: string,
  attachmentId: string,
): Promise<{ buffer: Buffer; mimeType?: string } | null> {
  const res = await gatewayFetch(
    target,
    `/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`,
  );
  if (res.status === 204) return null;
  const buffer = Buffer.from(await res.arrayBuffer());
  return {
    buffer,
    mimeType: res.headers.get("content-type") ?? undefined,
  };
}
