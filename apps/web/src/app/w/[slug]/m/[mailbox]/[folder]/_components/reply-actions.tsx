"use client";

import { Button } from "@metis/ui/components/button";
import { ButtonGroup } from "@metis/ui/components/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@metis/ui/components/dropdown-menu";
import {
  ArrowLeftRight,
  CalendarClock,
  Check,
  ChevronDown,
  CircleQuestionMark,
  HeartHandshake,
  Hourglass,
  Loader2,
  type LucideIcon,
  Reply,
  ReplyAll,
  Sparkles,
  X,
} from "lucide-react";

import { IconButton } from "@/components/icon-button";
import type { ReplyStance } from "@/server/schema";

const REPLY_STANCES: { key: ReplyStance; label: string; icon: LucideIcon }[] = [
  { key: "accept", label: "Accept", icon: Check },
  { key: "decline", label: "Polite decline", icon: X },
  { key: "negotiate", label: "Negotiate", icon: ArrowLeftRight },
  { key: "buy_time", label: "Buy time", icon: Hourglass },
  { key: "clarify", label: "Clarify", icon: CircleQuestionMark },
  { key: "defer", label: "Defer", icon: CalendarClock },
];

interface SmartReply {
  label: string;
  body: string;
}

function smartReplyHtml(reply: SmartReply): string {
  return `<p>${reply.body.replace(/\n/g, "</p><p>")}</p>`;
}

export function SmartReplies({
  replies,
  loading,
  onReply,
}: {
  replies: SmartReply[];
  loading: boolean;
  onReply: (bodyHtml: string) => void;
}) {
  if (!loading && replies.length === 0) return null;
  return (
    <div role="group" aria-label="Smart replies" className="flex min-w-0 items-center gap-1.5">
      {loading ? (
        <Loader2 className="size-4 shrink-0 animate-spin text-faint" />
      ) : (
        <span title="Suggested by AI" className="shrink-0">
          <Sparkles aria-hidden className="size-4 text-primary" />
        </span>
      )}
      {replies.map((reply) => (
        <Button
          key={reply.label}
          variant="outline"
          onClick={() => onReply(smartReplyHtml(reply))}
          title={reply.body}
          className="h-9 min-w-0 shrink rounded-full bg-surface px-3 text-[13px] text-foreground hover:border-primary/40 hover:bg-brand-soft"
        >
          <span className="truncate">{reply.label}</span>
        </Button>
      ))}
    </div>
  );
}

export function ReplyButtons({
  onReply,
  onReplyAll,
  ai,
}: {
  onReply: (bodyHtml?: string) => void;
  onReplyAll: (() => void) | null;
  ai: {
    suggestions: SmartReply[];
    drafting: boolean;
    onStance: (stance: ReplyStance) => void;
    onApology: () => void;
  } | null;
}) {
  return (
    <ButtonGroup aria-label="Reply" className="shrink-0">
      <IconButton
        label="Reply"
        variant="outline"
        className="size-9 @min-[480px]:size-10"
        onClick={() => onReply()}
      >
        <Reply className="size-5" />
      </IconButton>
      {onReplyAll && (
        <IconButton
          label="Reply all"
          variant="outline"
          className="size-9 @min-[480px]:size-10"
          onClick={onReplyAll}
        >
          <ReplyAll className="size-5" />
        </IconButton>
      )}
      {ai && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                aria-label="Reply menu"
                title="Reply menu"
                disabled={ai.drafting}
                className="h-9 w-8 px-0 @min-[480px]:h-10"
              />
            }
          >
            {ai.drafting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ChevronDown className="size-4" />
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {ai.suggestions.length > 0 && (
              <>
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Suggested replies</DropdownMenuLabel>
                  {ai.suggestions.map((reply) => (
                    <DropdownMenuItem
                      key={reply.label}
                      onClick={() => onReply(smartReplyHtml(reply))}
                    >
                      <Sparkles />
                      {reply.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuGroup>
              <DropdownMenuLabel>Draft a reply with AI</DropdownMenuLabel>
              {REPLY_STANCES.map(({ key, label, icon: Icon }) => (
                <DropdownMenuItem key={key} onClick={() => ai.onStance(key)}>
                  <Icon />
                  {label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onClick={ai.onApology}>
                <HeartHandshake />
                Draft apology
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </ButtonGroup>
  );
}
