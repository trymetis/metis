import "server-only";
import type { Interrupt, RunStore } from "@tanstack/ai";
import {
  type ChatWithInterruptsPersistence,
  defineAIPersistence,
  type InterruptRecord,
  type InterruptStore,
  type MessageStore,
  type RunRecord,
} from "@tanstack/ai-persistence";

import { getCache } from "@/services/cache";

const APPROVAL_TTL_SEC = 24 * 60 * 60;
const ACTIVE_RUN_TTL_SEC = 15 * 60;

const runKey = (runId: string) => `assistant:run:${runId}`;
const activeKey = (threadId: string) => `assistant:active:${threadId}`;
const pendingKey = (threadId: string) => `assistant:pending:${threadId}`;
const claimKey = (threadId: string, runId: string) => `assistant:claim:${threadId}:${runId}`;

async function readJson<T>(key: string): Promise<T | null> {
  const value = await getCache().get(key);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only this module writes these keys
  return value === null ? null : (JSON.parse(value) as T);
}

const runStore: RunStore = {
  get: (runId) => readJson<RunRecord>(runKey(runId)),
  async createOrResume({ status = "running", ...input }) {
    const existing = await readJson<RunRecord>(runKey(input.runId));
    if (existing) return existing;
    const record: RunRecord = { ...input, status };
    const cache = getCache();
    await cache.set(runKey(input.runId), JSON.stringify(record), APPROVAL_TTL_SEC);
    if (status === "running") {
      await cache.set(activeKey(input.threadId), input.runId, ACTIVE_RUN_TTL_SEC);
    }
    return record;
  },
  async update(runId, patch) {
    const record = await readJson<RunRecord>(runKey(runId));
    if (!record) return;
    const next: RunRecord = { ...record, ...patch };
    const cache = getCache();
    await cache.set(runKey(runId), JSON.stringify(next), APPROVAL_TTL_SEC);
    const key = activeKey(record.threadId);
    if (next.status !== "running" && (await cache.get(key)) === runId) await cache.del(key);
  },
  async findActiveRun(threadId) {
    const runId = await getCache().get(activeKey(threadId));
    const record = runId ? await readJson<RunRecord>(runKey(runId)) : null;
    return record?.status === "running" ? record : null;
  },
};

async function readInterrupts(threadId: string): Promise<InterruptRecord[]> {
  const records = (await readJson<InterruptRecord[]>(pendingKey(threadId))) ?? [];
  const oldest = Date.now() - APPROVAL_TTL_SEC * 1000;
  return records.filter((record) => record.requestedAt > oldest);
}

async function writeInterrupts(threadId: string, records: InterruptRecord[]): Promise<void> {
  const cache = getCache();
  if (records.length === 0) {
    await cache.del(pendingKey(threadId));
    return;
  }
  const newest = Math.max(...records.map((record) => record.requestedAt));
  const left = Math.ceil((newest - Date.now()) / 1000) + APPROVAL_TTL_SEC;
  await cache.set(pendingKey(threadId), JSON.stringify(records), Math.max(1, left));
}

function isPending(record: InterruptRecord): boolean {
  return record.status === "pending";
}

function interruptStore(threadId: string): InterruptStore {
  const settle = async (interruptId: string, patch: Partial<InterruptRecord>) => {
    const records = await readInterrupts(threadId);
    await writeInterrupts(
      threadId,
      records.map((record) =>
        record.interruptId === interruptId
          ? { ...record, ...patch, resolvedAt: Date.now() }
          : record,
      ),
    );
  };
  const list = async (keep: (record: InterruptRecord) => boolean) =>
    (await readInterrupts(threadId)).filter(keep).toSorted((a, b) => a.requestedAt - b.requestedAt);

  return {
    async create(record) {
      const records = await readInterrupts(threadId);
      const known = records.find((other) => other.interruptId === record.interruptId);
      if (known?.runId === record.runId) return;
      await writeInterrupts(threadId, [
        ...records.filter((other) => other !== known),
        { ...record, status: "pending" },
      ]);
    },
    resolve: (id, response) => settle(id, { status: "resolved", response }),
    cancel: (id) => settle(id, { status: "cancelled" }),
    async commitBatch(entries) {
      const records = await readInterrupts(threadId);
      const byId = new Map(entries.map((entry) => [entry.interruptId, entry]));
      const open = records.filter((record) => isPending(record) && byId.has(record.interruptId));
      if (byId.size !== entries.length || open.length !== entries.length) {
        throw new Error(`[assistant] thread ${threadId} has no such pending approvals`);
      }
      await writeInterrupts(
        threadId,
        records.map((record) => {
          const entry = byId.get(record.interruptId);
          if (!entry) return record;
          return {
            ...record,
            status: entry.status,
            resolvedAt: Date.now(),
            ...("response" in entry ? { response: entry.response } : {}),
          };
        }),
      );
    },
    async get(interruptId) {
      const records = await readInterrupts(threadId);
      return records.find((record) => record.interruptId === interruptId) ?? null;
    },
    list: () => list(() => true),
    listPending: () => list(isPending),
    listByRun: (runId) => list((record) => record.runId === runId),
    listPendingByRun: (runId) => list((record) => record.runId === runId && isPending(record)),
  };
}

export function assistantPersistence(
  threadId: string,
  messages: MessageStore,
): ChatWithInterruptsPersistence {
  return defineAIPersistence({
    stores: {
      messages,
      runs: runStore,
      interrupts: interruptStore(threadId),
    },
  });
}

export async function dismissPending(threadId: string): Promise<void> {
  await getCache().del(pendingKey(threadId));
}

function isInterrupt(
  payload: Record<string, unknown>,
): payload is Record<string, unknown> & Interrupt {
  return typeof payload.id === "string" && typeof payload.reason === "string";
}

export interface PendingAnswers {
  runId: string;
  pending: Interrupt[];
}

export async function pendingAnswers(threadId: string): Promise<PendingAnswers | null> {
  const records = await interruptStore(threadId).listPending(threadId);
  const runId = records[0]?.runId;
  if (!runId || (await getCache().get(claimKey(threadId, runId))) !== null) return null;
  return {
    runId,
    pending: records.flatMap((record) => (isInterrupt(record.payload) ? [record.payload] : [])),
  };
}

export async function isAnswering(threadId: string): Promise<boolean> {
  return (await runStore.findActiveRun(threadId)) !== null;
}

export interface AnswerClaim {
  release(): Promise<void>;
}

export async function claimAnswers(threadId: string, runId: string): Promise<AnswerClaim | null> {
  const key = claimKey(threadId, runId);
  if ((await getCache().incr(key, APPROVAL_TTL_SEC)) !== 1) return null;
  return { release: () => getCache().del(key) };
}
