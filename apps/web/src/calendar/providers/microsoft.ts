import { Client } from "@microsoft/microsoft-graph-client";
import type {
  Attendee,
  Calendar as GraphCalendar,
  DayOfWeek,
  Event as GraphEvent,
  PatternedRecurrence,
  RecurrencePattern,
  RecurrenceRange,
  WeekIndex,
} from "@microsoft/microsoft-graph-types";
import type ICAL from "ical.js";

import type { ProviderCalendar } from "@/connections";
import { bind } from "@/lib/bind";
import { errorStatus, readTokenMap } from "@/lib/token-map";
import type {
  AttendeeResponse,
  CalendarEvent,
  EventAttendee,
  EventDraft,
  EventPatch,
  EventsResponse,
  ListEventsOptions,
} from "@/types/calendar";

import type { CalendarAdapter, CalendarChangeSignal } from "../adapter";
import { compactConference, conferenceName } from "../conference";
import { htmlToPlainText } from "../description";
import {
  assertFewChanges,
  type Invitation,
  type InvitationDetails,
  type InvitationImport,
  InvitationRefusedError,
  ownCopyDraft,
  repeats,
  standalone,
  wallIn,
} from "../invitation";
import { textEventSearch } from "../text-search";

export function microsoftCalendar(accessToken: string): CalendarAdapter {
  return bind<CalendarAdapter, string>(
    {
      listCalendars,
      listEvents,
      getEvent,
      createEvent,
      importInvitation,
      updateEvent,
      deleteEvent,
      respondToEvent,
      searchAst: (token, search) => textEventSearch((opts) => listEvents(token, opts), search),
      changes,
    },
    accessToken,
  );
}

const DELTA_PAGES = 20;
const LIST_PAGES = 10;
const LIST_PAGE_SIZE = 1000;
const TIMES_SELECT = ["id", "start", "end", "isAllDay", "isCancelled", "showAs", "type"];

interface ListPage {
  value?: GraphEvent[];
  "@odata.nextLink"?: string;
}
const DELTA_WINDOW_DAYS = 90;

interface DeltaPage {
  value?: unknown[];
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
}

async function followDelta(
  client: Client,
  start: string,
): Promise<{ link: string; changed: boolean } | null> {
  let url = start;
  let changed = false;
  for (let page = 0; page < DELTA_PAGES; page += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each delta page needs the previous page's link
    const res: DeltaPage = await client.api(url).get();
    if ((res.value ?? []).length > 0) changed = true;
    if (res["@odata.deltaLink"]) return { link: res["@odata.deltaLink"], changed };
    const next = res["@odata.nextLink"];
    if (!next) return null;
    url = next;
  }
  return null;
}

async function changes(
  accessToken: string,
  calendarIds: string[],
  cursor: string | null,
): Promise<CalendarChangeSignal | null> {
  const client = getGraphClient(accessToken);
  const known = readTokenMap(cursor);
  const next: Record<string, string> = {};
  let changed = false;
  const from = new Date(Date.now() - 86_400_000).toISOString();
  const to = new Date(Date.now() + DELTA_WINDOW_DAYS * 86_400_000).toISOString();
  try {
    for (const calendarId of calendarIds) {
      const own = known[calendarId];
      // oxlint-disable-next-line eslint/no-await-in-loop -- one calendar at a time stays inside Graph's per-mailbox throttling
      const followed = await followDelta(
        client,
        own ??
          `/me/calendars/${calendarId}/calendarView/delta?startDateTime=${from}&endDateTime=${to}`,
      );
      if (!followed) return null;
      next[calendarId] = followed.link;
      if (own ? followed.changed : !!cursor) changed = true;
    }
  } catch (err) {
    if (errorStatus(err) === 410) return { cursor: "", changed: true, expired: true };
    throw err;
  }
  return { cursor: JSON.stringify(next), changed };
}

function getGraphClient(accessToken: string): Client {
  return Client.init({
    authProvider: (done) => done(null, accessToken),
  });
}

function toResponse(value?: string | null): AttendeeResponse | undefined {
  if (value === "accepted" || value === "organizer") return "accepted";
  if (value === "declined") return "declined";
  if (value === "tentativelyAccepted") return "tentative";
  if (value === "notResponded" || value === "none") return "needsAction";
  return undefined;
}

function attendee(raw: Attendee) {
  return {
    email: raw.emailAddress?.address ?? "",
    name: raw.emailAddress?.name ?? undefined,
    response: toResponse(raw.status?.response),
    optional: raw.type === "optional",
  } satisfies EventAttendee;
}

function withZone(value: string | undefined | null, zone: string | undefined | null): string {
  if (!value) return "";
  if (/[Z+]|-\d{2}:\d{2}$/.test(value)) return value;
  return zone === "UTC" || zone === undefined || zone === null ? `${value}Z` : value;
}

function graphDescription(raw: GraphEvent): string | undefined {
  const content = raw.body?.content;
  if (!content) return raw.bodyPreview || undefined;
  if (raw.body?.contentType === "text") return content.trim() || undefined;
  return htmlToPlainText(content) || undefined;
}

function toEvent(raw: GraphEvent, calendarId: string, calendarName?: string): CalendarEvent {
  const meetingUrl = raw.onlineMeeting?.joinUrl ?? raw.onlineMeetingUrl ?? undefined;
  return {
    id: raw.id ?? "",
    calendarId,
    calendarName,
    title: raw.subject || "(no title)",
    description: graphDescription(raw),
    location: raw.location?.displayName ?? undefined,
    start: withZone(raw.start?.dateTime, raw.start?.timeZone),
    end: withZone(raw.end?.dateTime, raw.end?.timeZone),
    allDay: raw.isAllDay === true,
    status: raw.isCancelled ? "cancelled" : raw.showAs === "tentative" ? "tentative" : "confirmed",
    recurring: Boolean(raw.seriesMasterId) || raw.type === "occurrence",
    organizer: raw.organizer?.emailAddress?.address
      ? {
          email: raw.organizer.emailAddress.address,
          name: raw.organizer.emailAddress.name ?? undefined,
        }
      : undefined,
    attendees: raw.attendees?.map(attendee),
    myResponse: toResponse(raw.responseStatus?.response),
    meetingUrl,
    conference: conferenceFrom(raw, meetingUrl),
    timeZone: raw.start?.timeZone ?? null,
    updatedAt: raw.lastModifiedDateTime ?? undefined,
  };
}

const MEETING_PROVIDER_NAMES: Record<string, string> = {
  teamsForBusiness: "Microsoft Teams",
  skypeForBusiness: "Skype for Business",
  skypeForConsumer: "Skype",
};

function conferenceFrom(raw: GraphEvent, meetingUrl: string | undefined) {
  const meeting = raw.onlineMeeting;
  const pin = meeting?.conferenceId ?? undefined;
  const listed = (meeting?.phones ?? []).map((phone) => ({
    number: phone.number ?? "",
    label: phone.type ?? undefined,
    pin,
  }));
  const phones = listed.length
    ? listed
    : [
        ...(meeting?.tollNumber ? [{ number: meeting.tollNumber, label: "Toll", pin }] : []),
        ...(meeting?.tollFreeNumbers ?? []).map((number) => ({
          number,
          label: "Toll-free",
          pin,
        })),
      ];
  return compactConference({
    name: MEETING_PROVIDER_NAMES[raw.onlineMeetingProvider ?? ""] ?? conferenceName(meetingUrl),
    phones,
  });
}

function toGraphBody(draft: EventDraft | EventPatch): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const zone = draft.timeZone ?? "UTC";
  if (draft.title !== undefined) body.subject = draft.title;
  if (draft.description !== undefined) {
    body.body = { contentType: "text", content: draft.description };
  }
  if (draft.location !== undefined) {
    body.location = { displayName: draft.location };
  }
  if (draft.start !== undefined) {
    body.start = { dateTime: draft.start, timeZone: zone };
  }
  if (draft.end !== undefined) {
    body.end = { dateTime: draft.end, timeZone: zone };
  }
  if (draft.allDay !== undefined) body.isAllDay = draft.allDay;
  if (draft.attendees !== undefined) {
    body.attendees = draft.attendees.map((email) => ({
      emailAddress: { address: email },
      type: "required",
    }));
  }
  return body;
}

async function listCalendars(accessToken: string): Promise<ProviderCalendar[]> {
  const data: { value?: GraphCalendar[] } = await getGraphClient(accessToken)
    .api("/me/calendars")
    .top(100)
    .get();

  return (data.value ?? [])
    .filter((item) => Boolean(item.id))
    .map((item) => ({
      id: String(item.id),
      name: item.name || String(item.id),
      description: null,
      color: item.hexColor || null,
      timeZone: null,
      primary: item.isDefaultCalendar === true,
      readOnly: item.canEdit === false,
    }));
}

async function listEvents(accessToken: string, opts: ListEventsOptions): Promise<EventsResponse> {
  const client = getGraphClient(accessToken);
  const calendars = await listCalendars(accessToken);
  const wanted = opts.calendarIds
    ? calendars.filter((c) => opts.calendarIds?.includes(c.id))
    : calendars;

  const pages = await Promise.all(
    wanted.map(async (cal) => {
      let request = client
        .api(`/me/calendars/${cal.id}/calendarView`)
        .query({ startDateTime: opts.timeMin, endDateTime: opts.timeMax })
        .top(Math.min(opts.max ?? LIST_PAGE_SIZE, LIST_PAGE_SIZE))
        .orderby("start/dateTime");
      if (opts.query) request = request.search(`"${opts.query}"`);
      if (opts.fields === "times") request = request.select(TIMES_SELECT);

      const items: GraphEvent[] = [];
      let data: ListPage = await request.get();
      for (let page = 1; ; page += 1) {
        items.push(...(data.value ?? []));
        const next = data["@odata.nextLink"];
        if (!next || page >= LIST_PAGES || (opts.max !== undefined && items.length >= opts.max)) {
          break;
        }
        // oxlint-disable-next-line eslint/no-await-in-loop -- each page needs the previous page's link
        data = await client.api(next).get();
      }
      return items.slice(0, opts.max).map((raw) => toEvent(raw, cal.id, cal.name));
    }),
  );

  return { events: pages.flat() };
}

async function getEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
): Promise<CalendarEvent> {
  const raw: GraphEvent = await getGraphClient(accessToken)
    .api(`/me/calendars/${calendarId}/events/${eventId}`)
    .get();
  return toEvent(raw, calendarId);
}

async function createEvent(accessToken: string, draft: EventDraft): Promise<CalendarEvent> {
  const path = draft.calendarId ? `/me/calendars/${draft.calendarId}/events` : "/me/events";

  const body = toGraphBody(draft);
  if (draft.addMeeting) {
    body.isOnlineMeeting = true;
    body.onlineMeetingProvider = "teamsForBusiness";
  }

  const created: GraphEvent = await getGraphClient(accessToken).api(path).post(body);
  return toEvent(created, draft.calendarId ?? "");
}

const INVITATION_UID = "String {5d3a1c52-8f0e-4f6b-9a37-3f0c7d1b6e42} Name MetisInvitationUid";
const INVITATION_SEQUENCE =
  "String {5d3a1c52-8f0e-4f6b-9a37-3f0c7d1b6e42} Name MetisInvitationSequence";

const DAY_NAMES: Record<string, DayOfWeek> = {
  SU: "sunday",
  MO: "monday",
  TU: "tuesday",
  WE: "wednesday",
  TH: "thursday",
  FR: "friday",
  SA: "saturday",
};
const WEEK: DayOfWeek[] = Object.values(DAY_NAMES);

const WEEK_INDEXES: Record<number, WeekIndex> = {
  1: "first",
  2: "second",
  3: "third",
  4: "fourth",
  [-1]: "last",
};

const GRAPH_RULE_PARTS = new Set(["BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS"]);

function graphPattern(rule: ICAL.Recur, start: Date): RecurrencePattern | null {
  const parts = Object.entries(rule.parts).filter(([, values]) => (values ?? []).length > 0);
  if (parts.some(([name]) => !GRAPH_RULE_PARTS.has(name))) return null;
  const monthDays = rule.parts.BYMONTHDAY ?? [];
  const months = rule.parts.BYMONTH ?? [];
  const positions = rule.parts.BYSETPOS ?? [];
  const days = (rule.parts.BYDAY ?? []).map((value) => {
    const match = /^([+-]?\d+)?([A-Z]{2})$/.exec(value);
    return { position: match?.[1] ? Number(match[1]) : 0, day: DAY_NAMES[match?.[2] ?? ""] };
  });
  const daysOfWeek = days.flatMap(({ day }) => day ?? []);
  if (daysOfWeek.length !== days.length || months.length > 1) return null;
  const { interval } = rule;

  if (rule.freq === "DAILY" || rule.freq === "WEEKLY") {
    if (monthDays.length > 0 || months.length > 0 || positions.length > 0) return null;
    if (days.some(({ position }) => position !== 0)) return null;
    if (rule.freq === "DAILY" && daysOfWeek.length === 0) return { type: "daily", interval };
    if (rule.freq === "DAILY" && interval !== 1) return null;
    return {
      type: "weekly",
      interval,
      daysOfWeek: daysOfWeek.length > 0 ? daysOfWeek : [WEEK[start.getUTCDay()] ?? "monday"],
      firstDayOfWeek: WEEK[(rule.wkst ?? 2) - 1] ?? "monday",
    };
  }

  if (rule.freq !== "MONTHLY" && rule.freq !== "YEARLY") return null;
  const yearly = rule.freq === "YEARLY";
  if (!yearly && months.length > 0) return null;
  const month = yearly ? { month: months[0] ?? start.getUTCMonth() + 1 } : {};
  if (days.length > 0) {
    if (monthDays.length > 0 || (yearly && months.length === 0)) return null;
    const own = days[0]?.position ?? 0;
    const single = days.length === 1 && own !== 0 && positions.length === 0;
    const grouped = days.every(({ position }) => position === 0) && positions.length === 1;
    const index = WEEK_INDEXES[single ? own : grouped ? (positions[0] ?? 0) : 0];
    if (!index) return null;
    const type = yearly ? "relativeYearly" : "relativeMonthly";
    return { type, interval, daysOfWeek, index, ...month };
  }
  const dayOfMonth = monthDays[0] ?? start.getUTCDate();
  if (monthDays.length > 1 || dayOfMonth < 1 || positions.length > 0) return null;
  return { type: yearly ? "absoluteYearly" : "absoluteMonthly", interval, dayOfMonth, ...month };
}

function graphRecurrence(invitation: Invitation, series: InvitationDetails): PatternedRecurrence {
  const { rrule } = invitation;
  const pattern =
    rrule && invitation.added.length === 0
      ? graphPattern(rrule, new Date(`${series.wallStart}Z`))
      : null;
  if (!rrule || !pattern) {
    throw new InvitationRefusedError(
      `Outlook can't repeat "${series.title}" the way its invitation does, so it was not added`,
    );
  }
  const startDate = series.wallStart.slice(0, 10);
  const until = rrule.until
    ? rrule.until.isDate
      ? rrule.until.toString()
      : wallIn(rrule.until.toJSDate().toISOString(), series.timeZone).slice(0, 10)
    : null;
  const range: RecurrenceRange = rrule.count
    ? { type: "numbered", startDate, numberOfOccurrences: rrule.count }
    : until
      ? { type: "endDate", startDate, endDate: until }
      : { type: "noEnd", startDate };
  return { pattern, range: { ...range, recurrenceTimeZone: series.timeZone } };
}

function copyBody(invitation: Invitation, details: InvitationDetails) {
  return {
    ...toGraphBody(ownCopyDraft(invitation, details, undefined)),
    start: { dateTime: details.wallStart, timeZone: details.timeZone },
    end: { dateTime: details.wallEnd, timeZone: details.timeZone },
  };
}

async function changeOccurrences(client: Client, eventId: string, invitation: Invitation) {
  const series = invitation.series;
  const planned = [
    ...invitation.skipped.map((original) => ({ original, moved: null })),
    ...invitation.moved.map((moved) => ({
      original: moved.original,
      moved: moved.cancelled ? null : moved,
    })),
  ];
  /* oxlint-disable eslint/no-await-in-loop -- one occurrence at a time stays inside Graph's per-mailbox throttling */
  for (const { original, moved } of planned) {
    const at = Date.parse(original);
    const listed: ListPage = await client
      .api(`/me/events/${eventId}/instances`)
      .query({
        startDateTime: new Date(at - 60_000).toISOString(),
        endDateTime: new Date(at + 60_000).toISOString(),
      })
      .select(["id", "start"])
      .get();
    const instance = (listed.value ?? []).find((item) =>
      series?.allDay
        ? item.start?.dateTime?.slice(0, 10) === original.slice(0, 10)
        : Date.parse(withZone(item.start?.dateTime, item.start?.timeZone)) === at,
    );
    if (!instance?.id) continue;
    const path = `/me/events/${instance.id}`;
    if (moved) await client.api(path).patch(copyBody(invitation, moved));
    else await client.api(path).delete();
  }
  /* oxlint-enable eslint/no-await-in-loop */
}

async function findInvitation(client: Client, uid: string) {
  const value = encodeURIComponent(uid.replaceAll("'", "''"));
  const own: ListPage = await client
    .api("/me/events")
    .filter(
      `singleValueExtendedProperties/Any(ep: ep/id eq '${INVITATION_UID}' and ep/value eq '${value}')`,
    )
    .expand(`singleValueExtendedProperties($filter=id eq '${INVITATION_SEQUENCE}')`)
    .top(1)
    .get();
  const copy = own.value?.[0];
  if (copy) {
    return { event: copy, sequence: Number(copy.singleValueExtendedProperties?.[0]?.value ?? 0) };
  }
  const received: ListPage = await client
    .api("/me/events")
    .filter(`iCalUId eq '${value}'`)
    .top(1)
    .get();
  const event = received.value?.[0];
  return event ? { event, sequence: null } : null;
}

async function importInvitation(
  accessToken: string,
  calendarId: string | undefined,
  invitation: Invitation,
): Promise<InvitationImport> {
  const client = getGraphClient(accessToken);
  assertFewChanges(invitation, invitation.moved.length + invitation.skipped.length);

  const found = await findInvitation(client, invitation.uid);
  if (found && (found.sequence === null || invitation.sequence <= found.sequence)) {
    return { event: toEvent(found.event, calendarId ?? ""), outcome: "unchanged" };
  }
  if (found?.event.id && !invitation.series) {
    await changeOccurrences(client, found.event.id, invitation);
    await client.api(`/me/events/${found.event.id}`).patch({
      singleValueExtendedProperties: [
        { id: INVITATION_SEQUENCE, value: String(invitation.sequence) },
      ],
    });
    return { event: toEvent(found.event, calendarId ?? ""), outcome: "updated" };
  }

  const { series } = standalone(invitation);
  if (!series) throw new InvitationRefusedError("That file holds no calendar event");
  const recurring = repeats(invitation);
  const created: GraphEvent = await client
    .api(calendarId ? `/me/calendars/${calendarId}/events` : "/me/events")
    .post({
      ...copyBody(invitation, series),
      ...(recurring ? { recurrence: graphRecurrence(invitation, series) } : {}),
      singleValueExtendedProperties: [
        { id: INVITATION_UID, value: invitation.uid },
        { id: INVITATION_SEQUENCE, value: String(invitation.sequence) },
      ],
    });
  if (created.id && recurring) {
    try {
      await changeOccurrences(client, created.id, invitation);
    } catch (err) {
      await client
        .api(`/me/events/${created.id}`)
        .delete()
        .catch(() => {});
      throw err;
    }
  }
  if (found?.event.id) await client.api(`/me/events/${found.event.id}`).delete();
  return {
    event: toEvent(created, calendarId ?? ""),
    outcome: found ? "updated" : "added",
  };
}

async function updateEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
  patch: EventPatch,
): Promise<CalendarEvent> {
  const updated: GraphEvent = await getGraphClient(accessToken)
    .api(`/me/events/${eventId}`)
    .patch(toGraphBody(patch));
  return toEvent(updated, calendarId);
}

async function deleteEvent(
  accessToken: string,
  _calendarId: string,
  eventId: string,
): Promise<void> {
  await getGraphClient(accessToken).api(`/me/events/${eventId}`).delete();
}

const RESPOND_PATH: Record<AttendeeResponse, string | null> = {
  accepted: "accept",
  declined: "decline",
  tentative: "tentativelyAccept",
  needsAction: null,
};

async function respondToEvent(
  accessToken: string,
  _calendarId: string,
  eventId: string,
  response: AttendeeResponse,
): Promise<null> {
  const action = RESPOND_PATH[response];
  if (!action) throw new Error("Outlook cannot reset an invite response");

  await getGraphClient(accessToken)
    .api(`/me/events/${eventId}/${action}`)
    .post({ sendResponse: true });
  return null;
}
