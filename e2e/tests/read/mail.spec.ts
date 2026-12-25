import { readFile } from "node:fs/promises";

import { PEOPLE, SUBJECTS } from "@metis/e2e/lib/cast";
import type { Locator } from "@playwright/test";
import { z } from "zod";

import { expect, test } from "../fixtures";
import { mailPath, workspacePath } from "../harness";
import {
  anyRowLabel,
  expandSummary,
  folders,
  mailAgent,
  mailList,
  mailRow,
  messageHeading,
  messageToolbar,
  openFromMore,
  openMail,
  openMessageDetails,
  rowLabel,
  scheduledRow,
  showTab,
  summaryCard,
} from "../mail";

const SEEDED = [
  "Rebrand kickoff",
  "Your order A-42 has shipped",
  "Invitation: Rebrand review @ Thu Oct 8, 2026 15:00 UTC",
  "INR 1,250.00 debited from a/c **4821",
  "This week at the shop",
];
const TAB_OF: Record<string, string> = { Promo: "Promos" };

test("the inbox lists the seeded messages with their decision-model labels", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  expect(await page.title()).toContain(account.email);
  await showTab(page, "All");
  for (const subject of SEEDED) await expect(mailRow(page, subject)).toBeVisible();
  for (const subject of [
    "Rebrand kickoff",
    "Your order A-42 has shipped",
    "This week at the shop",
  ]) {
    await expect(anyRowLabel(mailRow(page, subject)), subject).toBeVisible();
  }
});

test("a label tab shows only that label", async ({ page, account }) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  const chip = anyRowLabel(mailRow(page, "Rebrand kickoff"));
  await expect(chip).toBeVisible();
  const label = (await chip.innerText()).trim();
  await showTab(page, TAB_OF[label] ?? label);
  const rows = mailList(page);
  await expect(mailRow(page, "Rebrand kickoff")).toBeVisible();
  for (const row of await rows.all()) await expect(rowLabel(row, label)).toBeVisible();
});

test("the Clients custom label is listed", async ({ page, account }) => {
  await page.goto(mailPath(account));
  await expect(folders(page).getByRole("link", { name: "Clients", exact: true })).toBeVisible();
});

test("opening a message shows its summary card and three smart replies", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, "Rebrand kickoff");
  const main = page.getByRole("main");
  await expandSummary(page);
  await expect(summaryCard(page).getByText("TL;DR", { exact: true })).toBeVisible();
  await expect(main.getByRole("group", { name: "Smart replies" }).getByRole("button")).toHaveCount(
    3,
  );
  await expect(main.getByRole("button", { name: "Confirm both" })).toBeVisible();
});

test("an HTML message fills the reading pane and never scrolls sideways", async ({
  page,
  account,
}) => {
  const subject = "This week at the shop";
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, subject);
  const frame = page.getByRole("main").locator(`iframe[title="Email: ${subject}"]`);
  await expect(frame).toBeVisible();
  await expect.poll(async () => (await frame.boundingBox())?.width ?? 0).toBeGreaterThan(680);
  const content = await (await frame.elementHandle())?.contentFrame();
  if (!content) throw new Error("the message frame has no document");
  const overflow = z
    .number()
    .parse(
      await content.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      ),
    );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("View original shows the summary and the raw source, and downloads and copies the same message", async ({
  page,
  account,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, SUBJECTS.kickoff);
  const tab = await openFromMore(page, "View original");
  await expect(tab.getByRole("heading", { level: 1, name: "Original message" })).toBeVisible();
  await expect(tab).toHaveTitle(`Original — ${SUBJECTS.kickoff}`);

  const summary = tab.getByLabel("Message summary");
  await expect(summary.getByRole("term")).toHaveText([
    "Message ID",
    "Date",
    "From",
    "To",
    "Subject",
    "SPF",
    "DKIM",
    "DMARC",
  ]);
  await expect(summary.getByRole("definition")).toHaveText([
    /^<[0-9a-z]+@demo\.trymetis\.email>$/,
    "Mon, 21 Sep 2026 09:15:00 +0000",
    `${PEOPLE.raj.name} <${PEOPLE.raj.email}>`,
    `${PEOPLE.ana.name} <${PEOPLE.ana.email}>`,
    SUBJECTS.kickoff,
    "Not reported",
    "Not reported",
    "Not reported",
  ]);
  await expect(tab.getByText(/^Authentication results as reported by/)).toHaveCount(0);

  const shown = (await tab.getByLabel("Raw message").textContent()) ?? "";
  const messageId = (await summary.getByRole("definition").first().textContent()) ?? "";
  expect(shown).toContain(`Message-ID: ${messageId}`);
  expect(shown).toContain(`Subject: ${SUBJECTS.kickoff}`);
  expect(shown).toContain("We agreed to start the rebrand on October 5.");

  const download = tab.waitForEvent("download");
  await tab.getByRole("link", { name: "Download original" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`${SUBJECTS.kickoff}.eml`);
  const saved = await readFile(await file.path(), "utf8");
  expect(saved.replace(/\r\n/g, "\n")).toBe(shown.replace(/\r\n/g, "\n"));

  const copy = tab.getByRole("button", { name: "Copy to clipboard" });
  await copy.click();
  await expect(tab.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await tab.evaluate("navigator.clipboard.readText()")).toBe(shown);
  await expect(copy).toBeVisible();
  await tab.close();
});

test("View original shows the sender checks the receiving server reported, and who reported them", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, SUBJECTS.shipment);
  const tab = await openFromMore(page, "View original");
  const summary = tab.getByLabel("Message summary");
  const checks = ["SPF", "DKIM", "DMARC"];
  await expect(summary.getByRole("term")).toHaveText([
    "Message ID",
    "Date",
    "From",
    "To",
    "Subject",
    ...checks,
  ]);
  const values = summary.getByRole("definition");
  await expect(values.nth(4)).toHaveText(SUBJECTS.shipment);
  await expect(values.nth(5)).toHaveText("PASS");
  await expect(values.nth(6)).toHaveText("FAIL");
  await expect(values.nth(7)).toHaveText("PASS");
  await expect(values.nth(5)).toHaveClass(/\bpass\b/);
  await expect(values.nth(6)).toHaveClass(/\bfail\b/);
  await expect(
    tab.getByText("Authentication results as reported by mx.demo.trymetis.email.", {
      exact: true,
    }),
  ).toBeVisible();
  expect((await tab.getByLabel("Raw message").textContent()) ?? "").toContain(
    "Authentication-Results: mx.demo.trymetis.email; spf=pass",
  );
  await tab.close();
});

test("Message details lists who, when and the server's sender checks, and leads to all headers", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, SUBJECTS.shipment);
  const details = await openMessageDetails(page);
  const row = (term: string) =>
    details
      .locator("dt")
      .getByText(term, { exact: true })
      .locator("xpath=following-sibling::dd[1]");
  await expect(row("To")).toContainText(account.email);
  await expect(row("Date")).toHaveText(/^\w{3}, Sep \d{1,2}, 2026, \d{1,2}:\d{2} [AP]M$/);
  await expect(row("Subject")).toHaveText(SUBJECTS.shipment);
  await expect(row("Message ID")).toHaveText(/^<.+@.+>$/);
  await expect(row("Security").getByRole("button")).toHaveText(["SPF", "DKIM", "DMARC"]);
  for (const check of ["SPF pass", "DKIM fail", "DMARC pass"]) {
    await expect(row("Security").getByRole("button", { name: check, exact: true })).toBeVisible();
  }
  await row("Security").getByRole("button", { name: "DKIM fail" }).click();
  await expect(row("Security")).toContainText(
    "The mail's signature is not valid. It may have been changed on the way.",
  );

  const opened = page.context().waitForEvent("page");
  await details.getByRole("link", { name: "View all headers" }).click();
  const tab = await opened;
  await expect(tab.getByRole("heading", { level: 1, name: "Original message" })).toBeVisible();
  await tab.close();
});

test("View original answers a link without a message or for another mailbox with an error page", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account, "original"));
  await expect(page.getByRole("heading", { level: 1, name: "Message not found" })).toBeVisible();
  await expect(page.getByText("The link does not name a message.")).toBeVisible();

  await page.goto(workspacePath(account, "/m/not-a-mailbox/original?id=1"));
  await expect(page.getByRole("heading", { level: 1, name: "Message not found" })).toBeVisible();
  await expect(page.getByText("This mailbox is not available to you.")).toBeVisible();
});

test("Print opens the message on a print page in a new tab", async ({ page, account }) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, SUBJECTS.kickoff);
  const tab = await openFromMore(page, "Print");
  await expect(tab).toHaveTitle(SUBJECTS.kickoff);
  const header = tab.getByRole("banner");
  await expect(header.getByRole("heading", { level: 1 })).toHaveText(SUBJECTS.kickoff);
  await expect(header.getByRole("paragraph")).toHaveText([
    `From: ${PEOPLE.raj.name} <${PEOPLE.raj.email}>`,
    `To: ${PEOPLE.ana.name} <${PEOPLE.ana.email}>`,
    "Date: 9/21/2026, 9:15:00 AM UTC",
  ]);
  await expect(tab.getByText(/We agreed to start the rebrand on October 5/)).toBeVisible();
  await tab.close();
});

test("the muted thread is kept out of the inbox list", async ({ page, account }) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await expect(mailRow(page, "Rebrand kickoff")).toBeVisible();
  await expect(mailRow(page, "[Codeyard] Your sign-in verification code")).toHaveCount(0);
});

test("the read-later message is listed under Read later", async ({ page, account }) => {
  await page.goto(mailPath(account, "read-later"));
  await expect(page.getByRole("heading", { level: 1, name: "Read later" })).toBeVisible();
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(mailRow(page, "Your order A-42 has shipped")).toBeVisible();
});

test("the seeded scheduled send is listed under Scheduled", async ({ page, account }) => {
  await page.goto(mailPath(account, "scheduled"));
  await expect(page.getByRole("heading", { level: 2, name: "Pending (1)" })).toBeVisible();
  const row = scheduledRow(page, "Moodboard for the rebrand");
  await expect(row).toContainText("To: ana@demo.trymetis.email");
  await expect(row.getByRole("button", { name: "Cancel" })).toBeVisible();
});

test("search finds a message and leaves the others out", async ({ page, account }) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await expect(mailRow(page, "Rebrand kickoff")).toBeVisible();
  const search = page.getByRole("textbox", { name: "Search emails" });
  await search.fill("A-42");
  await search.press("Enter");
  await expect(mailRow(page, "Your order A-42 has shipped")).toBeVisible();
  await expect(mailRow(page, "Rebrand kickoff")).toHaveCount(0);
});

test("the all mailbox lists every mailbox's mail", async ({ page, account }) => {
  await page.goto(workspacePath(account, "/m/all/inbox"));
  await showTab(page, "All");
  const row = mailRow(page, "Rebrand kickoff");
  await expect(row).toBeVisible();
  await expect(row).toContainText(account.email);
});

test("the m chord switches folders", async ({ page, account }) => {
  await page.goto(mailPath(account));
  await expect(mailRow(page, "Rebrand kickoff")).toBeVisible();
  await page.getByRole("heading", { level: 1, name: "Inbox" }).click();
  await page.keyboard.press("m");
  await page.keyboard.press("s");
  await expect(page).toHaveURL(new RegExp(`${mailPath(account, "sent")}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Sent" })).toBeVisible();
});

test("j and k move between messages", async ({ page, account }) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await expect(mailRow(page, "Rebrand kickoff")).toBeVisible();
  await page.getByRole("heading", { level: 1, name: "Inbox" }).click();
  const detail = messageHeading(page);
  await page.keyboard.press("j");
  await expect(messageToolbar(page)).toBeVisible();
  const first = await detail.innerText();
  await page.keyboard.press("j");
  await expect(detail).not.toHaveText(first);
  await page.keyboard.press("k");
  await expect(detail).toHaveText(first);
});

const ICON_ONLY_WIDTH = 30;
const ROW_DATE = /^(\d{1,2}:\d{2} [AP]M|Yesterday|[A-Z][a-z]{2} \d{1,2}|\d{2}\/\d{2}\/\d{2})$/;

async function boxOf(
  locator: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("the element is not on screen");
  return box;
}

async function expectUnobstructed(element: Locator, container: Locator): Promise<void> {
  const box = await boxOf(element);
  const bounds = await boxOf(container);
  expect(box.x).toBeGreaterThanOrEqual(bounds.x - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
  const center: [number, number] = [box.x + box.width / 2, box.y + box.height / 2];
  const onTop = await element.evaluate((el, [x, y]) => {
    const top = el.ownerDocument.elementFromPoint(x, y);
    return top !== null && el.contains(top);
  }, center);
  expect(onTop).toBe(true);
}

test("with a message open, a row's compact card keeps its buttons in the row, as icons, under the date", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, SUBJECTS.shipment);
  await page.mouse.move(0, 0);
  const row = mailRow(page, SUBJECTS.shipment);
  const track = row.getByRole("link", { name: "Track" });
  await expect(track).toBeVisible();
  await expect(row.getByRole("button", { name: "Copy tracking" })).toBeHidden();
  expect((await boxOf(track)).width).toBeLessThan(ICON_ONLY_WIDTH);
  const date = row.getByText(ROW_DATE);
  await expectUnobstructed(track, row);
  await expectUnobstructed(date, row);
  const dateBox = await boxOf(date);
  expect(dateBox.y + dateBox.height).toBeLessThanOrEqual((await boxOf(track)).y);
});

test("rows show once muted conversations are known, and stay where they are while labels and summaries load", async ({
  page,
  account,
}) => {
  const mutes = Promise.withResolvers<void>();
  const loading = Promise.withResolvers<void>();
  for (const [url, held] of [
    ["**/rpc/mail/mute/list", mutes],
    ["**/rpc/mail/labels/getMap", loading],
    ["**/rpc/ai/summaryPreviews", loading],
  ] as const) {
    await page.route(url, async (route) => {
      await held.promise;
      await route.continue();
    });
  }
  const listed = page.waitForResponse("**/rpc/mail/messages/list");
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await (await listed).finished();
  const row = mailRow(page, "Arabic proofs");
  await expect(row).toHaveCount(0);
  mutes.resolve();
  await expect(row).toBeVisible();
  await expect(mailRow(page, "[Codeyard] Your sign-in verification code")).toHaveCount(0);
  await expect(anyRowLabel(mailRow(page, SUBJECTS.kickoff))).toHaveCount(0);
  const before = await boxOf(row);
  loading.resolve();
  await expect(anyRowLabel(mailRow(page, SUBJECTS.kickoff))).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect((await boxOf(row)).y).toBeCloseTo(before.y, 0);
});

test("with a message open, a row's compact card shows the whole amount", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, SUBJECTS.bank);
  await page.mouse.move(0, 0);
  const row = mailRow(page, SUBJECTS.bank);
  const amount = row.getByText(/₹1,250\.00$/);
  await expect(amount).toBeVisible();
  await expectUnobstructed(amount, row);
  expect(await amount.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("with no message open, a row's compact card shows its buttons with their words", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, SUBJECTS.shipment);
  await messageToolbar(page).getByRole("button", { name: "Back" }).click();
  await expect(messageToolbar(page)).toBeHidden();
  await page.mouse.move(0, 0);
  const row = mailRow(page, SUBJECTS.shipment);
  const track = row.getByRole("link", { name: "Track" });
  await expect(track).toBeVisible();
  await expect(row.getByRole("button", { name: "Copy tracking" })).toBeVisible();
  expect((await boxOf(track)).width).toBeGreaterThan(ICON_ONLY_WIDTH);
  await expectUnobstructed(track, row);
});

test("with Mail AI open, the compact card above the message keeps its buttons inside the summary", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  await showTab(page, "All");
  await openMail(page, SUBJECTS.shipment);
  await page.getByRole("main").getByRole("button", { name: "Mail AI" }).click();
  await expect(mailAgent(page)).toBeVisible();
  await page.mouse.move(0, 0);
  const summary = summaryCard(page);
  const track = summary.getByRole("link", { name: "Track" });
  await expect(track).toBeVisible();
  await expectUnobstructed(track, summary);
  await expectUnobstructed(summary.getByRole("button", { name: "Show summary" }), summary);
});
