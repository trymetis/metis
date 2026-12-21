import type { gmail_v1 } from "@googleapis/gmail";
import { z } from "zod";

import { errorStatus } from "@/lib/token-map";
import { getCache } from "@/services/cache";

type Gmail = gmail_v1.Gmail;

const ENVELOPE_HEADERS = [
  "From",
  "To",
  "Cc",
  "Reply-To",
  "Subject",
  "Date",
  "Message-ID",
  "References",
  "Content-Type",
];

const ENVELOPE_TTL_SEC = 600;
const HISTORY_SYNC_PAGES = 5;
const CURSOR_FIELD = "@cursor";

const envelopeSchema = z.object({
  id: z.string(),
  threadId: z.string().optional(),
  snippet: z.string(),
  labelIds: z.array(z.string()),
  headers: z.array(z.object({ name: z.string(), value: z.string() })),
});

export type GmailEnvelope = z.infer<typeof envelopeSchema>;

type LabelOp = { kind: "add" | "remove"; labels: string[] } | { kind: "delete" };

function envelopesKey(mailboxId: string): string {
  return `gmail:envelopes:${mailboxId}`;
}

function cacheFailed(err: unknown): null {
  console.warn(`[mail] gmail envelope cache: ${err instanceof Error ? err.message : String(err)}`);
  return null;
}

function parseEnvelope(raw: string | null | undefined): GmailEnvelope | null {
  if (!raw) return null;
  try {
    const parsed = envelopeSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function toEnvelope(msg: gmail_v1.Schema$Message): GmailEnvelope | null {
  if (!msg.id) return null;
  return {
    id: msg.id,
    threadId: msg.threadId ?? undefined,
    snippet: msg.snippet ?? "",
    labelIds: msg.labelIds ?? [],
    headers: (msg.payload?.headers ?? []).flatMap((header) =>
      header.name && typeof header.value === "string"
        ? [{ name: header.name, value: header.value }]
        : [],
    ),
  };
}

function applyOps(envelope: GmailEnvelope, ops: LabelOp[]): GmailEnvelope | null {
  const labels = new Set(envelope.labelIds);
  for (const op of ops) {
    if (op.kind === "delete") return null;
    for (const label of op.labels) {
      if (op.kind === "add") labels.add(label);
      else labels.delete(label);
    }
  }
  return { ...envelope, labelIds: [...labels] };
}

async function readHistory(
  gmail: Gmail,
  cursor: string,
): Promise<{ cursor: string; ops: Map<string, LabelOp[]> } | null> {
  const ops = new Map<string, LabelOp[]>();
  const push = (id: string | null | undefined, op: LabelOp) => {
    if (!id) return;
    const list = ops.get(id) ?? [];
    list.push(op);
    ops.set(id, list);
  };
  let latest = cursor;
  let pageToken: string | undefined;
  for (let page = 0; page < HISTORY_SYNC_PAGES; page += 1) {
    let res;
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each history page needs the previous page's token
      res = await gmail.users.history.list({
        userId: "me",
        startHistoryId: cursor,
        historyTypes: ["labelAdded", "labelRemoved", "messageDeleted"],
        maxResults: 500,
        pageToken,
      });
    } catch (err) {
      if (errorStatus(err) === 404) return null;
      throw err;
    }
    for (const entry of res.data.history ?? []) {
      for (const added of entry.labelsAdded ?? []) {
        push(added.message?.id, { kind: "add", labels: added.labelIds ?? [] });
      }
      for (const removed of entry.labelsRemoved ?? []) {
        push(removed.message?.id, { kind: "remove", labels: removed.labelIds ?? [] });
      }
      for (const deleted of entry.messagesDeleted ?? []) {
        push(deleted.message?.id, { kind: "delete" });
      }
    }
    latest = res.data.historyId ?? latest;
    pageToken = res.data.nextPageToken ?? undefined;
    if (!pageToken) return { cursor: latest, ops };
  }
  return null;
}

async function store(key: string, field: string, value: string): Promise<void> {
  await getCache().hsetExpiring(key, field, value, ENVELOPE_TTL_SEC).catch(cacheFailed);
}

async function applyHistory(
  key: string,
  ops: Map<string, LabelOp[]>,
  known: Map<string, GmailEnvelope>,
): Promise<void> {
  const ids = [...ops.keys()];
  if (ids.length === 0) return;
  const stored = await getCache()
    .hmget(key, ids)
    .catch((err: unknown) => {
      cacheFailed(err);
      return ids.map(() => null);
    });
  await Promise.all(
    ids.map(async (id, index) => {
      const envelope = known.get(id) ?? parseEnvelope(stored[index]);
      if (!envelope) return;
      const updated = applyOps(envelope, ops.get(id) ?? []);
      if (updated) known.set(id, updated);
      else known.delete(id);
      await store(key, id, updated ? JSON.stringify(updated) : "");
    }),
  );
}

async function fetchEnvelope(gmail: Gmail, id: string): Promise<GmailEnvelope | null> {
  try {
    const res = await gmail.users.messages.get({
      userId: "me",
      id,
      format: "metadata",
      metadataHeaders: ENVELOPE_HEADERS,
    });
    return toEnvelope(res.data);
  } catch (err) {
    if (errorStatus(err) === 404) return null;
    throw err;
  }
}

async function syncedCursor(
  gmail: Gmail,
  key: string,
  cursor: string | null,
  known: Map<string, GmailEnvelope>,
): Promise<string> {
  if (cursor && known.size > 0) {
    const history = await readHistory(gmail, cursor);
    if (history) {
      await applyHistory(key, history.ops, known);
      await store(key, CURSOR_FIELD, history.cursor);
      return history.cursor;
    }
    await getCache().del(key).catch(cacheFailed);
    known.clear();
  } else if (cursor) {
    return cursor;
  }
  const profile = await gmail.users.getProfile({ userId: "me" });
  const fresh = profile.data.historyId ?? "";
  if (fresh) await store(key, CURSOR_FIELD, fresh);
  return fresh;
}

export async function readEnvelopes(
  gmail: Gmail,
  mailboxId: string,
  ids: string[],
): Promise<GmailEnvelope[]> {
  if (ids.length === 0) return [];
  const key = envelopesKey(mailboxId);
  const stored = await getCache()
    .hmget(key, [CURSOR_FIELD, ...ids])
    .catch((err: unknown) => {
      cacheFailed(err);
      return [null, ...ids.map(() => null)];
    });
  const known = new Map<string, GmailEnvelope>();
  ids.forEach((id, index) => {
    const envelope = parseEnvelope(stored[index + 1]);
    if (envelope) known.set(id, envelope);
  });

  const cursor = await syncedCursor(gmail, key, stored[0] ?? null, known);

  const fetched = (
    await Promise.all(ids.filter((id) => !known.has(id)).map((id) => fetchEnvelope(gmail, id)))
  ).filter((envelope) => envelope !== null);
  for (const envelope of fetched) known.set(envelope.id, envelope);

  const current = await getCache().hget(key, CURSOR_FIELD).catch(cacheFailed);
  if (cursor && current === cursor) {
    await Promise.all(fetched.map((envelope) => store(key, envelope.id, JSON.stringify(envelope))));
  }

  return ids.flatMap((id) => {
    const envelope = known.get(id);
    return envelope ? [envelope] : [];
  });
}
