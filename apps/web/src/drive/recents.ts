import { clearStoredItems } from "@/hooks/use-stored-item";

const PREFIX = "metis:drive-recents:";

export function driveRecentsKey(workspaceSlug: string, driveSlug: string): string {
  return `${PREFIX}${workspaceSlug}:${driveSlug}`;
}

export function clearDriveRecents(): void {
  clearStoredItems(PREFIX);
}
