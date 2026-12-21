"use client";

import { useCallback, useEffect } from "react";

import { cleanLink } from "@/links/clean";
import { useLinkRulesStore } from "@/store/link-rules-store";

import { useUserPreferences } from "./use-preferences";

export interface LinkCleaner {
  ready: boolean;
  clean: (url: string) => string;
}

export function useLinkCleaner(): LinkCleaner {
  const prefs = useUserPreferences();
  const rules = useLinkRulesStore((s) => s.rules);
  const ensureLoaded = useLinkRulesStore((s) => s.ensureLoaded);
  const enabled = prefs?.cleanLinks ?? true;

  useEffect(() => {
    if (enabled) ensureLoaded();
  }, [enabled, ensureLoaded]);

  const clean = useCallback(
    (url: string) => {
      if (!enabled || !rules) return url;
      const cleaned = cleanLink(url, rules);
      return cleaned.changed ? cleaned.href : url;
    },
    [enabled, rules],
  );

  return { ready: !enabled || rules !== null, clean };
}
