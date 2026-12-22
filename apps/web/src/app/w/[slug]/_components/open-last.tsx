"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { useWorkspaceSlug } from "@/hooks/use-workspace-path";
import { lastOpenedPath, type ResourceSection } from "@/workspace/last-opened";

export function OpenLast({
  section,
  slugs,
  fallback,
}: {
  section: ResourceSection;
  slugs: string[];
  fallback: string;
}) {
  const router = useRouter();
  const workspaceSlug = useWorkspaceSlug();

  useEffect(() => {
    router.replace(lastOpenedPath(workspaceSlug, section, slugs, fallback));
  }, [router, workspaceSlug, section, slugs, fallback]);

  return null;
}
