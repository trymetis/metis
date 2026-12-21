import { calendarCollectionUrl } from "@metis/e2e/lib/calendars";
import { env } from "@metis/e2e/lib/env";
import type { Page } from "@playwright/test";

import { vcalendar } from "../../seed/ics";
import { REBRAND_REVIEW } from "../../seed/mailbox/anchors";
import { REVIEW_WEEK, timedEvent, toolbar } from "../calendar";
import { expect, test, uniqueName } from "../fixtures";
import { calendarPath } from "../harness";
import { openSearch, typeQuery } from "../search";

const WORK_COLLECTION = calendarCollectionUrl(env.servers.caldavOrigin, env.caldav.user, "work");
const INVITE_HREF = `${WORK_COLLECTION}rebrand-review.ics`;
const AUTH = `Basic ${Buffer.from(`${env.caldav.user}:${env.caldav.pass}`).toString("base64")}`;

function inviteEvent(): string {
  return vcalendar([REBRAND_REVIEW]);
}

async function putEvent(href: string, ics: string): Promise<void> {
  const res = await fetch(href, {
    method: "PUT",
    headers: {
      authorization: AUTH,
      "content-type": "text/calendar; charset=utf-8",
    },
    body: ics,
  });
  if (!res.ok) throw new Error(`PUT ${href}: HTTP ${res.status}`);
}

async function getEvent(href: string): Promise<string> {
  const res = await fetch(href, { headers: { authorization: AUTH } });
  if (!res.ok) throw new Error(`GET ${href}: HTTP ${res.status}`);
  return res.text();
}

async function deleteEvent(href: string): Promise<void> {
  await fetch(href, { method: "DELETE", headers: { authorization: AUTH } });
}

async function openCalendarWeek(page: Page, path: string) {
  await page.clock.setFixedTime(REVIEW_WEEK);
  await page.goto(path);
  await expect(
    toolbar(page).getByRole("heading", { level: 1, name: "October 2026" }),
  ).toBeVisible();
  await expect(toolbar(page).getByRole("button", { name: "Week", exact: true })).toBeVisible();
}

function eventPopover(page: Page, title: string) {
  return page.getByRole("dialog").filter({
    has: page.getByRole("heading", { level: 2, name: title, exact: true }),
  });
}

export default function calendarSpecs() {
  test("create, edit and delete an event on the CalDAV calendar", async ({
    page,
    account,
  }, testInfo) => {
    const title = uniqueName(testInfo);
    const renamed = `${title}-edited`;
    await openCalendarWeek(page, calendarPath(account));

    await toolbar(page).getByRole("heading", { level: 1 }).click();
    await page.keyboard.press("c");
    await page.keyboard.press("n");
    const dialog = page.getByRole("dialog", { name: "New event" });
    await dialog.getByRole("textbox", { name: "Event title" }).fill(title);
    await expect(dialog.getByRole("combobox", { name: "Starts at" })).toContainText("1:00 PM");
    await dialog.getByRole("combobox").filter({ hasText: "Fernhill Calendar" }).click();
    await page
      .getByRole("listbox")
      .getByRole("option", { name: "Work · Fernhill Calendar", exact: true })
      .click();
    await expect(
      dialog.getByRole("textbox", { name: "Event title" }),
      "the typed title survives until Save",
    ).toHaveValue(title);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    const created = timedEvent(page, `${title} 1pm – 2pm`);
    await expect(created).toBeVisible();

    await created.click();
    await eventPopover(page, title).getByRole("button", { name: "Edit event" }).click();
    const edit = page.getByRole("dialog", { name: "Edit event" });
    await expect(edit.getByRole("combobox").filter({ hasText: "Fernhill Calendar" })).toContainText(
      "Work · Fernhill Calendar",
    );
    await edit.getByRole("textbox", { name: "Event title" }).fill(renamed);
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    await expect(edit).toBeHidden();
    const edited = timedEvent(page, `${renamed} 1pm – 2pm`);
    await expect(edited).toBeVisible();
    await page.reload();
    await expect(edited).toBeVisible();
    await expect(created).toHaveCount(0);

    await edited.click();
    await eventPopover(page, renamed).getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete event" }).click();
    await page
      .getByRole("alertdialog", { name: `Delete ${renamed}?` })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(eventPopover(page, renamed)).toHaveCount(0);
    await expect(edited).toHaveCount(0);
    await page.reload();
    await expect(timedEvent(page, "Design review 3pm – 4pm")).toBeVisible();
    await expect(edited).toHaveCount(0);
  });

  test("respond to the seeded invite, then restore the original response", async ({
    page,
    account,
  }) => {
    const invite = inviteEvent();
    const review = timedEvent(page, "Rebrand review 3pm – 3:45pm");
    await putEvent(INVITE_HREF, invite);
    try {
      await openCalendarWeek(page, calendarPath(account));
      await review.click();
      const popover = eventPopover(page, "Rebrand review");
      const yes = popover.getByRole("button", { name: "Yes", exact: true });
      await expect(yes).toHaveAttribute("aria-pressed", "false");
      await yes.click();
      await expect(yes).toHaveAttribute("aria-pressed", "true");
      await expect
        .poll(async () => (await getEvent(INVITE_HREF)).replace(/\r\n /g, ""))
        .toMatch(/ATTENDEE[^\r\n]*PARTSTAT=ACCEPTED[^\r\n]*mailto:ana@demo\.trymetis\.email/);

      await putEvent(INVITE_HREF, invite);
      await page.reload();
      await review.click();
      await expect(yes).toHaveAttribute("aria-pressed", "false");
      expect(await getEvent(INVITE_HREF)).toContain("PARTSTAT=NEEDS-ACTION");
    } finally {
      await deleteEvent(INVITE_HREF);
    }
    await page.reload();
    await expect(timedEvent(page, "Design review 3pm – 4pm")).toBeVisible();
    await expect(review).toHaveCount(0);
  });

  test("links in an event open cleaned in a new tab from the popover and from search, and stay as written with link cleaning off", async ({
    page,
    account,
    rpc,
  }, testInfo) => {
    const title = uniqueName(testInfo);
    const href = `${WORK_COLLECTION}${title}.ics`;
    const room = "https://linkroom.app/r/harbour?utm_source=invite";
    const brief = "https://docs.example/brief?utm_medium=email&id=42";
    const agenda = Array.from(
      { length: 12 },
      (_, i) =>
        `${i + 1}. Walk through the venue shortlist, the catering quotes and the floor plan.`,
    ).join("\n");
    await putEvent(
      href,
      vcalendar([
        {
          uid: `${title}@demo.trymetis.email`,
          summary: title,
          start: "2026-10-08T10:00:00",
          end: "2026-10-08T11:00:00",
          location: room,
          description: `${agenda}\nBrief: ${brief}.`,
        },
      ]),
    );
    const event = timedEvent(page, `${title} 10am – 11am`);
    try {
      await openCalendarWeek(page, calendarPath(account));
      await event.click();
      const popover = eventPopover(page, title);
      const roomLink = popover.getByRole("link", { name: room, exact: true });
      await expect(roomLink).toHaveAttribute("href", "https://linkroom.app/r/harbour");
      await expect(roomLink).toHaveAttribute("target", "_blank");
      await expect(roomLink).toHaveAttribute("rel", "noopener noreferrer");
      await expect(popover.getByRole("button", { name: "Copy location link" })).toBeVisible();
      const briefLink = popover.getByRole("link", { name: brief, exact: true });
      await briefLink.scrollIntoViewIfNeeded();
      await expect(briefLink, "the end of a long description is shown").toBeVisible();
      await expect(briefLink).toHaveAttribute("href", "https://docs.example/brief?id=42");
      await page.keyboard.press("Escape");

      const dialog = await openSearch(page);
      await typeQuery(page, `type:event "${title}" after:2026-10-01 before:2026-10-15`);
      const preview = dialog.getByRole("complementary", { name: "Preview" });
      await expect(preview.getByRole("heading", { name: title })).toBeVisible();
      await expect(preview.getByRole("link", { name: room, exact: true })).toHaveAttribute(
        "href",
        "https://linkroom.app/r/harbour",
      );
      await expect(preview.getByRole("link", { name: brief, exact: true })).toHaveAttribute(
        "href",
        "https://docs.example/brief?id=42",
      );
      await page.keyboard.press("Escape");

      await page.goto("/settings/privacy");
      const toggle = page.getByRole("main").getByRole("switch", {
        name: "Clean tracking from links",
      });
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      const saved = page.waitForResponse("**/rpc/user/updatePreferences");
      await toggle.click();
      expect((await saved).ok()).toBe(true);
      await openCalendarWeek(page, calendarPath(account));
      await event.click();
      await expect(
        eventPopover(page, title).getByRole("link", { name: room, exact: true }),
      ).toHaveAttribute("href", room);
    } finally {
      await rpc("user.updatePreferences", { cleanLinks: true });
      await deleteEvent(href);
    }
  });

  test("the 24-hour time format from Account settings shows in the calendar and goes back to automatic", async ({
    page,
    account,
    rpc,
  }) => {
    await page.goto("/settings/account");
    const timeFormat = page.getByRole("combobox", { name: "Time format" });
    await expect(timeFormat).toContainText("Automatic (3:30 PM)");
    try {
      const saved = page.waitForResponse("**/rpc/user/updatePreferences");
      await timeFormat.click();
      await page.getByRole("option", { name: "24-hour (15:30)" }).click();
      expect((await saved).ok()).toBe(true);
      await expect(timeFormat).toContainText("24-hour (15:30)");

      await openCalendarWeek(page, calendarPath(account));
      await expect(timedEvent(page, "Design review 15:00 – 16:00")).toBeVisible();
      await timedEvent(page, "Design review 15:00 – 16:00").click();
      await expect(eventPopover(page, "Design review")).toContainText("15:00 – 16:00");
    } finally {
      await rpc("user.updatePreferences", { timeFormat: "auto" });
    }
    await page.reload();
    await expect(timedEvent(page, "Design review 3pm – 4pm")).toBeVisible();
  });
}
