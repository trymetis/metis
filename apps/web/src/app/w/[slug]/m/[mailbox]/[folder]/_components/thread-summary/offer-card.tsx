import { Badge } from "@metis/ui/components/badge";
import { ShoppingCart, TicketPercent } from "lucide-react";

import { useNow } from "@/hooks/use-now";
import { useTimeFormat } from "@/hooks/use-time-format";
import type { SummaryCardProps } from "@/mail/summary-catalog";

import {
  CardLink,
  CardShell,
  CopyButton,
  Title,
  CompactOptional,
  CompactShell,
} from "./card-parts";
import { formatWhen, parseWhen } from "./format";

export function OfferCard({ props }: { props: SummaryCardProps<"Offer"> }) {
  const { twelveHour } = useTimeFormat();
  const expires = parseWhen(props.expiresAt);
  const now = useNow();
  const expired = expires !== null && expires < now;
  return (
    <CardShell
      icon={TicketPercent}
      label={props.merchant}
      aside={
        <>
          {props.expiresAt && (
            <Badge variant={expired ? "destructive" : "outline"}>
              {expired ? "Expired" : `Until ${formatWhen(props.expiresAt, twelveHour)}`}
            </Badge>
          )}
          {props.shopUrl && !expired && (
            <CardLink href={props.shopUrl} intent="primary" icon={ShoppingCart}>
              Shop
            </CardLink>
          )}
        </>
      }
    >
      <div className="flex items-baseline justify-between gap-3">
        <Title>{props.headline}</Title>
        {props.discount && (
          <span className="shrink-0 text-[14px] font-medium text-primary">{props.discount}</span>
        )}
      </div>
      {props.terms && <p className="text-[12px] text-muted-foreground">{props.terms}</p>}
      {props.code && (
        <div className="mt-2 flex items-center gap-3">
          <span className="rounded border border-dashed border-primary/50 px-2 py-0.5 font-mono text-[14px] tracking-[2px] text-foreground">
            {props.code}
          </span>
          <CopyButton text={props.code} label="Copy code" />
        </div>
      )}
    </CardShell>
  );
}

export function OfferCompact({ props }: { props: SummaryCardProps<"Offer"> }) {
  const { twelveHour } = useTimeFormat();
  const expires = parseWhen(props.expiresAt);
  const now = useNow();
  const expired = expires !== null && expires < now;
  return (
    <CompactShell>
      <TicketPercent aria-hidden className="size-3.5 shrink-0 text-primary" />
      <span className="min-w-0 truncate font-medium">{props.headline}</span>
      {props.discount && (
        <CompactOptional from="sm">
          <span className="min-w-0 truncate font-medium text-primary">{props.discount}</span>
        </CompactOptional>
      )}
      <CompactOptional from="xl">
        <span className="min-w-0 truncate text-[12px] text-faint">{props.merchant}</span>
      </CompactOptional>
      {props.code && (
        <>
          <span className="min-w-0 truncate rounded border border-dashed border-primary/50 px-1.5 font-mono text-[12px] tracking-[1px]">
            {props.code}
          </span>
          <CopyButton text={props.code} label="Copy code" iconOnly />
        </>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {props.expiresAt && (
          <CompactOptional from="sm" keep={expired}>
            <Badge variant={expired ? "destructive" : "outline"}>
              {expired ? "Expired" : `Until ${formatWhen(props.expiresAt, twelveHour)}`}
            </Badge>
          </CompactOptional>
        )}
        {props.shopUrl && !expired && (
          <CardLink href={props.shopUrl} icon={ShoppingCart}>
            Shop
          </CardLink>
        )}
      </span>
    </CompactShell>
  );
}
