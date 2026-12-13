import type { Route } from "@playwright/test";

import { expect, test } from "../fixtures";
import { calendarPath, drivePath, mailPath, workspacePath } from "../harness";
import { messageHeading } from "../mail";
import { openSearch, result, searchBox, searchDialog, typeQuery } from "../search";

test("the rail opens search, the query is highlighted and a mail result opens the message", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  const dialog = await openSearch(page);
  await typeQuery(page, "from:raj@demo.trymetis.email kickoff");
  await expect(dialog.locator(".sq-key")).toHaveText("from");
  await expect(dialog.locator(".sq-value")).toHaveText("raj@demo.trymetis.email");
  await expect(dialog.locator(".sq-text")).toHaveText("kickoff");

  const row = result(page, /Rebrand kickoff/);
  await expect(row).toBeVisible();
  await expect(
    dialog.getByRole("complementary", { name: "Preview" }).getByRole("heading", {
      name: "Rebrand kickoff",
    }),
  ).toBeVisible();
  await row.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/m/${account.mailboxSlug}/`));
  await expect(messageHeading(page)).toHaveText("Rebrand kickoff");
});

test("an empty search highlights nothing, shows the search help, and Enter opens nothing", async ({
  page,
  account,
}) => {
  await page.goto(workspacePath(account, "/workflow"));
  const dialog = await openSearch(page);
  await expect(searchBox(page)).toHaveText("");
  const preview = dialog.getByRole("complementary", { name: "Preview" });
  await expect(preview.getByRole("heading", { name: "Search everything" })).toBeVisible();
  await expect(preview).toContainText("after:");
  await expect(dialog.getByRole("option", { selected: true })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("dialog", { name: /compose|new message/i })).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("option", { selected: true })).toHaveCount(1);
});

test("Ctrl+K opens search and the retired in: key is marked with a hint", async ({
  page,
  account,
}) => {
  await page.goto(calendarPath(account));
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = searchDialog(page);
  await expect(dialog).toBeVisible();
  await typeQuery(page, "in:inbox");
  await expect(dialog.getByRole("alert")).toHaveText("Use mail-folder: or drive-folder:");
  await expect(dialog.locator(".sq-invalid").first()).toHaveText("in");
});

test("an unfinished group keeps its colors and asks to be closed", async ({ page, account }) => {
  await page.goto(mailPath(account));
  const dialog = await openSearch(page);
  await typeQuery(page, "(from:raj OR");
  await expect(
    dialog.getByText("Finish the search: close every quote and parenthesis."),
  ).toBeVisible();
});

test("autocomplete suggests a key, Tab inserts it and its values follow", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  await openSearch(page);
  await typeQuery(page, "mail-fo");
  await expect(result(page, /^mail-folder:/)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(searchBox(page)).toHaveText("mail-folder:");
  await expect(result(page, /^inbox/)).toBeVisible();
  await expect(result(page, /^archive/)).toBeVisible();
});

test("opening search from a drive starts the query with that drive", async ({ page, account }) => {
  await page.goto(drivePath(account, "s3"));
  await openSearch(page);
  await expect(searchBox(page)).toHaveText(`drive:${account.driveSlugs.s3}`);
});

test("the Files toggle limits results to files and a file opens its preview", async ({
  page,
  account,
}) => {
  await page.goto(workspacePath(account, "/workflow"));
  const dialog = await openSearch(page);
  await dialog.getByRole("button", { name: "Files", exact: true }).click();
  await expect(searchBox(page)).toHaveText("type:file");
  await page.keyboard.type(`drive:${account.driveSlugs.s3} welcome`);
  const row = result(page, /welcome\.txt/);
  await expect(row).toBeVisible();
  await expect(dialog.getByRole("group", { name: "Mail" })).toHaveCount(0);

  await page.keyboard.press("Tab");
  await expect(result(page, "Download")).toBeVisible();
  await expect(result(page, "Rename")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row).toBeVisible();

  await row.click();
  await expect(page).toHaveURL(new RegExp(`/d/${account.driveSlugs.s3}`));
  await expect(page.getByRole("complementary", { name: "Preview of welcome.txt" })).toBeVisible();
});

test("an event result opens the event in the calendar", async ({ page, account }) => {
  await page.goto(mailPath(account));
  await openSearch(page);
  await typeQuery(page, 'type:event "Design review" after:2026-10-01 before:2026-10-15');
  const row = result(page, /Design review/);
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/\/c\//);
  await expect(page.getByRole("dialog", { name: /Design review/ })).toBeVisible();
});

test("a member result previews the member with their mail and has no profile page", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  const dialog = await openSearch(page);
  await typeQuery(page, `type:member ${account.email}`);
  const row = searchDialog(page)
    .getByRole("group", { name: "Members" })
    .getByRole("option", { name: new RegExp(account.name) });
  await expect(row).toBeVisible();
  const preview = dialog.getByRole("complementary", { name: "Preview" });
  await expect(preview.getByRole("heading", { name: account.name })).toBeVisible();
  await expect(preview.getByText(account.email, { exact: true })).toBeVisible();
  await expect(preview.getByText("Recent mail with them")).toBeVisible();
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await expect(dialog.getByText("Open profile", { exact: true })).toHaveCount(0);
});

test("Go to members opens Settings → Members, which lists the workspace's members", async ({
  page,
  account,
}) => {
  await page.goto(mailPath(account));
  await openSearch(page);
  await typeQuery(page, "Go to members");
  await expect(
    searchDialog(page)
      .getByRole("group", { name: "Commands" })
      .getByRole("option", { name: /Go to members/ }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/w/${account.workspaceSlug}/settings/members$`));
  await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
  const list = page.getByRole("list", { name: "Members" });
  await expect(list.getByText(account.email, { exact: false })).toBeVisible();
  await expect(list.getByRole("link")).toHaveCount(0);
});

test("a search answer that arrives after the query changed does not take the highlight from Go to members", async ({
  page,
  account,
}) => {
  const held: Route[] = [];
  const live: Route[] = [];
  let holding = true;
  let holdingLive = true;
  await page.route("**/rpc/search/**", async (route) => {
    const request = route.request();
    const asked = `${decodeURIComponent(request.url())} ${request.postData() ?? ""}`;
    if (holdingLive && asked.includes("Go to members")) {
      live.push(route);
      return;
    }
    if (holding && request.url().endsWith("/rpc/search/mail")) {
      holding = false;
      held.push(route);
      return;
    }
    await route.continue();
  });
  await page.goto(mailPath(account));
  await openSearch(page);
  await expect.poll(() => held.length).toBe(1);
  const [stale] = held;
  if (!stale) throw new Error("the search for the prefilled mailbox was not sent");
  await typeQuery(page, "Go to members");
  const command = searchDialog(page)
    .getByRole("group", { name: "Commands" })
    .getByRole("option", { name: /Go to members/ });
  await expect(command).toHaveAttribute("aria-selected", "true");
  await stale
    .fetch()
    .then((response) => stale.fulfill({ response }))
    .catch(() => undefined);
  await page.evaluate(
    "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null))))",
  );
  expect(await command.getAttribute("aria-selected")).toBe("true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/w/${account.workspaceSlug}/settings/members$`));
  holdingLive = false;
  await Promise.all(live.map((route) => route.continue().catch(() => undefined)));
});

test("the old members page is gone", async ({ page, account }) => {
  const res = await page.goto(workspacePath(account, "/members"));
  expect(res?.status()).toBe(404);
});

test("on a phone search is a full-height sheet without the preview pane", async ({
  page,
  account,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(mailPath(account));
  await expect(
    page.getByRole("main").getByRole("button", { name: "Open sidebar", exact: true }),
  ).toBeVisible();
  const dialog = await openSearch(page);
  await typeQuery(page, "rebrand");
  await expect(result(page, /Rebrand kickoff/)).toBeVisible();
  await expect(dialog.getByRole("complementary", { name: "Preview" })).toHaveCount(0);
  await expect(
    result(page, /Rebrand kickoff/).getByRole("button", {
      name: /^Actions for/,
    }),
  ).toBeVisible();
});
