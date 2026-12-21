import { create } from "zustand";

import { compileLinkRules, type LinkRules } from "@/links/clean";

interface LinkRulesState {
  rules: LinkRules | null;
  ensureLoaded: () => void;
}

let requested = false;

export const useLinkRulesStore = create<LinkRulesState>((set) => ({
  rules: null,
  ensureLoaded: () => {
    if (requested) return;
    requested = true;
    import("@/links/clearurls")
      .then((c) => set({ rules: compileLinkRules(c.CLEARURLS_PROVIDERS) }))
      .catch((err) => {
        console.error("[links] rules failed to load", err);
        set({ rules: compileLinkRules([]) });
      });
  },
}));
