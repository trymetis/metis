import { create } from "zustand";

import { orpc, rpc } from "@/lib/orpc";
import { getQueryClient } from "@/lib/query-client";
import { compileTrackers, type TrackerRules } from "@/mail/render/detect";
import type { RemoteAllowEntry, RemoteAllowInput } from "@/server/schema";

interface MailPrivacyState {
  trackers: TrackerRules | null;
  loadedOnce: ReadonlySet<string>;
  ensureLoaded: () => void;
  allowRemote: (input: RemoteAllowInput) => Promise<void>;
  revokeRemote: (id: string) => Promise<void>;
  loadOnce: (messageId: string) => void;
}

export const remoteAllowQuery = rpc.user.listRemoteAllow.queryOptions({ staleTime: Infinity });

let trackersRequested = false;

export const useMailPrivacyStore = create<MailPrivacyState>((set) => ({
  trackers: null,
  loadedOnce: new Set(),

  ensureLoaded: () => {
    if (!trackersRequested) {
      trackersRequested = true;
      import("@/mail/render/trackers")
        .then((t) => set({ trackers: compileTrackers(t.TRACKER_VENDORS) }))
        .catch((err) => {
          console.error("[mail-privacy] tracker rules failed to load", err);
          set({ trackers: compileTrackers([]) });
        });
    }
  },

  allowRemote: async (input) => {
    const entry = await orpc.user.allowRemote(input);
    getQueryClient().setQueryData(remoteAllowQuery.queryKey, (old) =>
      old
        ? {
            ...old,
            entries: [
              ...old.entries.filter((e) => !(e.kind === entry.kind && e.value === entry.value)),
              entry,
            ],
          }
        : old,
    );
  },

  revokeRemote: async (id) => {
    await orpc.user.revokeRemote({ id });
    getQueryClient().setQueryData(remoteAllowQuery.queryKey, (old) =>
      old ? { ...old, entries: old.entries.filter((e) => e.id !== id) } : old,
    );
  },

  loadOnce: (messageId) => set((s) => ({ loadedOnce: new Set(s.loadedOnce).add(messageId) })),
}));

export function senderDomain(address: string): string | null {
  const at = address.lastIndexOf("@");
  return at > 0
    ? address
        .slice(at + 1)
        .trim()
        .toLowerCase() || null
    : null;
}

export function isSenderAllowed(
  sender: string,
  allow: readonly RemoteAllowEntry[] | null,
): boolean {
  if (!allow?.length) return false;
  const address = sender.trim().toLowerCase();
  const domain = senderDomain(address);
  return allow.some((entry) =>
    entry.kind === "address"
      ? entry.value === address
      : domain !== null && (domain === entry.value || domain.endsWith(`.${entry.value}`)),
  );
}
