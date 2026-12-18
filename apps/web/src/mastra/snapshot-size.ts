import "server-only";
import type { Client, InArgs, InStatement, Transaction, TransactionMode } from "@libsql/client";

import { isRecord } from "@/lib/guards";

const SLIM_FROM = 3_500_000;
const HARD_LIMIT = 4_500_000;

function dropRequests(node: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) dropRequests(item);
    return;
  }
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === "__streamState" && isRecord(value)) {
      value.request = {};
      if (Array.isArray(value.bufferedSteps)) {
        for (const step of value.bufferedSteps) if (isRecord(step)) step.request = {};
      }
    }
    dropRequests(value);
  }
}

function joinReasoning(chunks: unknown[]): unknown[] {
  const joined: unknown[] = [];
  for (const chunk of chunks) {
    const last = joined.at(-1);
    const payload = isRecord(chunk) ? chunk.payload : undefined;
    const lastPayload = isRecord(last) ? last.payload : undefined;
    if (
      isRecord(payload) &&
      isRecord(lastPayload) &&
      payload.id === lastPayload.id &&
      typeof payload.text === "string" &&
      typeof lastPayload.text === "string" &&
      payload.providerMetadata === undefined
    ) {
      lastPayload.text += payload.text;
      continue;
    }
    joined.push(chunk);
  }
  return joined;
}

function compactReasoning(node: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) compactReasoning(item);
    return;
  }
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === "__streamState" && isRecord(value) && Array.isArray(value.bufferedReasoning)) {
      value.bufferedReasoning = joinReasoning(value.bufferedReasoning);
    }
    compactReasoning(value);
  }
}

export function slimSnapshot(text: string): string {
  if (text.length < SLIM_FROM || !text.includes('"__streamState"')) return text;
  let snapshot: unknown;
  try {
    snapshot = JSON.parse(text);
  } catch {
    return text;
  }
  dropRequests(snapshot);
  let slim = JSON.stringify(snapshot);
  if (slim.length > HARD_LIMIT) {
    compactReasoning(snapshot);
    slim = JSON.stringify(snapshot);
  }
  console.warn(`[mastra] trimmed a run snapshot from ${text.length} to ${slim.length} characters`);
  return slim;
}

function slimArgs(args: InArgs | undefined): InArgs | undefined {
  if (!Array.isArray(args)) return args;
  return args.map((arg) => (typeof arg === "string" ? slimSnapshot(arg) : arg));
}

function slimStatement(stmt: InStatement, args?: InArgs): [InStatement, InArgs | undefined] {
  const sql = typeof stmt === "string" ? stmt : stmt.sql;
  if (!sql.includes("mastra_workflow_snapshot")) return [stmt, args];
  if (typeof stmt === "string") return [stmt, slimArgs(args)];
  return [{ ...stmt, args: slimArgs(stmt.args) ?? [] }, args];
}

function guardTransaction(tx: Transaction): Transaction {
  const execute = tx.execute.bind(tx);
  tx.execute = (stmt: InStatement) => execute(slimStatement(stmt)[0]);
  return tx;
}

export function slimmingClient(client: Client): Client {
  const execute = client.execute.bind(client);
  const transaction = client.transaction.bind(client);
  client.execute = (stmt: InStatement, args?: InArgs) => {
    const [slim, slimmed] = slimStatement(stmt, args);
    return typeof slim === "string" ? execute(slim, slimmed) : execute(slim);
  };
  client.transaction = async (mode?: TransactionMode) => guardTransaction(await transaction(mode));
  return client;
}
