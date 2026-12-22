"use client";

import { clearPreviewCache } from "@/drive/preview-cache";
import { clearDriveRecents } from "@/drive/recents";
import { clearShellCache } from "@/lib/shell-cache";
import { clearRecentSearches } from "@/search/recent";
import { clearLastOpened } from "@/workspace/last-opened";

export async function clearLocalData(): Promise<void> {
  clearDriveRecents();
  clearRecentSearches();
  clearLastOpened();
  await Promise.all([clearPreviewCache(), clearShellCache()]);
}
