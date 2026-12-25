import { readdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import { APP, fresh, install, metis, status, waitReady } from "../clients/hosts";
import { releases, ROOT } from "../lib/releases";
import { installDatabase, query } from "./support/database";
import { output } from "./support/output";

const CHAT = "Orders waiting for a reply";
function message(id: string, role: string, time: string, parts: object[]): string {
  const content = JSON.stringify({ format: 2, parts });
  return `INSERT INTO mastra_messages ("id", "thread_id", "content", "role", "type", "createdAt", "resourceId") VALUES ('${id}', 't1', '${content}', '${role}', 'v2', '2026-12-01T${time}.000Z', 'u1')`;
}

const CHAT_SEED = {
  app: [
    `INSERT INTO "user" ("id", "name", "email") VALUES ('u1', 'Ana Silva', 'ana@demo.trymetis.email')`,
    `INSERT INTO "workspace" ("id", "name", "slug", "created_at", "updated_at") VALUES ('w1', 'Studio', 'studio', 1, 1)`,
  ],
  mastra: [
    `CREATE TABLE IF NOT EXISTS mastra_threads ("id" TEXT NOT NULL PRIMARY KEY, "resourceId" TEXT NOT NULL, "title" TEXT NOT NULL, "metadata" TEXT, "createdAt" TEXT NOT NULL, "updatedAt" TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS mastra_messages ("id" TEXT NOT NULL PRIMARY KEY, "thread_id" TEXT NOT NULL, "content" TEXT NOT NULL, "role" TEXT NOT NULL, "type" TEXT NOT NULL, "createdAt" TEXT NOT NULL, "resourceId" TEXT)`,
    `INSERT INTO mastra_threads ("id", "resourceId", "title", "metadata", "createdAt", "updatedAt") VALUES ('t1', 'u1', '${CHAT}', '{"workspaceId":"w1"}', '2026-12-01T09:00:00.000Z', '2026-12-01T09:00:05.000Z')`,
    message("m1", "user", "09:00:00", [{ type: "text", text: "Which orders need a reply?" }]),
    message("m2", "assistant", "09:00:05", [
      { type: "step-start" },
      {
        type: "tool-invocation",
        toolInvocation: {
          state: "result",
          toolCallId: "c1",
          toolName: "listMailboxes",
          args: {},
          result: { count: 0, mailboxes: [] },
        },
      },
      { type: "step-start" },
      { type: "text", text: "None of them." },
    ]),
  ],
};

async function applied(): Promise<string[]> {
  const [rows = []] = await query(await installDatabase(), [
    "SELECT id FROM schema_migration ORDER BY id",
  ]);
  return rows.map((row) => row[0] ?? "");
}

function treeMigrations(): string[] {
  return readdirSync(join(ROOT, "apps/web/migrations"))
    .filter((name) => /^\d{4}_.+\.ts$/.test(name))
    .map((name) => name.replace(/\.ts$/, ""))
    .toSorted();
}

export default function migrationTests() {
  const r = releases();

  test(`an install of the published ${r.previous} updates to ${r.current}, and preflight applies the migrations between them and copies the assistant's chats`, async () => {
    await fresh("cli-host");
    const installed = await install(
      "cli-host",
      ["--owner-email", "owner@example.com", "--with", "updater", "--version", r.previous],
      { METIS_CLI_VERSION: r.previousCli },
    );
    expect(installed.code, output(installed)).toBe(0);
    await waitReady(APP);
    expect((await status("cli-host")).version).toBe(r.previous);
    const before = await applied();
    expect(before.length).toBeGreaterThan(0);

    await query(await installDatabase(), CHAT_SEED.app);
    await query(await installDatabase("mastra"), CHAT_SEED.mastra);

    const cli = await metis("cli-host", ["self-update", "--yes"]);
    expect(cli.code, output(cli)).toBe(0);
    await waitReady(APP);

    const updated = await metis("cli-host", ["update", r.current]);
    expect(updated.code, output(updated)).toBe(0);
    await waitReady(APP);
    expect((await status("cli-host")).version).toBe(r.current);

    const after = await applied();
    const ran = after.filter((id) => !before.includes(id));
    console.log(
      `[cli] preflight of ${r.current} applied ${ran.length === 0 ? "no migration" : ran.join(", ")} on a ${r.previous} database`,
    );
    expect(after).toEqual(treeMigrations());
    expect(ran).toEqual(treeMigrations().filter((id) => !before.includes(id)));
    expect(after).toEqual(expect.arrayContaining(before));

    const [threads, messages] = await query(await installDatabase(), [
      "SELECT title FROM assistant_thread",
      "SELECT json_extract(message, '$.role') FROM assistant_message ORDER BY position",
    ]);
    expect(threads).toEqual([[CHAT]]);
    expect(messages?.flat()).toEqual(["user", "assistant", "tool", "assistant"]);
    const [left] = await query(await installDatabase("mastra"), [
      "SELECT count(*) FROM mastra_messages",
    ]);
    expect(left).toEqual([["2"]]);
  });
}
