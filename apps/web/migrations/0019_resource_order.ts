import type { InStatement } from "@libsql/client";

import type { Migration } from "@/db/migrations";

const LINK_TABLES = [
  "mailbox_workspace",
  "calendar_workspace",
  "drive_workspace",
  "address_book_workspace",
] as const;

interface Link {
  id: string;
  workspaceId: string;
  createdAt: number;
}

function linkOf(row: Record<string, unknown>): Link {
  const { id, workspace_id: workspaceId, created_at: createdAt } = row;
  if (typeof id !== "string" || typeof workspaceId !== "string") {
    throw new Error("a workspace link has no id or workspace");
  }
  return { id, workspaceId, createdAt: Number(createdAt) };
}

function newestFirst(a: Link, b: Link): number {
  return b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

const migration: Migration = {
  id: "0019_resource_order",
  async up(db) {
    const statements: InStatement[] = LINK_TABLES.map(
      (table) => `ALTER TABLE \`${table}\` ADD \`sort_order\` integer DEFAULT 0 NOT NULL`,
    );
    const tables = await Promise.all(
      LINK_TABLES.map(async (table) => ({
        table,
        links: (await db.read(`SELECT id, workspace_id, created_at FROM \`${table}\``)).map(linkOf),
      })),
    );
    for (const { table, links } of tables) {
      for (const group of Map.groupBy(links, (link) => link.workspaceId).values()) {
        for (const [position, link] of group.toSorted(newestFirst).entries()) {
          statements.push({
            sql: `UPDATE \`${table}\` SET \`sort_order\` = ? WHERE \`id\` = ?`,
            args: [position, link.id],
          });
        }
      }
    }
    await db.apply(statements);
  },
};

export default migration;
