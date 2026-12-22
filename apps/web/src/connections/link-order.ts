import { eq, max } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import { db } from "@/db";

export interface OrderedLinks {
  table: SQLiteTable;
  workspaceId: SQLiteColumn;
  sortOrder: SQLiteColumn;
}

export async function nextSortOrder(links: OrderedLinks, workspaceId: string): Promise<number> {
  const [row] = await db
    .select({ top: max(links.sortOrder) })
    .from(links.table)
    .where(eq(links.workspaceId, workspaceId));
  return row?.top === null || row?.top === undefined ? 0 : Number(row.top) + 1;
}

export function planOrder(
  visible: readonly string[],
  current: readonly string[],
  linkIds: readonly string[],
): string[] | null {
  const shown = new Set(visible);
  const wanted = new Set(linkIds);
  if (wanted.size !== linkIds.length || wanted.size !== shown.size) return null;
  if (!linkIds.every((id) => shown.has(id))) return null;
  return [...linkIds, ...current.filter((id) => !shown.has(id))];
}
