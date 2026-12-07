import "server-only";
import {
  challengeAnswer,
  PUSH_SIGNATURE_HEADER,
  PUSH_TIMESTAMP_HEADER,
  pushEnvelopeSchema,
  verifyPush,
} from "@metis/gateway-contract/push";
import { and, eq, sql } from "drizzle-orm";

import { gatewayPushSecret, getInstanceConfig } from "@/config/runtime";
import {
  gatewayCredentials,
  type GatewayConnectionCredentials,
  type GatewayProvider,
  isGatewayProvider,
} from "@/connections/types";
import { db } from "@/db";
import { connection, mailbox } from "@/db/schema";
import { sanitizeError } from "@/lib/errors/sanitize-error";
import {
  gatewayTarget,
  type PushRegistration,
  registerPush,
  unregisterPush,
} from "@/mail/providers/gateway-client";
import { rateLimit, tooManyRequests } from "@/services/rate-limit";
import { RATE_LIMITS } from "@/services/rate-limits";
import { isMailFolder, type MailFolder } from "@/types/mail";

import { resolvePrincipal, resourceAuth } from "../authorization";
import { errorCode } from "../diagnostics";
import {
  type DueTrigger,
  deleteEndpoint,
  type EndpointRow,
  gatewayEndpoints,
  getCursors,
  pushToCursor,
  touchEndpoint,
  triggerById,
  upsertEndpoint,
  wakeTrigger,
} from "../store";
import { inboundBase } from "./endpoints";

const PUSH_FOLDERS: ReadonlySet<MailFolder> = new Set<MailFolder>(["inbox", "spam", "sent"]);
const RETRY_AFTER_FAILURE_MS = 3_600_000;
const MAX_PUSH_BODY_BYTES = 16 * 1024;

export function gatewayCallbackUrl(mailboxId: string): string {
  return `${inboundBase()}/api/inbound/gateway/${encodeURIComponent(mailboxId)}`;
}

export function mailTriggerFolder(kind: string, folderParam: string): MailFolder | null {
  if (kind === "trigger.mail.sent") return "sent";
  if (kind !== "trigger.mail.received") return null;
  const folder = folderParam || "inbox";
  return isMailFolder(folder) ? folder : "inbox";
}

export function isPushFolder(folder: MailFolder | null): folder is MailFolder {
  return folder !== null && PUSH_FOLDERS.has(folder);
}

function literal(due: DueTrigger, name: string): string {
  const node = due.graph.nodes.find((n) => n.id === due.trigger.nodeId);
  const bound = node?.params[name];
  return bound?.kind === "literal" && typeof bound.value === "string" ? bound.value : "";
}

function pushedFolderOf(due: DueTrigger): MailFolder | null {
  const folder = mailTriggerFolder(due.trigger.kind, literal(due, "folder"));
  return isPushFolder(folder) ? folder : null;
}

export function gatewayLive(endpoint: EndpointRow | null, mailboxId: string): boolean {
  const secret = gatewayPushSecret();
  return (
    !!endpoint &&
    !!secret &&
    !!getInstanceConfig().workflowRunner.publicUrl &&
    endpoint.externalId === gatewayCallbackUrl(mailboxId) &&
    endpoint.secret === secret
  );
}

export async function gatewayRenewalDue(
  endpoint: EndpointRow,
  mailboxId: string,
  now: Date,
): Promise<boolean> {
  if (endpoint.resourceId !== mailboxId) return true;
  const expiresAt = endpoint.expiresAt?.getTime() ?? null;
  if (endpoint.externalId === null) return expiresAt === null || expiresAt <= now.getTime();
  if (!gatewayLive(endpoint, mailboxId)) return true;
  const server = await mailboxServer(mailboxId);
  const interval = server ? reregisterMs(server.provider, server.serverId) : 0;
  if (interval <= 0) return expiresAt !== null && expiresAt <= now.getTime();
  return expiresAt === null || expiresAt <= now.getTime() || expiresAt - now.getTime() > interval;
}

async function mailboxServer(
  mailboxId: string,
): Promise<{ provider: GatewayProvider; serverId: string } | null> {
  const [row] = await db
    .select({ provider: connection.provider, serverId: connection.server })
    .from(mailbox)
    .innerJoin(connection, eq(connection.id, mailbox.connectionId))
    .where(eq(mailbox.id, mailboxId))
    .limit(1);
  if (!row?.serverId || !isGatewayProvider(row.provider)) return null;
  return { provider: row.provider, serverId: row.serverId };
}

function reregisterMs(provider: GatewayProvider, serverId: string): number {
  const config = getInstanceConfig();
  const entries = {
    cloudflare: config.cloudflareServers,
    resend: config.resendServers,
    ses: config.sesServers,
  }[provider];
  const entry = entries.find((server) => server.id === serverId);
  return (entry?.pushReregisterSec ?? 0) * 1000;
}

function refusalReason(
  result: Extract<PushRegistration, { kind: "refused" | "unreachable" }>,
): string {
  if (result.kind === "unreachable") return "The gateway cannot be reached.";
  if (result.status === 401 || result.status === 403) {
    return "The gateway refused the mailbox token. Reconnect the account with a current token.";
  }
  if (result.status === 400) {
    return "The gateway accepts only a public URL that starts with https:// and has no username, password or # part.";
  }
  if (result.status === 422) {
    return "The gateway could not confirm this instance at its public URL. The URL must reach this instance directly over https, with no redirect, a certificate the gateway trusts, and a clock within 5 minutes of the gateway's.";
  }
  return `The gateway answered ${result.status}.`;
}

export async function renewGateway(opts: {
  due: DueTrigger;
  endpoint: EndpointRow | undefined;
  mailboxId: string;
  credentials: GatewayConnectionCredentials;
  now: Date;
}): Promise<boolean> {
  const { due, endpoint, mailboxId, credentials, now } = opts;
  const folder = pushedFolderOf(due);
  if (!folder) {
    if (endpoint) await stopGateway(endpoint, due);
    return false;
  }
  const secret = gatewayPushSecret();
  if (!secret) return false;
  if (endpoint && endpoint.resourceId !== mailboxId) await stopGateway(endpoint, due);
  const current = endpoint?.resourceId === mailboxId ? endpoint : undefined;
  const url = gatewayCallbackUrl(mailboxId);
  const wasLive = gatewayLive(current ?? null, mailboxId);
  const target = gatewayTarget(credentials);
  const row = {
    workflowId: due.definition.id,
    triggerId: due.trigger.id,
    kind: "gateway" as const,
    secret,
    resourceId: mailboxId,
  };
  const retry = () =>
    upsertEndpoint({
      ...row,
      externalId: null,
      expiresAt: new Date(now.getTime() + RETRY_AFTER_FAILURE_MS),
    });
  try {
    const result = await registerPush(target, { url, secret });
    if (result.kind === "unsupported") {
      await retry();
      return true;
    }
    if (result.kind !== "registered") {
      const failed = await retry();
      await touchEndpoint(failed.id, { lastError: refusalReason(result) });
      console.warn(
        `[workflow] gateway push registration refused trigger=${due.trigger.id} ${result.kind === "refused" ? `status=${result.status}` : "unreachable"}`,
      );
      return true;
    }
    const { changed } = result;
    const interval = reregisterMs(credentials.provider, credentials.serverId);
    await upsertEndpoint({
      ...row,
      externalId: url,
      expiresAt: interval > 0 ? new Date(now.getTime() + interval) : null,
    });
    const scope = `mail:${mailboxId}:${folder}`;
    const cursor = (await getCursors(due.trigger.id)).get(scope);
    const missedSince = !wasLive
      ? cursor?.updatedAt
      : changed
        ? current?.updatedAt.toISOString()
        : undefined;
    if (cursor?.baselined && missedSince)
      await pushToCursor(due.trigger.id, scope, { missedSince });
  } catch (err) {
    const failed = await retry();
    await touchEndpoint(failed.id, { lastError: sanitizeError(err) });
    console.warn(
      `[workflow] gateway push registration failed trigger=${due.trigger.id} code=${errorCode(err)}`,
    );
  }
  return true;
}

async function credentialsFor(
  due: DueTrigger,
  mailboxId: string,
): Promise<GatewayConnectionCredentials | null> {
  const principal = await resolvePrincipal(due.definition);
  if (!principal.ok) return null;
  const access = await resourceAuth({
    definition: due.definition,
    principal: principal.value,
    kind: "mailbox",
    id: mailboxId,
  });
  if (!access.ok || !isGatewayProvider(access.value.provider)) return null;
  return gatewayCredentials(access.value.auth);
}

export async function stopGateway(endpoint: EndpointRow, due: DueTrigger | null): Promise<void> {
  try {
    const mailboxId = endpoint.resourceId;
    if (due && mailboxId && endpoint.externalId) {
      const others = (await gatewayEndpoints([mailboxId])).filter(
        (other) => other.id !== endpoint.id && other.armed && other.externalId !== null,
      );
      if (others.length === 0) {
        const credentials = await credentialsFor(due, mailboxId);
        if (credentials) await unregisterPush(gatewayTarget(credentials));
      }
    }
  } catch (err) {
    console.warn(
      `[workflow] could not stop a gateway push registration endpoint=${endpoint.id} code=${errorCode(err)}`,
    );
  }
  await deleteEndpoint(endpoint.id);
}

function reject(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_PUSH_BODY_BYTES) return null;
  const text = await request.text();
  return Buffer.byteLength(text) > MAX_PUSH_BODY_BYTES ? null : text;
}

async function gatewayMailbox(
  mailboxId: string,
): Promise<{ email: string; provider: GatewayProvider } | null> {
  const [row] = await db
    .select({ email: connection.email, provider: connection.provider })
    .from(mailbox)
    .innerJoin(connection, eq(connection.id, mailbox.connectionId))
    .where(eq(mailbox.id, mailboxId))
    .limit(1);
  if (!row || !isGatewayProvider(row.provider)) return null;
  return { email: row.email.toLowerCase(), provider: row.provider };
}

async function sameAddressMailboxes(found: {
  email: string;
  provider: GatewayProvider;
}): Promise<string[]> {
  const rows = await db
    .select({ id: mailbox.id })
    .from(mailbox)
    .innerJoin(connection, eq(connection.id, mailbox.connectionId))
    .where(
      and(
        eq(connection.provider, found.provider),
        eq(sql`lower(${connection.email})`, found.email),
      ),
    );
  return rows.map((row) => row.id);
}

function validDate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

export async function handleGatewayPush(request: Request, mailboxId: string): Promise<Response> {
  try {
    const limited = await rateLimit(`gateway:${mailboxId}`, RATE_LIMITS.workflowInbound);
    if (!limited.ok) return tooManyRequests(limited);
    const secret = gatewayPushSecret();
    if (!secret) return reject(404, "Push is not set up on this instance");
    const body = await readBody(request);
    if (body === null) return reject(413, "Too large");
    const genuine = await verifyPush({
      secret,
      body,
      timestamp: request.headers.get(PUSH_TIMESTAMP_HEADER),
      signature: request.headers.get(PUSH_SIGNATURE_HEADER),
      nowSec: Math.floor(Date.now() / 1000),
    });
    if (!genuine) return reject(401, "Wrong signature");
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return reject(400, "Not JSON");
    }
    const envelope = pushEnvelopeSchema.safeParse(parsed);
    if (!envelope.success) return reject(400, "Not a push");
    const found = await gatewayMailbox(mailboxId);
    if (!found) return reject(410, "Unknown mailbox");
    if (envelope.data.type === "challenge") {
      return new Response(await challengeAnswer(secret, envelope.data.nonce), {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    }
    const push = envelope.data;
    if (push.address.trim().toLowerCase() !== found.email) {
      return reject(403, "The address does not match this mailbox");
    }
    const rows = await gatewayEndpoints(await sameAddressMailboxes(found));
    if (rows.length === 0) return reject(410, "No trigger is watching this mailbox");
    const endpoints = rows.filter((row) => row.armed);
    const missedSince = validDate(push.missedSince);
    const now = new Date();
    for (const endpoint of endpoints) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one trigger at a time, bounded by the triggers watching one address
      const due = await triggerById(endpoint.triggerId);
      const folder = due ? pushedFolderOf(due) : null;
      if (!folder || !endpoint.resourceId) continue;
      const matches = folder === push.folder;
      if (!matches && !missedSince) continue;
      // oxlint-disable-next-line eslint/no-await-in-loop -- each trigger's cursor is its own short transaction
      await pushToCursor(endpoint.triggerId, `mail:${endpoint.resourceId}:${folder}`, {
        ...(matches ? { id: push.id } : {}),
        missedSince,
      });
      // oxlint-disable-next-line eslint/no-await-in-loop -- one wake per trigger
      await wakeTrigger(endpoint.triggerId, now);
      // oxlint-disable-next-line eslint/no-await-in-loop -- one row per trigger
      await touchEndpoint(endpoint.id, { lastError: null });
    }
    return new Response(null, { status: 202 });
  } catch (err) {
    console.error(`[workflow] gateway push failed mailbox=${mailboxId} code=${errorCode(err)}`);
    return reject(500, "The push could not be recorded");
  }
}
