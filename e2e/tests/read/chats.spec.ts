import {
  CALENDAR_CHAT,
  CONTACTS_CHAT,
  DRIVE_CHAT,
  MAIL_CHAT,
  REFERENCE_CHAT,
  WORKSPACE_CHATS,
} from "@metis/e2e/lib/llm-scenarios";

import { calendarAgent, chooseView } from "../calendar";
import {
  assistantComposer,
  chatResponse,
  conversation,
  converse,
  deleteOpenThread,
  dragOnto,
  failure,
  paceChat,
  settle,
} from "../chat";
import { expect, type Rpc, test } from "../fixtures";
import { type Account, calendarPath, drivePath, mailPath, workspacePath } from "../harness";
import { mailAgent } from "../mail";

test.describe.configure({ mode: "default", timeout: 10 * 60_000 });

test("the mail chat replays its scripted turns", async ({ page, account }) => {
  await page.goto(mailPath(account, MAIL_CHAT.folder));
  await page.getByRole("main").getByRole("button", { name: "Mail AI" }).click();
  const agent = mailAgent(page);
  await agent.getByRole("button", { name: "Attach an email" }).click();
  await page
    .getByRole("listbox", { name: "Suggestions" })
    .getByRole("option")
    .filter({ has: page.getByText(MAIL_CHAT.attachedSubject, { exact: true }) })
    .click();
  await converse(
    page,
    agent.getByRole("textbox", { name: "Ask about your emails…" }),
    "mail",
    MAIL_CHAT.turns,
  );
});

test("the calendar chat replays its scripted turns", async ({ page, account }) => {
  await page.clock.setFixedTime(new Date(CALENDAR_CHAT.date));
  await page.goto(calendarPath(account));
  await chooseView(page, "Week");
  await page.getByRole("banner").getByRole("button", { name: "Calendar AI" }).click();
  await converse(
    page,
    calendarAgent(page).getByRole("textbox", {
      name: "Ask about your calendar…",
    }),
    "calendar",
    CALENDAR_CHAT.turns,
  );
  await page.getByRole("button", { name: "Clear chat" }).click();
  await expect(conversation(page).getByText("Ask about this calendar")).toBeVisible();
});

test("the drive chats replay their scripted turns", async ({ page, account }) => {
  for (const kind of Object.keys(account.driveSlugs)) {
    await test.step(kind, async () => {
      await page.goto(drivePath(account, kind));
      await expect(
        page.getByRole("navigation", { name: "breadcrumb" }).locator('[aria-current="page"]'),
      ).not.toHaveText("Drive");
      await page.getByRole("button", { name: "Drive AI", exact: true }).click();
      await converse(
        page,
        page.getByRole("group").getByRole("textbox", { name: "Ask about these files…" }),
        "drive",
        kind === DRIVE_CHAT.conversationDrive ? DRIVE_CHAT.turns : DRIVE_CHAT.turns.slice(0, 1),
      );
    });
  }
});

test("the contacts chat replays its scripted turns", async ({ page, account }) => {
  await page.goto(workspacePath(account, "/p/all/all"));
  await page.getByRole("banner").getByRole("button", { name: "Contacts AI" }).click();
  await converse(
    page,
    page.getByRole("textbox", { name: "Ask about your contacts…" }),
    "contacts",
    CONTACTS_CHAT.turns,
  );
});

test("a drive file dragged onto Drive AI is attached", async ({ page, account }) => {
  const kind = Object.keys(account.driveSlugs)[0] ?? "";
  await page.goto(drivePath(account, kind));
  await page.getByRole("button", { name: "Drive AI", exact: true }).click();
  const entry = page.locator("[data-entry-open]").first();
  await dragOnto(page, entry, page.getByRole("textbox", { name: "Ask about these files…" }));
  await expect(page.getByText("1 attached")).toBeVisible();
});

test("a contact dragged onto Contacts AI is attached", async ({ page, account }) => {
  await page.goto(workspacePath(account, "/p/all/all"));
  await page.getByRole("banner").getByRole("button", { name: "Contacts AI" }).click();
  const row = page.getByRole("list", { name: "Contacts" }).getByRole("button").first();
  await dragOnto(page, row, page.getByRole("textbox", { name: "Ask about your contacts…" }));
  await expect(page.getByText("1 attached")).toBeVisible();
});

test("contact, member and address-book chips are sent, and open what they name", async ({
  page,
  rpc,
  account,
}) => {
  await page.goto(workspacePath(account, "/assistant"));
  const input = assistantComposer(page);
  await input.click();
  const picker = page.getByRole("listbox", { name: "Insert a reference" });
  for (const pick of REFERENCE_CHAT.picks) {
    await page.keyboard.type(`@${pick.query}`);
    await picker.getByRole("option", { name: new RegExp(`^${pick.label}`) }).click();
    await expect(picker).toBeHidden();
  }
  await expect(input).toContainText("Raj Mehta");
  await paceChat("workspace");
  const response = chatResponse(page, "workspace");
  await page.keyboard.type(REFERENCE_CHAT.question);
  await page.keyboard.press("Enter");
  const res = await response;
  try {
    expect(res.status()).toBe(200);
    await settle(page, res);
    expect(await failure(page)).toBeNull();
    const log = conversation(page);

    await log.getByRole("button", { name: "Show Ana Silva", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Preview of Ana Silva" });
    await expect(panel.getByText(account.email, { exact: true }).first()).toBeVisible();
    await expect(panel.getByText("Recent mail with them")).toBeVisible();
    await panel.getByRole("button", { name: "Close preview" }).click();
    await expect(panel).toBeHidden();

    const bookChip = log.locator('[data-reference-chip="addressbook"]');
    await expect(bookChip).toHaveText("Studio contacts");
    await expect(log.getByRole("button").filter({ has: bookChip })).toHaveCount(0);

    await log.getByRole("button", { name: "Open contact Raj Mehta", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/all\/all\/[^/]+$/);
    await expect(page.getByRole("article", { name: "Raj Mehta" })).toBeVisible();
  } finally {
    await page.goBack();
    await deleteOpenThread(page, rpc, account);
  }
});

test("the workspace chat replays its scripted turns", async ({ page, rpc, account }) => {
  await page.goto(workspacePath(account, "/assistant"));
  try {
    await converse(page, assistantComposer(page), "workspace", WORKSPACE_CHATS.live);
  } finally {
    await deleteOpenThread(page, rpc, account);
  }
});

test("the suggestion chips replay", async ({ page, rpc, account }) => {
  for (const [chip] of WORKSPACE_CHATS.liveChips) {
    await test.step(chip, async () => {
      await page.goto(workspacePath(account, "/assistant"));
      await paceChat("workspace");
      const response = chatResponse(page, "workspace");
      await conversation(page).getByRole("button", { name: chip, exact: true }).click();
      const res = await response;
      expect(res.status()).toBe(200);
      try {
        await settle(page, res);
        await expect(page).toHaveURL(new RegExp(`${workspacePath(account, "/assistant")}/.+`));
        await expect(conversation(page).getByText(chip, { exact: true })).toBeVisible();
        expect(await failure(page)).toBeNull();
      } finally {
        await deleteOpenThread(page, rpc, account);
      }
    });
  }
});

test("a turn that is stopped says so, and Retry answers it", async ({ page, rpc, account }) => {
  const [question] = WORKSPACE_CHATS.live;
  await page.goto(workspacePath(account, "/assistant"));
  const input = assistantComposer(page);
  await page.route("**/api/ai/chat/workspace", () => undefined, { times: 1 });
  try {
    await input.click();
    await page.keyboard.type(question);
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    const notice = page.getByRole("status").filter({ hasText: "Stopped before it finished." });
    await expect(notice).toBeVisible();

    await paceChat("workspace");
    const response = chatResponse(page, "workspace");
    await notice.getByRole("button", { name: "Retry" }).click();
    const res = await response;
    expect(res.status()).toBe(200);
    await settle(page, res);
    await expect(notice).toBeHidden();
    expect(await failure(page)).toBeNull();
    await expect(conversation(page).getByText(question, { exact: true })).toHaveCount(1);
  } finally {
    await deleteOpenThread(page, rpc, account);
  }
});

test("the @ picker inserts a chip that resolves", async ({ page, rpc, account }) => {
  const { drives } = await rpc<{
    drives: { slug: string; server: string | null }[];
  }>("workspaceDrives.list", { workspaceSlug: account.workspaceSlug });
  const webdav = drives.find((d) => d.slug === account.driveSlugs.webdav);
  expect(webdav?.server).toBeTruthy();
  await page.goto(workspacePath(account, "/assistant"));
  await assistantComposer(page).click();
  await page.keyboard.type("@brief");
  const picker = page.getByRole("listbox", { name: "Insert a reference" });
  const option = picker.getByRole("option", {
    name: `brief.md ${webdav?.server}`,
    exact: true,
  });
  await option.click();
  await expect(picker).toBeHidden();
  await expect(assistantComposer(page)).toHaveText("brief.md");
});

async function storedThreadTitle(rpc: Rpc, account: Account): Promise<string> {
  const scope = { workspaceSlug: account.workspaceSlug };
  const { threads } = await rpc<{ threads: { id: string; title: string }[] }>(
    "assistant.listThreads",
    scope,
  );
  for (const thread of threads) {
    const { messages } = await rpc<{
      messages: { role: string; parts: { type: string; content?: unknown }[] }[];
    }>("assistant.threadMessages", { ...scope, threadId: thread.id });
    const first = messages.find((m) => m.role === "user");
    const asked = first?.parts.some(
      ({ content }) =>
        typeof content === "string" && content.endsWith(WORKSPACE_CHATS.stored[0] ?? ""),
    );
    if (asked) return thread.title;
  }
  throw new Error("the stored assistant thread is not seeded");
}

test("the stored assistant thread opens without a model call", async ({ page, rpc, account }) => {
  const title = await storedThreadTitle(rpc, account);
  const chatRequests: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/api/ai/")) chatRequests.push(req.url());
  });
  await page.goto(workspacePath(account, "/assistant"));
  await page
    .getByRole("complementary")
    .getByRole("link")
    .filter({ has: page.getByText(title, { exact: true }) })
    .click();
  const log = conversation(page);
  await expect(log.getByText(WORKSPACE_CHATS.stored[0] ?? "", { exact: true })).toBeVisible();
  await expect(log.getByText(WORKSPACE_CHATS.stored.at(-1) ?? "", { exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(chatRequests).toEqual([]);
});
