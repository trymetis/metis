import ICAL from "ical.js";

import { UserFacingError } from "@/lib/errors/user-facing";
import { isValidTimeZone, zoneOffset } from "@/search/dates";
import type { AttendeeResponse, CalendarEvent, EventAttendee, EventDraft } from "@/types/calendar";

export class InvitationRefusedError extends UserFacingError {}

export interface InvitationDetails {
  title: string;
  description?: string;
  location?: string;
  start: string;
  end: string;
  wallStart: string;
  wallEnd: string;
  allDay: boolean;
  timeZone: string;
  cancelled: boolean;
}

export interface MovedOccurrence extends InvitationDetails {
  original: string;
}

export interface Invitation {
  uid: string;
  sequence: number;
  organizer?: { email: string; name?: string };
  attendees: EventAttendee[];
  series: InvitationDetails | null;
  rrule: ICAL.Recur | null;
  added: string[];
  skipped: string[];
  moved: MovedOccurrence[];
  ics: string;
}

export interface InvitationImport {
  event: CalendarEvent;
  outcome: "added" | "updated" | "unchanged";
}

export type InvitationFile = { invitation: Invitation } | { skipped: string };

const SKIPPED_METHODS: Record<string, string> = {
  CANCEL: "this file cancels a meeting, so nothing was added",
  REPLY: "this file is a guest's answer, not an invitation",
  COUNTER: "this file proposes a new time, it is not an invitation",
  DECLINECOUNTER: "this file declines a proposed time, it is not an invitation",
  REFRESH: "this file asks for the latest invitation, it is not one",
};

const ADDED_METHODS = new Set(["", "REQUEST", "PUBLISH"]);

const PARTSTAT_RESPONSES: Record<string, AttendeeResponse> = {
  ACCEPTED: "accepted",
  DECLINED: "declined",
  TENTATIVE: "tentative",
};

const COMMON_ZONES = [
  "Europe/London",
  "Europe/Berlin",
  "Europe/Athens",
  "Europe/Moscow",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

const WEEK_MS = 7 * 86_400_000;

function wallOf(time: ICAL.Time): string {
  return time.isDate ? `${time.toString()}T00:00:00` : time.toString().slice(0, 19);
}

function instantOf(wall: string, timeZone: string): number {
  const guess = Date.parse(`${wall}Z`);
  const first = guess - zoneOffset(guess, timeZone);
  return guess - zoneOffset(first, timeZone);
}

function zoneLike(timezone: ICAL.Timezone, year: number): string | null {
  const samples = Array.from({ length: 53 }, (_, week) => {
    const at = Date.UTC(year, 0, 1, 12) + week * WEEK_MS;
    const wall = ICAL.Time.fromJSDate(new Date(at), true);
    return { at, offset: timezone.utcOffset(wall) * 1000 };
  });
  const fits = (zone: string) =>
    samples.every(({ at, offset }) => zoneOffset(at - offset, zone) === offset);
  return (
    COMMON_ZONES.find(fits) ?? Intl.supportedValuesOf("timeZone").find((zone) => fits(zone)) ?? null
  );
}

function zoneNamer(root: ICAL.Component): (property: ICAL.Property | null) => string {
  const declared = String(root.getFirstPropertyValue("x-wr-timezone") ?? "");
  const fallback = isValidTimeZone(declared) ? declared : "UTC";
  const known = new Map<string, string>();
  return (property) => {
    const time = property?.getFirstValue();
    if (!(time instanceof ICAL.Time)) return fallback;
    const tzid = String(property?.getParameter("tzid") ?? "");
    if (!tzid) return time.zone?.tzid === "UTC" ? "UTC" : fallback;
    if (isValidTimeZone(tzid)) return tzid;
    const key = `${tzid}:${time.year}`;
    const found =
      known.get(key) ??
      (time.zone && time.zone.tzid !== "floating" ? zoneLike(time.zone, time.year) : null) ??
      fallback;
    known.set(key, found);
    return found;
  };
}

function instantIn(time: ICAL.Time, timeZone: string): string {
  if (time.isDate) return time.toString();
  if (time.zone?.tzid === "UTC") return time.toJSDate().toISOString();
  return new Date(instantOf(wallOf(time), timeZone)).toISOString();
}

export function wallIn(iso: string, timeZone: string): string {
  const at = Date.parse(iso);
  return new Date(at + zoneOffset(at, timeZone)).toISOString().slice(0, 19);
}

function textOf(component: ICAL.Component, name: string): string | undefined {
  const value = component.getFirstPropertyValue(name);
  return typeof value === "string" && value ? value : undefined;
}

function detailsOf(
  component: ICAL.Component,
  zoneOf: (property: ICAL.Property | null) => string,
): InvitationDetails {
  const event = new ICAL.Event(component);
  const property = component.getFirstProperty("dtstart");
  if (!property || !event.startDate)
    throw new InvitationRefusedError("That invitation has no start time");
  const timeZone = zoneOf(property);
  const allDay = event.startDate.isDate;
  const shared = {
    title: textOf(component, "summary") ?? "(no title)",
    description: textOf(component, "description"),
    location: textOf(component, "location"),
    allDay,
    timeZone,
    cancelled: textOf(component, "status")?.toUpperCase() === "CANCELLED",
  };
  if (allDay) {
    const wallStart = wallOf(event.startDate);
    const wallEnd = wallOf(event.endDate);
    return {
      ...shared,
      start: `${wallStart}.000Z`,
      end: `${wallEnd}.000Z`,
      wallStart,
      wallEnd,
    };
  }
  const endProperty = component.getFirstProperty("dtend");
  const start = instantIn(event.startDate, timeZone);
  const end = instantIn(event.endDate, endProperty ? zoneOf(endProperty) : timeZone);
  return {
    ...shared,
    start,
    end,
    wallStart: wallIn(start, timeZone),
    wallEnd: wallIn(end, timeZone),
  };
}

function personOf(property: ICAL.Property): EventAttendee | null {
  const value = String(property.getFirstValue() ?? "");
  const email = /^mailto:/i.test(value)
    ? value.slice(7)
    : String(property.getParameter("email") ?? "");
  if (!email.includes("@")) return null;
  const name = property.getParameter("cn");
  return {
    email,
    name: typeof name === "string" && name ? name : undefined,
    response:
      PARTSTAT_RESPONSES[String(property.getParameter("partstat") ?? "").toUpperCase()] ??
      "needsAction",
    optional: String(property.getParameter("role") ?? "").includes("OPT") || undefined,
  };
}

function datesOf(
  component: ICAL.Component,
  name: string,
  zoneOf: (property: ICAL.Property | null) => string,
): string[] {
  return component.getAllProperties(name).flatMap((property) => {
    const timeZone = zoneOf(property);
    return property.getValues().flatMap((value: unknown) => {
      if (value instanceof ICAL.Period) return [instantIn(value.start, timeZone)];
      return value instanceof ICAL.Time ? [instantIn(value, timeZone)] : [];
    });
  });
}

function storedIcs(root: ICAL.Component, events: ICAL.Component[]): string {
  const stored = new ICAL.Component(["vcalendar", [], []]);
  stored.updatePropertyWithValue("prodid", "-//Metis Suite//CalDAV//EN");
  stored.updatePropertyWithValue("version", "2.0");
  for (const timezone of root.getAllSubcomponents("vtimezone")) {
    stored.addSubcomponent(new ICAL.Component(structuredClone(timezone.toJSON())));
  }
  for (const event of events) {
    const copy = new ICAL.Component(structuredClone(event.toJSON()));
    copy.removeAllSubcomponents("valarm");
    stored.addSubcomponent(copy);
  }
  return stored.toString();
}

export function readInvitation(ics: string): InvitationFile {
  const root = rootOf(ics);
  const events = root?.getAllSubcomponents("vevent") ?? [];
  const [first] = events;
  if (!root || !first) throw new InvitationRefusedError("That file holds no calendar event");

  const method = String(root.getFirstPropertyValue("method") ?? "").toUpperCase();
  if (!ADDED_METHODS.has(method)) {
    return { skipped: SKIPPED_METHODS[method] ?? "this file is not an invitation" };
  }

  const uid = textOf(first, "uid") ?? crypto.randomUUID();
  const own = events.filter((event) => event === first || textOf(event, "uid") === uid);
  const zoneOf = zoneNamer(root);
  const master = own.find((event) => !event.hasProperty("recurrence-id"));
  const series = master ? detailsOf(master, zoneOf) : null;
  if (series?.cancelled) return { skipped: "this file cancels a meeting, so nothing was added" };

  const moved = own.flatMap((event) => {
    const property = event.getFirstProperty("recurrence-id");
    const original = property?.getFirstValue();
    if (!(original instanceof ICAL.Time)) return [];
    return [{ ...detailsOf(event, zoneOf), original: instantIn(original, zoneOf(property)) }];
  });

  if (!master && moved.every((occurrence) => occurrence.cancelled)) {
    return { skipped: "this file cancels a meeting, so nothing was added" };
  }

  const source = master ?? first;
  const organizer = source.getFirstProperty("organizer");
  const host = organizer ? personOf(organizer) : null;
  const rrule = source.getFirstPropertyValue("rrule");
  const sequence = Math.max(
    ...own.map((event) => Number(event.getFirstPropertyValue("sequence") ?? 0) || 0),
  );
  return {
    invitation: {
      uid,
      sequence,
      organizer: host ? { email: host.email, name: host.name } : undefined,
      attendees: source
        .getAllProperties("attendee")
        .flatMap((property) => personOf(property) ?? []),
      series,
      rrule: master && rrule instanceof ICAL.Recur ? rrule : null,
      added: master ? datesOf(master, "rdate", zoneOf) : [],
      skipped: master ? datesOf(master, "exdate", zoneOf) : [],
      moved,
      ics: storedIcs(root, own),
    },
  };
}

function rootOf(ics: string): ICAL.Component | null {
  try {
    const parsed: unknown = ICAL.parse(ics);
    if (!Array.isArray(parsed)) return null;
    const jcal: unknown = typeof parsed[0] === "string" ? parsed : parsed[0];
    return Array.isArray(jcal) ? new ICAL.Component(jcal) : null;
  } catch {
    return null;
  }
}

export function repeats(invitation: Invitation): boolean {
  return invitation.rrule !== null || invitation.added.length > 0;
}

export function standalone(invitation: Invitation): Invitation {
  if (invitation.series) return invitation;
  const [only, ...others] = invitation.moved.filter((occurrence) => !occurrence.cancelled);
  if (!only) throw new InvitationRefusedError("That file holds no calendar event");
  if (others.length > 0) {
    throw new InvitationRefusedError(
      `This file changes dates of "${only.title}", which is not in this calendar, so nothing was added`,
    );
  }
  return { ...invitation, series: only, moved: [] };
}

export function ownCopyDraft(
  invitation: Invitation,
  details: InvitationDetails,
  calendarId: string | undefined,
): EventDraft {
  return {
    calendarId,
    title: details.title,
    description: [details.description, peopleNote(invitation)].filter(Boolean).join("\n\n"),
    location: details.location,
    start: details.start,
    end: details.end,
    allDay: details.allDay,
    timeZone: details.timeZone,
  };
}

const MAX_CHANGED_DATES = 100;

export function assertFewChanges(invitation: Invitation, count: number): void {
  if (count <= MAX_CHANGED_DATES) return;
  const title = (invitation.series ?? invitation.moved[0])?.title ?? "That meeting";
  throw new InvitationRefusedError(
    `"${title}" has more than ${MAX_CHANGED_DATES} moved or skipped dates, so it was not added`,
  );
}

const MAX_NAMED_GUESTS = 50;

function personLabel(person: { email: string; name?: string }): string {
  return person.name ? `${person.name} <${person.email}>` : person.email;
}

function peopleNote(invitation: Invitation): string {
  const more = invitation.attendees.length - MAX_NAMED_GUESTS;
  const guests = invitation.attendees.slice(0, MAX_NAMED_GUESTS).map(personLabel);
  if (more > 0) guests.push(`${more} more`);
  return [
    invitation.organizer ? `Organizer: ${personLabel(invitation.organizer)}` : "",
    guests.length > 0 ? `Guests: ${guests.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
