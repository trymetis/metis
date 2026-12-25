import { z } from "zod";

import type { DashboardRequirement } from "@/types/instance-role";
import type { Platform } from "@/workspace/policy";

export type { Platform };

export const TOOL_ICONS = [
  "Archive",
  "CalendarCheck",
  "CalendarPlus",
  "CalendarSearch",
  "CircleSlash",
  "Clock3",
  "Contact",
  "FileSearch",
  "FileText",
  "FolderInput",
  "FolderOpen",
  "FolderPlus",
  "Gauge",
  "HardDrive",
  "Inbox",
  "ListChecks",
  "Mail",
  "MailMinus",
  "MailOpen",
  "Palette",
  "Paperclip",
  "PenLine",
  "Pin",
  "PinOff",
  "RotateCcw",
  "ScrollText",
  "Search",
  "Send",
  "ShieldAlert",
  "Signature",
  "Sparkles",
  "Star",
  "Tag",
  "Trash2",
  "UserMinus",
  "UserPen",
  "UserPlus",
  "Users",
  "VolumeX",
  "Wrench",
] as const;

export type ToolIcon = (typeof TOOL_ICONS)[number];

export const CHAT_AGENTS = ["workspace", "mailbox", "calendar", "drive", "contacts"] as const;
export const WORKFLOW_AGENTS = [
  "workflow-workspace",
  "workflow-mailbox",
  "workflow-calendar",
  "workflow-drive",
] as const;

export type ChatAgent = (typeof CHAT_AGENTS)[number];
export type WorkflowAgent = (typeof WORKFLOW_AGENTS)[number];
export type Agent = ChatAgent | WorkflowAgent | "mcp";

export const CTX_KEYS = [
  "workspaceId",
  "mailboxId",
  "driveId",
  "calendarAccountId",
  "addressBookId",
  "memberId",
] as const;

export type CtxKey = (typeof CTX_KEYS)[number];

type CtxShape = Partial<{
  workspaceId: z.ZodType<string>;
  mailboxId: z.ZodType<string | undefined>;
  driveId: z.ZodType<string | undefined>;
  calendarAccountId: z.ZodType<string | undefined>;
  addressBookId: z.ZodType<string | undefined>;
  memberId: z.ZodType<string>;
}>;

export type CtxIds = Partial<Record<CtxKey, string>>;

export interface Names {
  mailbox(id: string | undefined): string;
  drive(id: string | undefined): string;
  calendarAccount(id: string | undefined): string;
  addressBook(id: string | undefined): string;
  member(id: string | undefined): string;
}

export interface Approval {
  title: string;
  details: string[];
}

interface UiBlock<I, C, O> {
  icon: ToolIcon;
  running: (input: I, ctx: C, names: Names) => string;
  done: (input: I, ctx: C, output: O, names: Names) => string;
}

type ApprovalText<I, C> = (input: I, ctx: C, names: Names) => Approval;

type Ui<A extends Agent, S extends boolean, I, C, O> = [Extract<A, ChatAgent>] extends [never]
  ? { ui?: never }
  : {
      ui: UiBlock<I, C, O> &
        (S extends true ? { approval: ApprovalText<I, C> } : { approval?: never });
    };

export interface McpBlock {
  group: string;
  summary: string;
  instance: DashboardRequirement | null;
}

type Mcp<A extends Agent> = "mcp" extends A ? { mcp: McpBlock } : { mcp?: never };

type Gate<A extends Agent, S extends boolean> = S extends true
  ? [Extract<A, WorkflowAgent>] extends [never]
    ? unknown
    : never
  : unknown;

export type Entry<
  A extends Agent,
  S extends boolean,
  I extends z.ZodRawShape,
  C extends CtxShape,
  O extends z.ZodObject,
> = {
  allowedAgents: readonly A[];
  sensitive: S;
  label: string;
  description: string | ((platform: Platform) => string);
  requires: keyof Platform | null;
  ctx: C;
  input: I;
  output: O;
} & Mcp<A> &
  Ui<A, S, z.output<z.ZodObject<I>>, CtxIds, z.output<O>> &
  Gate<A, S>;

export interface Presenter {
  icon: ToolIcon;
  running: (args: unknown, names: Names) => string | null;
  done: (args: unknown, output: unknown, names: Names) => string | null;
  approval: (args: unknown, names: Names) => Approval | null;
}

function ctxIdsOf(shape: object, args: unknown): CtxIds {
  const ids: CtxIds = {};
  if (typeof args !== "object" || args === null) return ids;
  const values = new Map(Object.entries(args));
  for (const key of CTX_KEYS) {
    const value = values.get(key);
    if (key in shape && typeof value === "string") ids[key] = value;
  }
  return ids;
}

function presenter<I extends z.ZodRawShape, O extends z.ZodObject>(
  input: I,
  ctx: object,
  output: O,
  ui:
    | (UiBlock<z.output<z.ZodObject<I>>, CtxIds, z.output<O>> & {
        approval?: ApprovalText<z.output<z.ZodObject<I>>, CtxIds>;
      })
    | undefined,
): Presenter | null {
  if (!ui) return null;
  const schema = z.object(input);
  return {
    icon: ui.icon,
    running: (args, names) => {
      const parsed = schema.safeParse(args);
      return parsed.success ? ui.running(parsed.data, ctxIdsOf(ctx, args), names) : null;
    },
    done: (args, result, names) => {
      const parsed = schema.safeParse(args);
      const out = output.safeParse(result);
      return parsed.success && out.success
        ? ui.done(parsed.data, ctxIdsOf(ctx, args), out.data, names)
        : null;
    },
    approval: (args, names) => {
      const parsed = schema.safeParse(args);
      return parsed.success && ui.approval
        ? ui.approval(parsed.data, ctxIdsOf(ctx, args), names)
        : null;
    },
  };
}

export function tool<
  const A extends Agent,
  const S extends boolean,
  I extends z.ZodRawShape,
  C extends CtxShape,
  O extends z.ZodObject,
>(entry: Entry<A, S, I, C, O>) {
  return { ...entry, present: presenter(entry.input, entry.ctx, entry.output, entry.ui) };
}

export function plural(count: number, singular: string, many = `${singular}s`) {
  return `${count} ${count === 1 ? singular : many}`;
}

export function recipients(to: readonly string[]) {
  if (to.length === 1) return to[0] ?? "1 recipient";
  return plural(to.length, "recipient");
}

export function found(count: number, singular?: string) {
  const what = singular ? `${plural(count, singular)} found` : `${count} found`;
  return count === 0 ? "none found" : what;
}

export function folderIn(folderId: string | undefined, drive: string) {
  if (!folderId) return drive;
  const name = folderId.includes("/") ? folderId.split("/").findLast(Boolean) : undefined;
  return name ? `${name} on ${drive}` : `a folder on ${drive}`;
}

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function dayOf(iso: string, offsetDays = 0): string | null {
  const time = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(time) ? null : DAY.format(time + offsetDays * 86_400_000);
}

export function eventWindow({ timeMin, timeMax }: { timeMin: string; timeMax: string }) {
  const first = dayOf(timeMin);
  const endsAtMidnight = timeMax.length <= 10 || timeMax.slice(11, 16) === "00:00";
  const isOneDay = timeMin.slice(0, 10) === timeMax.slice(0, 10);
  const last = dayOf(timeMax, endsAtMidnight && !isOneDay ? -1 : 0);
  if (!first || !last) return "for those dates";
  return first === last ? `for ${first}` : `from ${first} to ${last}`;
}
