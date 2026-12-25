"use client";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@metis/ui/components/collapsible";
import { cn } from "@metis/ui/lib/utils";
import { ChevronRight, ListChecks, type LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

function formatDuration(ms: number): string {
  const tenths = Math.max(1, Math.round(ms / 100));
  if (tenths < 10) return `0.${tenths}s`;
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function RunningTime() {
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return `${Math.floor((now - started) / 1000)}s`;
}

export function StepRow({
  icon: Icon,
  text,
  hint,
  durationMs,
  isRunning = false,
  isTimed = true,
  isFailed = false,
  children,
}: {
  icon: LucideIcon;
  text: string;
  hint?: string;
  durationMs?: number;
  isRunning?: boolean;
  isTimed?: boolean;
  isFailed?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const time = isRunning
    ? isTimed && <RunningTime />
    : durationMs !== undefined && formatDuration(durationMs);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        className={cn(
          "group/row flex min-h-7 w-full min-w-0 items-center gap-2.5 rounded-md px-1.5 text-left text-[13px] text-muted-foreground transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring data-panel-open:bg-hover",
          isFailed && "text-destructive-text",
        )}
      >
        <Icon className="size-4 shrink-0" />
        <span className={cn("min-w-0 flex-1 truncate", isRunning && "animate-pulse")}>
          {hint && <span className="sr-only">{hint}: </span>}
          {text}
        </span>
        {time && <span className="shrink-0 text-faint text-xs tabular-nums">{time}</span>}
        <ChevronRight className="size-3 shrink-0 text-faint transition-transform group-data-panel-open/row:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-0.5 mb-1.5 overflow-hidden rounded-lg border bg-surface">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

const MAX_OPEN_STEPS = 3;

export interface Step {
  key: string;
  row: ReactNode;
  isFailed: boolean;
  durationMs?: number;
}

export function StepList({ steps, isFinished }: { steps: Step[]; isFinished: boolean }) {
  const [open, setOpen] = useState(false);
  const rows = steps.map((step) => <div key={step.key}>{step.row}</div>);
  if (!isFinished || steps.length <= MAX_OPEN_STEPS) {
    return <div className="not-prose my-1">{rows}</div>;
  }
  const failed = steps.filter((step) => step.isFailed).length;
  const timed = steps.flatMap((step) => step.durationMs ?? []);
  return (
    <Collapsible className="not-prose my-1" open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group/steps flex min-h-7 w-full min-w-0 items-center gap-2.5 rounded-md px-1.5 text-left text-[13px] text-muted-foreground transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring">
        <ListChecks className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          {steps.length} steps
          {failed > 0 && (
            <>
              , <span className="text-destructive-text">{failed} failed</span>
            </>
          )}
        </span>
        {timed.length > 0 && (
          <span className="shrink-0 text-faint text-xs tabular-nums">
            {formatDuration(timed.reduce((sum, ms) => sum + ms, 0))}
          </span>
        )}
        <ChevronRight className="size-3 shrink-0 text-faint transition-transform group-data-panel-open/steps:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent>{rows}</CollapsibleContent>
    </Collapsible>
  );
}
