import { Clock, MapPin, MonitorSmartphone, Network, ShieldAlert } from "lucide-react";

import { useTimeFormat } from "@/hooks/use-time-format";
import type { SummaryCardProps } from "@/mail/summary-catalog";

import {
  CardLink,
  CardShell,
  Detail,
  Details,
  Title,
  CompactOptional,
  CompactShell,
} from "./card-parts";
import { formatWhen } from "./format";

export function SecurityAlertCard({ props }: { props: SummaryCardProps<"SecurityAlert"> }) {
  const { twelveHour } = useTimeFormat();
  return (
    <CardShell
      icon={ShieldAlert}
      label={`${props.service} security`}
      aside={
        props.reviewUrl && (
          <CardLink href={props.reviewUrl} intent="primary" icon={ShieldAlert}>
            Wasn't you? Review activity
          </CardLink>
        )
      }
    >
      <Title>{props.event}</Title>
      <Details columns="two">
        {props.occurredAt && (
          <Detail icon={Clock} label="When">
            {formatWhen(props.occurredAt, twelveHour)}
          </Detail>
        )}
        {props.device && (
          <Detail icon={MonitorSmartphone} label="Device">
            {props.device}
          </Detail>
        )}
        {props.location && (
          <Detail icon={MapPin} label="Location">
            {props.location}
          </Detail>
        )}
        {props.ipAddress && (
          <Detail icon={Network} label="IP">
            <span className="font-mono">{props.ipAddress}</span>
          </Detail>
        )}
      </Details>
    </CardShell>
  );
}

export function SecurityAlertCompact({ props }: { props: SummaryCardProps<"SecurityAlert"> }) {
  const { twelveHour } = useTimeFormat();
  return (
    <CompactShell>
      <ShieldAlert aria-hidden className="size-3.5 shrink-0 text-destructive-text" />
      <span className="min-w-0 truncate font-medium">
        {props.event}
        <span className="font-normal text-muted-foreground"> · {props.service}</span>
      </span>
      {props.device && (
        <CompactOptional from="xl">
          <span className="min-w-0 truncate text-[12px] text-faint">{props.device}</span>
        </CompactOptional>
      )}
      {props.location && (
        <CompactOptional from="sm">
          <span className="flex min-w-0 items-center gap-1 text-[12px] text-faint">
            <MapPin aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{props.location}</span>
          </span>
        </CompactOptional>
      )}
      {props.ipAddress && (
        <CompactOptional from="xl">
          <span className="min-w-0 truncate font-mono text-[11px] text-faint">
            {props.ipAddress}
          </span>
        </CompactOptional>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {props.occurredAt && (
          <CompactOptional from="sm">
            <span className="text-[12px] text-faint">
              {formatWhen(props.occurredAt, twelveHour)}
            </span>
          </CompactOptional>
        )}
        {props.reviewUrl && (
          <CardLink href={props.reviewUrl} icon={ShieldAlert}>
            Wasn't you? Review activity
          </CardLink>
        )}
      </span>
    </CompactShell>
  );
}
