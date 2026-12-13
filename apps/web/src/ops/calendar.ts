import "server-only";
import { getCalendarAdapter } from "@/calendar/adapter";
import {
  adapterForCalendar,
  assertWritable,
  listCalendarsAcross,
  listEventsAcross,
  type ResolvedCalendar,
} from "@/calendar/aggregate";
import {
  type CalendarProvider,
  type ConnectionAuthRow,
  type ProviderCalendar,
  resolveConnectionAuth,
} from "@/connections";
import { parseCalendarInvite } from "@/mail/attachment-data";
import type {
  AttendeeResponse,
  CalendarEvent,
  CalendarSourceError,
  EventDraft,
  EventPatch,
  ListEventsOptions,
} from "@/types/calendar";

import type { Output } from "./output";
import type { EventValue } from "./records";
import { listCalendarsOutput } from "./schema";

export interface EventListing {
  events: EventValue[];
  errors: CalendarSourceError[];
}

export interface Slot {
  start: string;
  end: string;
}

export function eventValue(account: ResolvedCalendar, event: CalendarEvent): EventValue {
  return {
    ...event,
    accountId: account.accountId,
    accountSlug: account.accountSlug,
    accountEmail: account.accountEmail,
  };
}

export async function listProviderCalendars(
  target: ConnectionAuthRow & { provider: CalendarProvider },
): Promise<ProviderCalendar[]> {
  const auth = await resolveConnectionAuth(target);
  if (!auth) throw new Error("Could not authenticate that account");
  return getCalendarAdapter(target.provider, auth, target.email).listCalendars();
}

export async function calendarCatalog(accounts: ResolvedCalendar[]) {
  return listCalendarsAcross(accounts);
}

export async function listCalendars(
  accounts: ResolvedCalendar[],
): Promise<Output<typeof listCalendarsOutput>> {
  const { calendars, errors } = await calendarCatalog(accounts);
  return {
    accountCount: accounts.length,
    calendars: calendars
      .filter((c) => c.visible)
      .map((c) => ({
        calendarAccountId: c.accountId,
        accountEmail: c.accountEmail,
        provider: c.provider,
        calendarId: c.id,
        name: c.name,
        primary: c.primary,
        readOnly: c.readOnly,
        timeZone: c.timeZone,
      })),
    errors: errors.length ? errors : undefined,
  };
}

export async function listEvents(
  accounts: ResolvedCalendar[],
  args: {
    from: string;
    to: string;
    calendarIds?: string[];
    query?: string;
    limit?: number;
    fields?: ListEventsOptions["fields"];
  },
): Promise<EventListing> {
  const listed = await listEventsAcross(accounts, {
    timeMin: args.from,
    timeMax: args.to,
    calendarIds: args.calendarIds,
    query: args.query || undefined,
    max: args.limit,
    fields: args.fields,
  });
  const byAccount = new Map(accounts.map((account) => [account.accountId, account]));
  return {
    events: listed.events.flatMap((event) => {
      const account = event.accountId ? byAccount.get(event.accountId) : undefined;
      return account ? [eventValue(account, event)] : [];
    }),
    errors: listed.calendarErrors ?? [],
  };
}

export async function getEvent(
  account: ResolvedCalendar,
  calendarId: string,
  eventId: string,
): Promise<EventValue> {
  assertWritable(account, calendarId);
  const adapter = await adapterForCalendar(account);
  return eventValue(account, await adapter.getEvent(calendarId, eventId));
}

export async function createEvent(
  account: ResolvedCalendar,
  draft: EventDraft,
): Promise<EventValue> {
  if (draft.calendarId) assertWritable(account, draft.calendarId);
  const adapter = await adapterForCalendar(account);
  return eventValue(account, await adapter.createEvent(draft));
}

export async function updateEvent(
  account: ResolvedCalendar,
  calendarId: string,
  eventId: string,
  patch: EventPatch,
): Promise<EventValue> {
  assertWritable(account, calendarId);
  const adapter = await adapterForCalendar(account);
  return eventValue(account, await adapter.updateEvent(calendarId, eventId, patch));
}

export async function respondToEvent(
  account: ResolvedCalendar,
  calendarId: string,
  eventId: string,
  response: AttendeeResponse,
): Promise<EventValue | null> {
  assertWritable(account, calendarId);
  const adapter = await adapterForCalendar(account);
  const event = await adapter.respondToEvent(calendarId, eventId, response);
  return event ? eventValue(account, event) : null;
}

export async function deleteEvent(
  account: ResolvedCalendar,
  calendarId: string,
  eventId: string,
): Promise<{ calendarId: string; eventId: string }> {
  assertWritable(account, calendarId);
  const adapter = await adapterForCalendar(account);
  await adapter.deleteEvent(calendarId, eventId);
  return { calendarId, eventId };
}

function minutesOf(clock: string): number {
  const [hour, minute] = clock.split(":").map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

function localMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

export async function freeSlots(
  account: ResolvedCalendar,
  args: {
    from: Date;
    to: Date;
    minutes: number;
    dayStart: string;
    dayEnd: string;
    timeZone: string;
  },
): Promise<Slot[]> {
  const listed = await listEvents([account], {
    from: args.from.toISOString(),
    to: args.to.toISOString(),
    limit: 500,
  });
  const [failed] = listed.errors;
  if (failed) throw new Error(failed.error);
  const busy = listed.events
    .slice(0, 500)
    .filter((event) => event.status !== "cancelled" && event.myResponse !== "declined")
    .map((event) => ({
      start: new Date(event.start).getTime(),
      end: new Date(event.end).getTime(),
    }))
    .toSorted((a, b) => a.start - b.start);
  const step = 15 * 60_000;
  const length = args.minutes * 60_000;
  const open = minutesOf(args.dayStart);
  const close = minutesOf(args.dayEnd);
  const slots: Slot[] = [];
  let cursor = Math.ceil(args.from.getTime() / step) * step;
  while (cursor + length <= args.to.getTime() && slots.length < 20) {
    const startLocal = localMinutes(new Date(cursor), args.timeZone);
    const endLocal = startLocal + args.minutes;
    const clash = busy.find((b) => b.start < cursor + length && b.end > cursor);
    if (clash) {
      cursor = Math.ceil(clash.end / step) * step;
      continue;
    }
    if (startLocal >= open && endLocal <= close) {
      slots.push({
        start: new Date(cursor).toISOString(),
        end: new Date(cursor + length).toISOString(),
      });
      cursor += length;
      continue;
    }
    cursor += step;
  }
  return slots;
}

export async function importIcs(
  account: ResolvedCalendar,
  calendarId: string | undefined,
  ics: string,
): Promise<EventValue> {
  const [invite] = parseCalendarInvite(ics);
  if (!invite || typeof invite !== "object" || Array.isArray(invite)) {
    throw new Error("That file holds no calendar event");
  }
  const text = (key: string) => {
    const value = invite[key];
    return typeof value === "string" ? value : undefined;
  };
  const start = text("start");
  const end = text("end") ?? start;
  if (!start || !end) throw new Error("That invitation has no start time");
  const attendees = Array.isArray(invite.attendees)
    ? invite.attendees.flatMap((a) => {
        if (typeof a !== "string") return [];
        const match = /<([^>]+)>/.exec(a);
        return [match?.[1] ?? a];
      })
    : [];
  return createEvent(account, {
    calendarId,
    title: text("summary") ?? "(no title)",
    description: text("description"),
    location: text("location"),
    start,
    end,
    allDay: invite.allDay === true,
    attendees: attendees.length > 0 ? attendees : undefined,
    timeZone: text("timeZone"),
  });
}
