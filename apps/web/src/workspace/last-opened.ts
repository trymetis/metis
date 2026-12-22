import type { Route } from "next";

import { clearStoredItems, readStoredItem, writeStoredItem } from "@/hooks/use-stored-item";

import { calendarPath, contactsPath, drivePath, mailPath } from "./path";

const PREFIX = "metis:last-opened:";

const OPEN = {
  mail: (workspaceSlug, slug) => mailPath(workspaceSlug, slug),
  calendar: (workspaceSlug, slug) => calendarPath(workspaceSlug, slug),
  drive: (workspaceSlug, slug) => drivePath(workspaceSlug, slug),
  contacts: (workspaceSlug, slug) => contactsPath(workspaceSlug, slug),
} satisfies Record<string, (workspaceSlug: string, slug: string) => Route>;

export type ResourceSection = keyof typeof OPEN;

function storageKey(workspaceSlug: string, section: ResourceSection): string {
  return `${PREFIX}${workspaceSlug}:${section}`;
}

export function rememberOpened(
  workspaceSlug: string,
  section: ResourceSection,
  slug: string,
): void {
  const key = storageKey(workspaceSlug, section);
  if (readStoredItem(key) !== slug) writeStoredItem(key, slug);
}

export function lastOpenedPath(
  workspaceSlug: string,
  section: ResourceSection,
  slugs: string[],
  fallback: string,
): Route {
  const last = readStoredItem(storageKey(workspaceSlug, section));
  return OPEN[section](workspaceSlug, last && slugs.includes(last) ? last : fallback);
}

export function clearLastOpened(): void {
  clearStoredItems(PREFIX);
}
