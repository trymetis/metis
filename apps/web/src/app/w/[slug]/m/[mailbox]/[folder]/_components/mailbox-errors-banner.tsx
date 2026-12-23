"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@metis/ui/components/popover";
import { cn } from "@metis/ui/lib/utils";
import { ChevronDown, RotateCw, TriangleAlert } from "lucide-react";

import { IconButton } from "@/components/icon-button";
import type { MailboxError } from "@/types/mail";

export function MailboxErrorsBanner({
  errors,
  reloading,
  onReload,
}: {
  errors: MailboxError[];
  reloading: boolean;
  onReload: () => void;
}) {
  const [first] = errors;
  if (!first) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-destructive/25 bg-destructive/8 py-1.5 pr-3 pl-4.5 text-[13px] text-destructive-text">
      <TriangleAlert aria-hidden className="size-4 shrink-0" />
      <Popover>
        <PopoverTrigger className="flex min-w-0 items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="truncate">
            {errors.length === 1 ? first.mailboxEmail : `${errors.length} mailboxes`}
          </span>
          <span className="ml-1 shrink-0"> could not be loaded</span>
          <ChevronDown aria-hidden className="ml-1 size-3.5 shrink-0" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label="Mailboxes that could not be loaded"
          className="max-h-72 w-80 max-w-[calc(100vw-2rem)] overflow-y-auto p-3"
        >
          <ul className="flex flex-col gap-2.5">
            {errors.map((error) => (
              <li key={error.mailboxId} className="wrap-anywhere">
                <p className="text-[13px] font-medium">{error.mailboxEmail}</p>
                <p className="text-[12px] text-muted-foreground">{error.error}</p>
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
      <IconButton
        label="Reload"
        className="ml-auto shrink-0 disabled:opacity-100 hover:bg-destructive/10 hover:text-destructive-text dark:hover:bg-destructive/10"
        disabled={reloading}
        onClick={onReload}
      >
        <RotateCw className={cn("size-4", reloading && "animate-spin")} />
      </IconButton>
    </div>
  );
}
