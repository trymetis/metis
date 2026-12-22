"use client";

import { useCallback } from "react";

import { orpc } from "@/lib/orpc";
import { thenRefreshUnread } from "@/mail/mail-cache";
import { useMailStore } from "@/store/mail-store";
import type { Email } from "@/types/mail";

import { useMailboxScope } from "./use-workspace-path";

export function useMarkOpened() {
  const scope = useMailboxScope();
  const updateEmail = useMailStore((s) => s.updateEmail);
  return useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      for (const id of ids) updateEmail(id, { isRead: true });
      thenRefreshUnread(scope, orpc.mail.messages.markRead({ ...scope, ids, read: true })).catch(
        () => {},
      );
    },
    [scope, updateEmail],
  );
}

export function useOpenEmail(loaded: Email[]) {
  const markOpened = useMarkOpened();
  const setSelectedEmail = useMailStore((s) => s.setSelectedEmail);
  return useCallback(
    (email: Email) => {
      setSelectedEmail(email);
      markOpened(
        loaded
          .filter(
            (e) =>
              !e.isRead &&
              (e.id === email.id || (e.threadId !== undefined && e.threadId === email.threadId)),
          )
          .map((e) => e.id),
      );
    },
    [loaded, markOpened, setSelectedEmail],
  );
}
