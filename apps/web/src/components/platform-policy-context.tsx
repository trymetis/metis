"use client";

import { createContext, use } from "react";

import type { Platform } from "@/workspace/policy";

const PlatformPolicyContext = createContext<Platform>({
  ai: false,
  phishingDetection: false,
  decisionWorkflowNode: false,
});

export function PlatformPolicyProvider({
  policy,
  children,
}: {
  policy: Platform;
  children: React.ReactNode;
}) {
  return <PlatformPolicyContext.Provider value={policy}>{children}</PlatformPolicyContext.Provider>;
}

export function usePlatformPolicy(): Platform {
  return use(PlatformPolicyContext);
}
