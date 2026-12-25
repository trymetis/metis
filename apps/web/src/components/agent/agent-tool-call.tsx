"use client";

import type { DISCOVERY_TOOL_NAME } from "@tanstack/ai";
import type { UIMessage } from "@tanstack/ai-react";
import {
  AlertTriangle,
  CircleHelp,
  CircleSlash,
  Clock3,
  type LucideIcon,
  ShieldCheck,
  Wrench,
  XCircle,
} from "lucide-react";

import type { Approval, Names } from "@/ai/roster/entry";
import { isToolKey, toolEntry } from "@/ai/roster/keys";
import { isOneOf, isRecord, keysOf } from "@/lib/guards";

import { namesOf, type ResourceNames, useResourceNames } from "./resource-names";
import { StepRow } from "./step-row";
import { ToolCallDetail } from "./tool-call-detail";
import { TOOL_ICON_COMPONENTS } from "./tool-icons";

type ToolCallPart = Extract<UIMessage["parts"][number], { type: "tool-call" }>;
type ToolResultPart = Extract<UIMessage["parts"][number], { type: "tool-result" }>;

export type AnswerState = "asking" | "answered" | "held" | "interrupted";

export interface ToolCallView {
  id: string;
  name: string;
  input: unknown;
  output: unknown;
  status: RowStatus;
  isRunnable: boolean;
  error?: string;
  durationMs?: number;
}

type JsonRecord = Record<string, unknown>;

export interface ToolCopy {
  icon: LucideIcon;
  doing: string;
  done: string;
  approval?: Approval;
}

function asRecord(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function plural(count: number, singular: string, pluralValue = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralValue}`;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function resultOutput(result: ToolResultPart | undefined): unknown {
  return typeof result?.content === "string" ? parseJson(result.content) : undefined;
}

export type RowStatus =
  | "running"
  | "approval"
  | "answered"
  | "held"
  | "error"
  | "denied"
  | "interrupted"
  | "unanswered"
  | "done";

function rowStatus(
  result: ToolResultPart | undefined,
  output: unknown,
  answer: AnswerState | undefined,
  isRunning: boolean,
): RowStatus {
  if (result?.outcome === "denied") return "denied";
  if (result?.outcome === "cancelled") return "unanswered";
  if (result?.state === "error" || asString(asRecord(output)?.error)) return "error";
  if (result) return "done";
  if (answer === "asking") return "approval";
  if (answer) return answer;
  return isRunning ? "running" : "unanswered";
}

export function toolCallView(
  part: ToolCallPart,
  result: ToolResultPart | undefined,
  answer: AnswerState | undefined,
  isRunning: boolean,
): ToolCallView {
  const output = resultOutput(result);
  const durationMs = asRecord(result?.metadata ?? part.resultMetadata)?.durationMs;
  return {
    id: part.id,
    name: part.name,
    input: part.input ?? parseJson(part.arguments),
    output: output ?? result?.content,
    status: rowStatus(result, output, answer, isRunning),
    isRunnable: part.state !== "awaiting-input" && part.state !== "input-streaming",
    error: asString(asRecord(output)?.error) ?? result?.error,
    durationMs: typeof durationMs === "number" ? durationMs : undefined,
  };
}

export function toolCopy(
  call: { name: string; input: unknown; output?: unknown },
  names: Names,
): ToolCopy {
  const { name, input, output } = call;
  const present = isToolKey(name) ? toolEntry(name).present : null;
  const label = isToolKey(name) ? toolEntry(name).label : name;
  return {
    icon: present ? TOOL_ICON_COMPONENTS[present.icon] : Wrench,
    doing: present?.running(input, names) ?? label,
    done: present?.done(input, output, names) ?? label,
    approval: present?.approval(input, names) ?? undefined,
  };
}

const HIDDEN_FIELDS = /^workspaceId$/;
const HTML_FIELD = /html/i;

const FIELD_LABELS: Record<string, string> = { bodyHtml: "Message" };

function humanizeKey(key: string): string {
  const named = FIELD_LABELS[key];
  if (named) return named;
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function clip(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function describeValue(key: string, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") {
    return clip(HTML_FIELD.test(key) ? value.replace(/<[^>]*>/g, " ") : value);
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    if (value.some((item) => typeof item === "object" && item !== null)) {
      return plural(value.length, "item");
    }
    const shown = value
      .slice(0, 3)
      .map((item) =>
        typeof item === "string" || typeof item === "number"
          ? String(item)
          : clip(JSON.stringify(item), 60),
      );
    const more = value.length > 3 ? ` +${value.length - 3} more` : "";
    return `${shown.join(", ")}${more}`;
  }
  return clip(JSON.stringify(value));
}

const RESOLVED_IDS = {
  mailboxId: { label: "Mailbox", names: "mailboxes" },
  driveId: { label: "Drive", names: "drives" },
  calendarAccountId: { label: "Calendar", names: "calendars" },
  addressBookId: { label: "Address book", names: "addressBooks" },
  memberId: { label: "Member", names: "members" },
} as const satisfies Record<string, { label: string; names: keyof ResourceNames }>;

const RESOLVED_ID_KEYS = keysOf(RESOLVED_IDS);

const ID_KEY = /(^ids?|Ids?)$/;

function describeId(key: string, raw: unknown): { label: string; value: string } | null {
  const label = humanizeKey(key.replace(ID_KEY, "")) || "Items";
  if (Array.isArray(raw))
    return raw.length > 0 ? { label, value: plural(raw.length, "item") } : null;
  if (typeof raw === "string" && raw.includes("/") && !raw.includes("://")) {
    return { label, value: raw.replace(/\/+$/, "") || "Top level" };
  }
  return null;
}

const TITLE_FIELDS = new Set(["to", "subject", "name", "title", "label"]);

export function describeFields(
  value: unknown,
  names: ResourceNames,
  title: string,
): { label: string; value: string }[] {
  const record = asRecord(value);
  if (!record) return [];
  const fields: { label: string; value: string }[] = [];
  const isMessage = "to" in record;
  const entries = Object.entries(record).toSorted(
    ([a], [b]) => Number(HTML_FIELD.test(a)) - Number(HTML_FIELD.test(b)),
  );
  for (const [key, raw] of entries) {
    if (HIDDEN_FIELDS.test(key)) continue;
    if (isOneOf(RESOLVED_ID_KEYS, key)) {
      const { label, names: kind } = RESOLVED_IDS[key];
      const name = typeof raw === "string" ? names[kind][raw] : undefined;
      const isSender = isMessage && kind === "mailboxes";
      if (name && (isSender || !title.includes(name))) {
        fields.push({ label: isSender ? "From" : label, value: name });
      }
      continue;
    }
    if (ID_KEY.test(key)) {
      const field = describeId(key, raw);
      if (field) fields.push(field);
      continue;
    }
    const text = describeValue(key, raw);
    if (!text || (TITLE_FIELDS.has(key) && title.includes(text))) continue;
    fields.push({ label: humanizeKey(key), value: text });
  }
  return fields;
}

const STATUS_ICONS: Partial<Record<RowStatus, LucideIcon>> = {
  approval: ShieldCheck,
  answered: ShieldCheck,
  held: Clock3,
  error: AlertTriangle,
  denied: XCircle,
  interrupted: CircleHelp,
  unanswered: CircleSlash,
};

const STATUS_TEXT = {
  approval: "Waiting for your approval",
  answered: "Answered, waiting for your other answers",
  held: "Waiting for your answers",
  denied: "Declined, nothing changed",
  interrupted: "Stopped, may still have finished",
  unanswered: "Not run",
} as const satisfies Partial<Record<RowStatus, string>>;

function inSentence(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function rowText(call: ToolCallView, copy: ToolCopy): string {
  switch (call.status) {
    case "running":
      return copy.doing;
    case "done":
      return copy.done;
    case "error":
      return `${copy.doing} didn't work${call.error ? `: ${call.error}` : ""}`;
    default:
      return `${STATUS_TEXT[call.status]}: ${inSentence(copy.doing)}`;
  }
}

export function ToolRow({ call }: { call: ToolCallView }) {
  const names = useResourceNames();
  const copy = toolCopy(call, namesOf(names));
  const { status } = call;
  const isRunning = status === "running";
  return (
    <StepRow
      durationMs={call.durationMs}
      icon={STATUS_ICONS[status] ?? copy.icon}
      isFailed={status === "error" || status === "denied"}
      isRunning={isRunning}
      isTimed={call.isRunnable}
      text={rowText(call, copy)}
    >
      <ToolCallDetail
        input={call.input}
        name={call.name}
        output={isRunning ? undefined : call.output}
      />
    </StepRow>
  );
}

const TOOL_SEARCH: typeof DISCOVERY_TOOL_NAME = "__lazy__tool__discovery__";

export function isInternalTool(name: string): boolean {
  return name === TOOL_SEARCH;
}

export function ranTooEarly(call: ToolCallView): boolean {
  return call.status === "error" && call.error?.includes(TOOL_SEARCH) === true;
}
