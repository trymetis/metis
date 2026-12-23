"use client";

import { Button } from "@metis/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@metis/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@metis/ui/components/tooltip";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, CircleCheck, CircleMinus, CircleX, ExternalLink } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { type ReactNode, useState } from "react";

import { PersonMenu, SavedContactMark } from "@/components/contacts/person-menu";
import { useTimeFormat } from "@/hooks/use-time-format";
import { useMailboxScope } from "@/hooks/use-workspace-path";
import { rpc } from "@/lib/orpc";
import { retryWhenRateLimited } from "@/lib/rate-limit-message";
import { formatFullDate } from "@/lib/utils";
import { AUTH_LABELS, AUTH_METHODS, type AuthMethod } from "@/mail/authentication";
import type { ContactDraft, ContactMatch } from "@/server/schema";
import type { Email } from "@/types/mail";

interface Person {
  email: string;
  name?: string;
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-right text-faint">{label}</dt>
      <dd className="min-w-0 wrap-anywhere text-foreground">{children}</dd>
    </>
  );
}

function People({
  people,
  matches,
  onSave,
}: {
  people: Person[];
  matches: Map<string, ContactMatch>;
  onSave: (draft: ContactDraft) => void;
}) {
  return (
    <div className="space-y-0.5">
      {people.map((person) => {
        const match = matches.get(person.email.toLowerCase());
        return (
          <div
            key={`${person.email}-${person.name ?? ""}`}
            className="flex min-w-0 items-center gap-1"
          >
            <PersonMenu email={person.email} name={person.name} match={match} onSave={onSave}>
              {person.name && <span>{person.name} </span>}
              <span className="font-mono text-[12px] break-all text-muted-foreground">
                {person.email}
              </span>
            </PersonMenu>
            {match && <SavedContactMark />}
          </div>
        );
      })}
    </div>
  );
}

const CHECK_MEANING: Record<AuthMethod, { pass: string; fail: string }> = {
  spf: {
    pass: "The server that sent this mail is allowed to send for its domain.",
    fail: "The server that sent this mail is not allowed to send for its domain.",
  },
  dkim: {
    pass: "The mail's signature is valid, so it was not changed on the way.",
    fail: "The mail's signature is not valid. It may have been changed on the way.",
  },
  dmarc: {
    pass: "The From address matches the domain that was checked.",
    fail: "The From address could not be confirmed. Be careful with this mail.",
  },
};

function checkMeaning(method: AuthMethod, result: string | null): string {
  if (result === "pass" || result === "fail") return CHECK_MEANING[method][result];
  return result
    ? `Your mail server reported "${result}".`
    : "Your mail server did not report this check.";
}

function SecurityCheck({
  method,
  result,
  onExplain,
}: {
  method: AuthMethod;
  result: string | null;
  onExplain: () => void;
}) {
  const label = AUTH_LABELS[method];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={`${label} ${result ?? "not reported"}`}
            onClick={onExplain}
            className="flex cursor-pointer items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {result === "pass" ? (
              <CircleCheck className="size-4.5 fill-status-success text-popover" />
            ) : result === "fail" ? (
              <CircleX className="size-4.5 fill-destructive text-popover" />
            ) : (
              <CircleMinus className="size-4.5 fill-muted-foreground text-popover" />
            )}
            {label}
          </button>
        }
      />
      <TooltipContent>{checkMeaning(method, result)}</TooltipContent>
    </Tooltip>
  );
}

function Security({ messageId }: { messageId: string }) {
  const scope = useMailboxScope();
  const [explained, setExplained] = useState<AuthMethod | null>(null);
  const { data, error } = useQuery(
    rpc.mail.messages.authentication.queryOptions({
      input: { ...scope, id: messageId },
      staleTime: Infinity,
      ...retryWhenRateLimited,
    }),
  );
  if (error) return error.message || "Couldn't check";
  if (!data) return "Checking…";
  if (AUTH_METHODS.every((method) => data[method] === null)) return "Not reported";
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {AUTH_METHODS.map((method) => (
          <SecurityCheck
            key={method}
            method={method}
            result={data[method]}
            onExplain={() => setExplained((shown) => (shown === method ? null : method))}
          />
        ))}
      </div>
      {explained && (
        <p className="text-[12px] text-muted-foreground">
          {checkMeaning(explained, data[explained])}
        </p>
      )}
    </div>
  );
}

export function MessageDetails({
  email,
  to,
  cc,
  others,
  matches,
  onSave,
  originalHref,
}: {
  email: Email;
  to: Person[];
  cc: Person[];
  others: number;
  matches: Map<string, ContactMatch>;
  onSave: (draft: ContactDraft) => void;
  originalHref: Route;
}) {
  const { twelveHour } = useTimeFormat();
  const replyTo = (email.replyTo ?? []).filter(
    (person) => person.email.toLowerCase() !== email.from.toLowerCase(),
  );

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label="Message details"
            title={others > 0 ? `Sent to ${others} more` : "Message details"}
            className="shrink-0 gap-0.5 px-1.5 text-[13px] text-muted-foreground"
          />
        }
      >
        {others > 0 && <span className="tabular-nums">+{others}</span>}
        <ChevronDown className="size-4" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="Message details"
        className="w-[min(32rem,calc(100vw-2rem))] p-4"
      >
        <dl className="grid max-h-[60vh] grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 overflow-y-auto text-[13px]">
          <DetailRow label="From">
            <People
              people={[{ email: email.from, name: email.fromName }]}
              matches={matches}
              onSave={onSave}
            />
          </DetailRow>
          {replyTo.length > 0 && (
            <DetailRow label="Reply to">
              <People people={replyTo} matches={matches} onSave={onSave} />
            </DetailRow>
          )}
          {to.length > 0 && (
            <DetailRow label="To">
              <People people={to} matches={matches} onSave={onSave} />
            </DetailRow>
          )}
          {cc.length > 0 && (
            <DetailRow label="Cc">
              <People people={cc} matches={matches} onSave={onSave} />
            </DetailRow>
          )}
          <DetailRow label="Date">{formatFullDate(email.date, twelveHour)}</DetailRow>
          <DetailRow label="Subject">{email.subject || "(no subject)"}</DetailRow>
          {email.messageIdHeader && (
            <DetailRow label="Message ID">
              <span className="font-mono text-[12px]">{email.messageIdHeader}</span>
            </DetailRow>
          )}
          {email.folder !== "drafts" && (
            <DetailRow label="Security">
              <Security messageId={email.id} />
            </DetailRow>
          )}
        </dl>
        <Link
          href={originalHref}
          prefetch={false}
          target="_blank"
          rel="noopener"
          className="flex w-fit items-center gap-1.5 text-[13px] text-brand-text hover:underline"
        >
          View all headers
          <ExternalLink className="size-3.5" />
        </Link>
      </PopoverContent>
    </Popover>
  );
}
