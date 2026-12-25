import { afterAll, beforeAll, expect, test } from "vitest";

import type { Account } from "../../clients/harness";
import type { Rpc } from "../../clients/rpc";
import { env } from "../../lib/env";
import { uniqueName } from "../support/poll";
import { ana, scope } from "../support/session";
import { at, cel, edge, graphOf, lit, node, type RunDetail, waitForRun } from "../support/workflow";

const COLLECTION = `/${env.caldav.user}/work/`;
const ORGANIZER = "kenji@aozora.example";
const GUEST = "cy@aozora.example";
const ZONE = "W. Europe Standard Time";

const VTIMEZONE = [
  "BEGIN:VTIMEZONE",
  `TZID:${ZONE}`,
  "BEGIN:STANDARD",
  "DTSTART:16010101T030000",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10",
  "END:STANDARD",
  "BEGIN:DAYLIGHT",
  "DTSTART:16010101T020000",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3",
  "END:DAYLIGHT",
  "END:VTIMEZONE",
];

let rpc: Rpc;
let account: Account;
let calendar: string;
let drive: string;
let work: string;
const names: string[] = [];

interface Occurrence {
  title: string;
  start: string;
  organizer?: { email: string };
  attendees?: { email: string }[];
}

beforeAll(async () => {
  ({ rpc, account } = await ana());
  const { directory } = await rpc<{
    directory: {
      calendars: { id: string; slug: string }[];
      drives: { id: string; slug: string }[];
    };
  }>("workflows.list", scope(account));
  calendar = directory.calendars.find((c) => c.slug === account.calendarSlug)?.id ?? "";
  drive = directory.drives.find((d) => d.slug === account.driveSlugs.webdav)?.id ?? "";
  const { calendars } = await rpc<{ calendars: { id: string }[] }>("calendarEvents.calendars", {
    ...scope(account),
    calendarSlug: account.calendarSlug,
  });
  work = calendars.find((c) => c.id.endsWith(COLLECTION))?.id ?? "";
  if (!calendar || !drive || !work) {
    throw new Error("the CalDAV work calendar or the WebDAV drive is missing");
  }
});

afterAll(async () => {
  const driveScope = { workspaceSlug: account.workspaceSlug, driveSlug: account.driveSlugs.webdav };
  const { entries } = await rpc<{ entries: { id: string; name: string }[] }>("drive.list", {
    ...driveScope,
    parentId: null,
  });
  for (const entry of entries.filter((e) => names.some((name) => e.name.startsWith(name)))) {
    await rpc("drive.delete", { ...driveScope, fileId: entry.id });
  }
  for (const { path } of await stored()) await dav(path, "DELETE");
});

function dav(path: string, method: string, body?: string, headers: Record<string, string> = {}) {
  return fetch(`${env.servers.caldavOrigin}${path}`, {
    method,
    headers: {
      authorization: `Basic ${btoa(`${env.caldav.user}:${env.caldav.pass}`)}`,
      ...headers,
    },
    body,
  });
}

async function stored(uid?: string): Promise<{ path: string; ics: string }[]> {
  const listing = await dav(COLLECTION, "PROPFIND", undefined, { depth: "1" });
  const paths = [...(await listing.text()).matchAll(/<href>([^<]+\.ics)<\/href>/g)].flatMap(
    (match) => match[1] ?? [],
  );
  const found: { path: string; ics: string }[] = [];
  for (const path of paths) {
    const ics = (await (await dav(path, "GET")).text()).replace(/\r?\n[ \t]/g, "");
    const own = uid ? ics.includes(`UID:${uid}`) : names.some((name) => ics.includes(name));
    if (own) found.push({ path, ics });
  }
  return found;
}

interface FileOptions {
  method?: string;
  sequence?: number;
  hour?: number;
  lines?: string[];
  more?: string[];
}

function invitation(title: string, options: FileOptions = {}): string {
  const { method = "REQUEST", sequence = 0, hour = 10, lines = [], more = [] } = options;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//metis-e2e//invitations//EN",
    `METHOD:${method}`,
    ...VTIMEZONE,
    "BEGIN:VEVENT",
    `UID:${title}@aozora.example`,
    `SEQUENCE:${sequence}`,
    "DTSTAMP:20260901T090000Z",
    `DTSTART;TZID=${ZONE}:20270706T${hour}0000`,
    `DTEND;TZID=${ZONE}:20270706T${hour + 1}0000`,
    `SUMMARY:${title}`,
    `ORGANIZER;CN=Kenji Watanabe:mailto:${ORGANIZER}`,
    `ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:${account.email}`,
    `ATTENDEE;PARTSTAT=ACCEPTED:mailto:${GUEST}`,
    ...lines,
    "END:VEVENT",
    ...more,
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

function newTitle(): string {
  const title = uniqueName();
  names.push(title);
  return title;
}

async function add(title: string, content: string): Promise<{ run: RunDetail; detail: string }> {
  const { workflow } = await rpc<{ workflow: { id: string } }>("workflows.create", {
    ...scope(account),
    workflow: {
      name: uniqueName(),
      enabled: true,
      graph: graphOf(
        [
          node("manual", "trigger.manual", at(0)),
          node("write", "drive.write", at(1), {
            drive: lit(drive),
            folder: lit(""),
            name: lit(`${title}-${crypto.randomUUID()}.ics`),
            content: lit(content),
          }),
          node("import", "calendar.importIcs", at(2), {
            source: cel("item"),
            calendar: lit(calendar),
            calendarId: lit(work),
          }),
        ],
        [edge("manual", "write"), edge("write", "import")],
      ),
    },
  });
  try {
    const { runId } = await rpc<{ runId: string }>("workflows.run", {
      ...scope(account),
      id: workflow.id,
    });
    const run = await waitForRun(rpc, account, runId);
    const full = await rpc<{
      run: { nodes: { nodeId: string; items: { detail: string | null }[] }[] };
    }>("workflows.getRun", { ...scope(account), runId });
    const step = full.run.nodes.find((n) => n.nodeId === "import");
    return { run, detail: step?.items[0]?.detail ?? "" };
  } finally {
    await rpc("workflows.delete", { ...scope(account), id: workflow.id });
  }
}

async function occurrences(title: string): Promise<Occurrence[]> {
  const { events } = await rpc<{ events: Occurrence[] }>("calendarEvents.list", {
    ...scope(account),
    calendarSlug: account.calendarSlug,
    timeMin: "2027-07-01T00:00:00.000Z",
    timeMax: "2027-09-01T00:00:00.000Z",
  });
  return events
    .filter((event) => event.title === title)
    .toSorted((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

const startsOf = (events: Occurrence[]) =>
  events.map((event) => new Date(event.start).toISOString());

test("an invitation keeps its organizer, its guests and its own ID", async () => {
  const title = newTitle();
  const { run, detail } = await add(title, invitation(title));
  expect(run.status, run.error ?? "").toBe("completed");
  expect(detail).toBe(`added ${title}`);

  const [event, ...others] = await occurrences(title);
  expect(others).toEqual([]);
  expect(event?.organizer?.email).toBe(ORGANIZER);
  expect(event?.attendees?.map((a) => a.email)).toEqual([account.email, GUEST]);
  expect(startsOf(event ? [event] : [])).toEqual(["2027-07-06T08:00:00.000Z"]);

  const files = await stored(`${title}@aozora.example`);
  expect(files).toHaveLength(1);
  expect(files[0]?.ics).not.toContain("METHOD:");
});

test("the same invitation is added once, and a newer one updates it", async () => {
  const title = newTitle();
  await add(title, invitation(title));
  const again = await add(title, invitation(title));
  expect(again.run.status).toBe("completed");
  expect(again.detail).toBe(`${title} is already in the calendar`);
  expect(startsOf(await occurrences(title))).toEqual(["2027-07-06T08:00:00.000Z"]);

  const newer = await add(title, invitation(title, { sequence: 1, hour: 14 }));
  expect(newer.detail).toBe(`updated ${title}`);
  expect(startsOf(await occurrences(title))).toEqual(["2027-07-06T12:00:00.000Z"]);

  const older = await add(title, invitation(title));
  expect(older.detail).toBe(`${title} is already in the calendar`);
  expect(startsOf(await occurrences(title))).toEqual(["2027-07-06T12:00:00.000Z"]);
});

for (const [method, reason] of [
  ["CANCEL", "this file cancels a meeting, so nothing was added"],
  ["REPLY", "this file is a guest's answer, not an invitation"],
] as const) {
  test(`a ${method} file adds nothing and the run completes`, async () => {
    const title = newTitle();
    const { run, detail } = await add(title, invitation(title, { method }));
    expect(run.status, run.error ?? "").toBe("completed");
    expect(detail).toBe(reason);
    expect(await occurrences(title)).toEqual([]);
  });
}

test("a repeating invitation keeps its repeats, its skipped date and its moved date", async () => {
  const title = newTitle();
  const { detail } = await add(
    title,
    invitation(title, {
      lines: ["RRULE:FREQ=WEEKLY;COUNT=4", `EXDATE;TZID=${ZONE}:20270713T100000`],
      more: [
        "BEGIN:VEVENT",
        `UID:${title}@aozora.example`,
        "DTSTAMP:20260901T090000Z",
        `RECURRENCE-ID;TZID=${ZONE}:20270720T100000`,
        `DTSTART;TZID=${ZONE}:20270721T140000`,
        `DTEND;TZID=${ZONE}:20270721T150000`,
        `SUMMARY:${title}`,
        "END:VEVENT",
      ],
    }),
  );
  expect(detail).toBe(`added ${title}`);
  expect(startsOf(await occurrences(title))).toEqual([
    "2027-07-06T08:00:00.000Z",
    "2027-07-21T12:00:00.000Z",
    "2027-07-27T08:00:00.000Z",
  ]);
});
