"use client";

import { toast } from "sonner";

import { refetchMailLists } from "./mail-cache";

export function reportFailedAction(request: Promise<unknown>, undo?: () => void): void {
  request.catch((err: unknown) => {
    undo?.();
    toast.error(
      err instanceof Error && err.message ? err.message : "That didn't go through. Try again.",
    );
    void refetchMailLists().catch(() => {});
  });
}
