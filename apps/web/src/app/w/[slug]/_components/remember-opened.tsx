"use client";

import { useEffect } from "react";

import { useWorkspacePath } from "@/hooks/use-workspace-path";
import { rememberOpened } from "@/workspace/last-opened";

export function RememberOpened() {
  const { workspaceSlug, mailboxSlug, calendarSlug, driveSlug, addressBookSlug } =
    useWorkspacePath();

  useEffect(() => {
    if (!workspaceSlug) return;
    if (mailboxSlug) rememberOpened(workspaceSlug, "mail", mailboxSlug);
    if (calendarSlug) rememberOpened(workspaceSlug, "calendar", calendarSlug);
    if (driveSlug) rememberOpened(workspaceSlug, "drive", driveSlug);
    if (addressBookSlug) rememberOpened(workspaceSlug, "contacts", addressBookSlug);
  }, [workspaceSlug, mailboxSlug, calendarSlug, driveSlug, addressBookSlug]);

  return null;
}
