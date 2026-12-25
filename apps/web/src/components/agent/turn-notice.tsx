"use client";

import { Button } from "@metis/ui/components/button";
import { cn } from "@metis/ui/lib/utils";
import {
  AlertTriangle,
  CircleStop,
  Clock3,
  type LucideIcon,
  RefreshCw,
  RotateCcw,
} from "lucide-react";

import { ALREADY_ANSWERED } from "@/ai/approval";
import { chatErrorText } from "@/ai/chat-error";

import { useAgentChatContext } from "./chat-ui";
import type { TurnNotice } from "./use-agent-chat";

const NOTICES: Record<TurnNotice, { icon: LucideIcon; text: string }> = {
  stopped: { icon: CircleStop, text: "Stopped before it finished." },
  expired: {
    icon: Clock3,
    text: "Nobody answered in time, so this was not run. Nothing was changed.",
  },
  outdated: { icon: RefreshCw, text: ALREADY_ANSWERED },
};

export function AgentTurnNotice({ onRetry }: { onRetry: () => void }) {
  const { error, notice } = useAgentChatContext();
  const isError = !!error && notice !== "outdated";
  if (!isError && !notice) return null;
  const { icon: Icon, text } =
    isError || !notice
      ? { icon: AlertTriangle, text: error ? chatErrorText(error) : "" }
      : NOTICES[notice];
  const isOutdated = !isError && notice === "outdated";
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 px-1.5 text-[13px] text-muted-foreground",
        isError && "text-destructive-text",
      )}
      role={isError ? "alert" : "status"}
    >
      <Icon className="mt-1.5 size-4 shrink-0" />
      <p className="min-w-0 flex-1 py-1 wrap-break-word">{text}</p>
      {isOutdated ? (
        <Button
          className="text-foreground"
          onClick={() => window.location.reload()}
          size="sm"
          variant="outline"
        >
          <RefreshCw />
          Reload chat
        </Button>
      ) : (
        <Button className="text-foreground" onClick={onRetry} size="sm" variant="outline">
          <RotateCcw />
          Retry
        </Button>
      )}
    </div>
  );
}
