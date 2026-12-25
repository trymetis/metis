import { PEOPLE } from "@metis/e2e/lib/cast";
import { env } from "@metis/e2e/lib/env";
import { appendFixture, deleteFixture, type FixtureMail } from "@metis/e2e/lib/fixture-mail";
import { COMPOSE_AI, RETRY_LABEL } from "@metis/e2e/lib/llm-scenarios";
import type { Page } from "@playwright/test";
import { z } from "zod";

import { expect, type Rpc, RpcError, test, uniqueName } from "../fixtures";
import { type Account, mailPath, workspacePath } from "../harness";
import {
  anyRowLabel,
  BUILT_IN_LABELS,
  bulkToolbar,
  composer,
  composerBody,
  confirmDialog,
  folders,
  goToFolder,
  mailList,
  mailRow,
  messageHeading,
  messageToolbar,
  openFromMore,
  openMail,
  openMessageDetails,
  openMoreMenu,
  openReply,
  pickDrive,
  replyGroup,
  replyMenuItem,
  scheduledRow,
  searchAndOpen,
  setMailboxAi,
  showTab,
  snoozeArmed,
  snoozedRow,
} from "../mail";

const RENDERED: [query: string, row: string][] = [
  ["html-hostile", "html-hostile"],
  ["html-no-visible-text", "html-no-visible-text"],
  ["max-html-nesting-10k", "max-html-nesting-10k"],
  ["html-css-20mb", "html-css-20mb"],
  ["max-body-plain-20mb", "max-body-plain-20mb"],
  ["mime-nested-100", "mime-nested-100"],
  ["Long thread", "Re: Long thread"],
];

const TARGET = "INR 1,250.00 debited from a/c **4821";
const OUTSIDE = "outside@discard.demo.trymetis.email";

const listAnswerSchema = z.object({
  json: z.looseObject({
    emails: z.array(z.unknown()),
    nextPageToken: z.string().optional(),
    mailboxErrors: z.array(z.unknown()).optional(),
  }),
});

interface ListedEmail {
  id: string;
  threadId?: string;
  subject: string;
  isRead: boolean;
  isStarred: boolean;
  folder: string;
}

function scope(account: Account) {
  return {
    workspaceSlug: account.workspaceSlug,
    mailboxSlug: account.mailboxSlug,
  };
}

function toasts(page: Page) {
  return page.getByRole("region", { name: /^Notifications/ });
}

async function findIn(
  rpc: Rpc,
  account: Account,
  folder: string,
  subject: string,
): Promise<ListedEmail | undefined> {
  const { emails } = await rpc<{ emails: ListedEmail[] }>("mail.messages.list", {
    ...scope(account),
    folder,
    limit: 100,
  });
  return emails.find((e) => e.subject === subject);
}

async function openTarget(page: Page, account: Account, folder = "inbox", subject = TARGET) {
  await goToFolder(page, account, folder);
  if (folder === "inbox") {
    await showTab(page, "All");
    await expect(anyRowLabel(mailRow(page, subject))).toBeVisible();
  }
  await openMail(page, subject);
}

async function compose(page: Page, subject: string) {
  await folders(page).getByRole("button", { name: "Compose", exact: true }).click();
  const box = composer(page);
  await addRecipient(page);
  await box.getByRole("textbox", { name: "Subject line…" }).fill(subject);
  await composerBody(page).click();
  await page.keyboard.type("Sent by the e2e suite.");
}

const SLOW_POLL = { intervals: [1_000] };

async function unstrand(rpc: Rpc, account: Account) {
  await expect
    .poll(async () => {
      const { emails } = await rpc<{
        emails: { id: string; status: string }[];
      }>("mail.messages.listSnoozed", scope(account));
      for (const snoozed of emails) {
        await rpc("mail.messages.cancelSnooze", {
          ...scope(account),
          id: snoozed.id,
        }).catch((err: unknown) => {
          if (!(err instanceof RpcError && err.code === "CONFLICT")) throw err;
        });
      }
      return emails.length;
    }, SLOW_POLL)
    .toBe(0);
  if (await findIn(rpc, account, "inbox", TARGET)) return;
  const archived = await findIn(rpc, account, "archive", TARGET);
  if (archived) await rpc("mail.messages.restore", { ...scope(account), id: archived.id });
  await expect.poll(async () => findIn(rpc, account, "inbox", TARGET), SLOW_POLL).toBeDefined();
}

async function addRecipient(page: Page) {
  const box = composer(page);
  await box.getByRole("combobox", { name: "To recipients" }).fill(OUTSIDE);
  await page.keyboard.press("Enter");
  await expect(box.getByRole("toolbar").getByText(OUTSIDE, { exact: true })).toBeVisible();
}

async function closeComposer(page: Page) {
  const box = composer(page);
  if ((await box.count()) > 0) await box.getByRole("button", { name: "Close compose" }).click();
  await expect(box).toHaveCount(0);
}

async function discardDrafts(rpc: Rpc, account: Account, subject: string) {
  let absent = 0;
  await expect
    .poll(
      async () => {
        const draft = await findIn(rpc, account, "drafts", subject);
        if (draft) {
          absent = 0;
          await rpc("mail.drafts.delete", {
            ...scope(account),
            draftId: draft.id,
          });
          return false;
        }
        absent += 1;
        return absent >= 2;
      },
      { intervals: [2_000] },
    )
    .toBe(true);
}

function recordSends(page: Page): string[] {
  const sends: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/rpc/mail/messages/send")) {
      sends.push(request.url());
    }
  });
  return sends;
}

async function undoSend(page: Page) {
  const hold = toasts(page).getByText(/^Sending in \d+s…$/);
  await expect(hold).toBeVisible();
  await toasts(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect(hold).toBeHidden();
}

export default function mailSpecs() {
  test("star and unstar", async ({ page, rpc, account }) => {
    await openTarget(page, account);
    const toolbar = messageToolbar(page);
    await toolbar.getByRole("button", { name: "Star", exact: true }).click();
    await expect(toolbar.getByRole("button", { name: "Starred", exact: true })).toBeVisible();
    await expect
      .poll(async () => (await findIn(rpc, account, "inbox", TARGET))?.isStarred)
      .toBe(true);
    await toolbar.getByRole("button", { name: "Starred", exact: true }).click();
    await expect(toolbar.getByRole("button", { name: "Star", exact: true })).toBeVisible();
    await expect
      .poll(async () => (await findIn(rpc, account, "inbox", TARGET))?.isStarred)
      .toBe(false);
  });

  test("mark unread and read", async ({ page, rpc, account }) => {
    await openTarget(page, account);
    await page.getByRole("heading", { level: 2, name: TARGET }).click();
    await page.keyboard.press("m");
    await page.keyboard.press("u");
    await expect
      .poll(async () => (await findIn(rpc, account, "inbox", TARGET))?.isRead)
      .toBe(false);
    await page.keyboard.press("m");
    await page.keyboard.press("u");
    await expect.poll(async () => (await findIn(rpc, account, "inbox", TARGET))?.isRead).toBe(true);
  });

  test("archive and restore", async ({ page, rpc, account }) => {
    await openTarget(page, account);
    await messageToolbar(page).getByRole("button", { name: "Archive", exact: true }).click();
    await expect(mailRow(page, TARGET)).toHaveCount(0);
    await expect.poll(async () => findIn(rpc, account, "archive", TARGET)).toBeDefined();
    await openTarget(page, account, "archive");
    await expect(
      messageToolbar(page).getByRole("button", {
        name: "Archive",
        exact: true,
      }),
    ).toBeVisible();
    const archived = await findIn(rpc, account, "archive", TARGET);
    await rpc("mail.messages.restore", { ...scope(account), id: archived?.id });
    await expect.poll(async () => findIn(rpc, account, "inbox", TARGET)).toBeDefined();
  });

  test("archiving a message deleted on the server from another app says it may have been moved or deleted", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const subject = `${uniqueName(testInfo)} gone before archive`;
    const fixture = await appendFixture(env.imap, {
      from: `${PEOPLE.sam.name} <${PEOPLE.sam.email}>`,
      subject,
    });
    await setMailboxAi(rpc, account, false);
    try {
      await goToFolder(page, account, "inbox");
      await searchAndOpen(page, subject);
      await deleteFixture(env.imap, fixture);
      await messageToolbar(page).getByRole("button", { name: "Archive", exact: true }).click();
      await expect(
        toasts(page).getByText("Couldn't archive that email. It may have been moved or deleted.", {
          exact: true,
        }),
      ).toBeVisible();
      expect(await findIn(rpc, account, "archive", subject)).toBeUndefined();
    } finally {
      await deleteFixture(env.imap, fixture);
      await setMailboxAi(rpc, account, true);
    }
  });

  test("delete and restore from Trash", async ({ page, rpc, account }) => {
    await openTarget(page, account);
    await messageToolbar(page).getByRole("button", { name: "Delete", exact: true }).click();
    await confirmDialog(page, "Delete this email?")
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(mailRow(page, TARGET)).toHaveCount(0);
    await expect.poll(async () => findIn(rpc, account, "trash", TARGET)).toBeDefined();
    await openTarget(page, account, "trash");
    await messageToolbar(page).getByRole("button", { name: "Restore", exact: true }).click();
    await expect.poll(async () => findIn(rpc, account, "inbox", TARGET)).toBeDefined();
    await expect.poll(async () => findIn(rpc, account, "trash", TARGET)).toBeUndefined();
  });

  test("mute hides the thread from the inbox, and unmute brings it back", async ({
    page,
    rpc,
    account,
  }) => {
    const target = await findIn(rpc, account, "inbox", TARGET);
    expect(target?.threadId).toBeTruthy();
    await openTarget(page, account);
    const toggle = async (from: "Mute" | "Unmute") => {
      const saved = page.waitForResponse(`**/rpc/mail/mute/${from === "Mute" ? "add" : "remove"}`);
      await (await openMoreMenu(page)).getByRole("menuitem", { name: from, exact: true }).click();
      expect((await saved).ok()).toBe(true);
      await expect(
        (await openMoreMenu(page)).getByRole("menuitem", {
          name: from === "Mute" ? "Unmute" : "Mute",
          exact: true,
        }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
    };
    try {
      await toggle("Mute");
      await expect(mailRow(page, TARGET)).toHaveCount(0);
      await toggle("Unmute");
      await expect(mailRow(page, TARGET)).toBeVisible();

      await toggle("Mute");
      await page.reload();
      await showTab(page, "All");
      await expect(mailRow(page, "Rebrand kickoff")).toBeVisible();
      await expect(mailRow(page, TARGET)).toHaveCount(0);
    } finally {
      await rpc("mail.mute.remove", {
        ...scope(account),
        threadIds: [target?.threadId],
      });
    }
    await page.reload();
    await showTab(page, "All");
    await expect(mailRow(page, TARGET)).toBeVisible();
  });

  test("read later and remove", async ({ page, account }) => {
    await openTarget(page, account);
    const readLaterItem = async (name: string) =>
      (await openMoreMenu(page)).getByRole("menuitem", { name, exact: true });
    const added = page.waitForResponse("**/rpc/mail/readLater/add");
    await (await readLaterItem("Read later")).click();
    await expect(await readLaterItem("Remove from Read later")).toBeVisible();
    await page.keyboard.press("Escape");
    expect((await added).ok()).toBe(true);
    await goToFolder(page, account, "read-later");
    await expect(page.getByRole("heading", { level: 1, name: "Read later" })).toBeVisible();
    await expect(mailRow(page, TARGET)).toBeVisible();
    await openMail(page, TARGET);
    await page.waitForLoadState("networkidle");
    const removed = page.waitForResponse("**/rpc/mail/readLater/remove");
    await (await readLaterItem("Remove from Read later")).click();
    expect((await removed).ok()).toBe(true);
    await expect(mailRow(page, TARGET)).toHaveCount(0);
    const listed = page.waitForResponse("**/rpc/mail/readLater/list");
    await page.reload();
    expect((await listed).ok()).toBe(true);
    await expect(page.getByRole("heading", { level: 1, name: "Read later" })).toBeVisible();
    await expect(mailRow(page, TARGET)).toHaveCount(0);
  });

  test("a user label replaces the AI label, and clearing it brings the AI label back", async ({
    page,
    rpc,
    account,
  }) => {
    await openTarget(page, account);
    const labelButton = messageToolbar(page).getByRole("button", {
      name: "Change label",
    });
    await expect(labelButton).toHaveAccessibleDescription(
      new RegExp(`^(${BUILT_IN_LABELS.join("|")})$`),
    );
    const aiLabel = (await labelButton.getAttribute("aria-description")) ?? "";
    const userLabel = aiLabel === "Personal" ? "Social" : "Personal";
    const target = await findIn(rpc, account, "inbox", TARGET);
    const clear = () =>
      rpc("mail.labels.clearOnMessage", {
        ...scope(account),
        id: target?.id,
      });
    const saved = page.waitForResponse("**/rpc/mail/labels/setOnMessage");
    await labelButton.click();
    await page
      .getByRole("menu", { name: "Change label" })
      .getByRole("menuitem", { name: userLabel, exact: true })
      .click();
    try {
      await expect(labelButton).toHaveAccessibleDescription(userLabel);
      expect((await saved).ok()).toBe(true);

      await clear();
      await page.reload();
      await showTab(page, "All");
      await openMail(page, TARGET);
      await expect(labelButton).toHaveAccessibleDescription(aiLabel);
    } finally {
      await clear();
    }
  });

  test("compose and send to an outside address, then undo within the 5 s hold", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const subject = uniqueName(testInfo);
    await goToFolder(page, account);
    await compose(page, subject);
    const sends = recordSends(page);
    await composer(page).getByRole("button", { name: "Send", exact: true }).click();
    await undoSend(page);
    await expect(composer(page).getByRole("textbox", { name: "Subject line…" })).toHaveValue(
      subject,
    );
    await page.waitForTimeout(6_000);
    expect(sends).toEqual([]);
    await closeComposer(page);
    await discardDrafts(rpc, account, subject);
  });

  test("closing a reply that was never touched leaves no draft", async ({ page, rpc, account }) => {
    const subject = `Re: ${TARGET}`;
    await openTarget(page, account);
    await openReply(page);
    await expect(page.getByRole("dialog", { name: "Reply" })).toBeVisible();
    await closeComposer(page);
    await page.waitForTimeout(3_000);
    expect(await findIn(rpc, account, "drafts", subject)).toBeUndefined();
  });

  test("m then r opens a reply to the open message", async ({ page, rpc, account }) => {
    const subject = `Re: ${TARGET}`;
    await openTarget(page, account);
    await page.getByRole("heading", { level: 2, name: TARGET }).click();
    await page.keyboard.press("m");
    await page.keyboard.press("r");
    const box = page.getByRole("dialog", { name: "Reply" });
    await expect(box).toBeVisible();
    await expect(box.getByRole("textbox", { name: "Subject line…" })).toHaveValue(subject);
    await expect(box.getByRole("button", { name: "Show quoted text" })).toBeVisible();
    await closeComposer(page);
    await discardDrafts(rpc, account, subject);
  });

  test("m then r does nothing on a message in Drafts", async ({ page, rpc, account }, testInfo) => {
    const subject = uniqueName(testInfo);
    await rpc("mail.drafts.save", {
      ...scope(account),
      payload: { to: [OUTSIDE], subject, bodyHtml: "<p>Saved by the e2e suite.</p>" },
    });
    await setMailboxAi(rpc, account, false);
    try {
      await goToFolder(page, account, "drafts");
      await openMail(page, subject);
      await page.getByRole("heading", { level: 2, name: subject }).click();
      await page.keyboard.press("m");
      await page.keyboard.press("r");
      await page.waitForTimeout(1_000);
      await expect(composer(page)).toHaveCount(0);
    } finally {
      await discardDrafts(rpc, account, subject);
      await setMailboxAi(rpc, account, true);
    }
  });

  test("mail shortcuts do nothing while the composer is open", async ({ page, rpc, account }) => {
    await openTarget(page, account);
    await openReply(page);
    await composer(page).getByRole("button", { name: "Cc", exact: true }).click();
    await page.keyboard.press("j");
    await page.keyboard.press("m");
    await page.keyboard.press("e");
    await page.waitForTimeout(1_500);
    await closeComposer(page);
    await expect(messageHeading(page)).toHaveText(TARGET);
    expect(await findIn(rpc, account, "inbox", TARGET)).toBeDefined();
    await discardDrafts(rpc, account, `Re: ${TARGET}`);
  });

  test("undo after sending a reply reopens the whole reply", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const subject = `Re: ${TARGET}`;
    const filename = `${uniqueName(testInfo)}.txt`;
    await openTarget(page, account);
    await openReply(page);
    const box = composer(page);
    await box.getByRole("button", { name: "Bcc", exact: true }).click();
    await box.getByRole("combobox", { name: "Bcc recipients" }).fill(OUTSIDE);
    await page.keyboard.press("Enter");
    await box.locator('input[type="file"]').setInputFiles({
      name: filename,
      mimeType: "text/plain",
      buffer: Buffer.from("Attached by the e2e suite."),
    });
    await expect(box.getByText(filename, { exact: true })).toBeVisible();
    const sends = recordSends(page);
    await box.getByRole("button", { name: "Send", exact: true }).click();
    await undoSend(page);

    const reopened = page.getByRole("dialog", { name: "Reply" });
    await expect(reopened).toBeVisible();
    await expect(reopened.getByRole("textbox", { name: "Subject line…" })).toHaveValue(subject);
    await expect(reopened.getByRole("toolbar").getByText(OUTSIDE, { exact: true })).toBeVisible();
    await expect(reopened.getByText(filename, { exact: true })).toBeVisible();
    await page.waitForTimeout(6_000);
    expect(sends).toEqual([]);
    await closeComposer(page);
    await discardDrafts(rpc, account, subject);
  });

  test("a reply saved as a draft reopens with Edit draft keeping its reply link, Bcc and attachment", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const subject = `Re: ${TARGET}`;
    const text = uniqueName(testInfo);
    const filename = `${text}.txt`;
    await openTarget(page, account);
    await openReply(page);
    const box = composer(page);
    await box.getByRole("button", { name: "Bcc", exact: true }).click();
    await box.getByRole("combobox", { name: "Bcc recipients" }).fill(OUTSIDE);
    await page.keyboard.press("Enter");
    await box.locator('input[type="file"]').setInputFiles({
      name: filename,
      mimeType: "text/plain",
      buffer: Buffer.from("Attached by the e2e suite."),
    });
    await expect(box.getByText(filename, { exact: true })).toBeVisible();
    await composerBody(page).locator("p").first().click();
    await page.keyboard.type(text);
    await expect(box.getByText("Draft saved")).toBeVisible({ timeout: 30_000 });
    await closeComposer(page);

    await setMailboxAi(rpc, account, false);
    try {
      await goToFolder(page, account, "drafts");
      await openMail(page, subject);
      await messageToolbar(page).getByRole("button", { name: "Edit draft", exact: true }).click();
      const reopened = page.getByRole("dialog", { name: "Reply" });
      await expect(composerBody(page)).toContainText(text, { timeout: 30_000 });
      await expect(composerBody(page)).toContainText("wrote:");
      await expect(reopened.getByRole("toolbar").getByText(OUTSIDE, { exact: true })).toBeVisible();
      await expect(reopened.getByText(filename, { exact: true })).toBeVisible();

      await composerBody(page).locator("p").first().click();
      await page.keyboard.press("End");
      await page.keyboard.type(" edited");
      await expect
        .poll(async () => {
          const draft = await findIn(rpc, account, "drafts", subject);
          if (!draft) return null;
          const message = await rpc<{ bodyHtml?: string; references?: string; bcc?: string[] }>(
            "mail.messages.get",
            { ...scope(account), id: draft.id, folder: "drafts" },
          );
          const { attachments } = await rpc<{ attachments: { filename: string }[] }>(
            "mail.attachments.list",
            { ...scope(account), id: draft.id },
          );
          return {
            edited: message.bodyHtml?.includes(`${text} edited`) ?? false,
            threaded: !!message.references,
            bcc: message.bcc ?? [],
            files: attachments.map((a) => a.filename),
          };
        }, SLOW_POLL)
        .toEqual({ edited: true, threaded: true, bcc: [OUTSIDE], files: [filename] });

      await closeComposer(page);
    } finally {
      await discardDrafts(rpc, account, subject);
      await setMailboxAi(rpc, account, true);
    }
  });

  test("Enter adds a typed contact's full address as a chip", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const subject = uniqueName(testInfo);
    const address = PEOPLE.kenji.email;
    await goToFolder(page, account);
    await folders(page).getByRole("button", { name: "Compose", exact: true }).click();
    const box = composer(page);
    await box.getByRole("textbox", { name: "Subject line…" }).fill(subject);
    await box.getByRole("combobox", { name: "To recipients" }).fill(address);
    await page.keyboard.press("Enter");
    await expect(box.getByRole("toolbar").getByText(address, { exact: true })).toBeVisible();
    await expect(box.getByRole("combobox", { name: "To recipients" })).toHaveValue("");
    await closeComposer(page);
    await discardDrafts(rpc, account, subject);
  });

  test("the composer's Link button adds, edits and removes a link without a browser dialog", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const subject = uniqueName(testInfo);
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await goToFolder(page, account);
    await folders(page).getByRole("button", { name: "Compose", exact: true }).click();
    const box = composer(page);
    await box.getByRole("textbox", { name: "Subject line…" }).fill(subject);
    const body = composerBody(page);
    await body.click();
    await page.keyboard.type("Read the guide");
    await page.keyboard.press("ControlOrMeta+a");
    const linkButton = box.getByRole("button", { name: "Link", exact: true });
    const address = page.getByRole("textbox", { name: "Link address" });

    await linkButton.click();
    await address.fill("example.com");
    await address.press("Enter");
    const link = body.getByRole("link", { name: "Read the guide" });
    await expect(link).toHaveAttribute("href", "https://example.com");

    await link.click();
    await linkButton.click();
    await expect(address).toHaveValue("https://example.com");
    await address.press("Escape");
    await expect(address).toBeHidden();
    await expect(box).toBeVisible();

    await linkButton.click();
    await page.getByRole("button", { name: "Remove link", exact: true }).click();
    await expect(body.getByRole("link")).toHaveCount(0);
    await expect(body).toContainText("Read the guide");

    await page.keyboard.press("ControlOrMeta+a");
    await linkButton.click();
    await address.fill("javascript:alert(1)");
    await address.press("Enter");
    await expect(page.getByText("Use a web, email or phone address.")).toBeVisible();
    await expect(address).toBeVisible();
    await address.press("Escape");

    await body.click();
    await page.keyboard.press("ControlOrMeta+End");
    for (const [typed, href] of <[string, string][]>[
      ["ana@demo.trymetis.email", "mailto:ana@demo.trymetis.email"],
      ["+1 555 123 4567", "tel:+15551234567"],
      ["example.com:8080/guide", "https://example.com:8080/guide"],
    ]) {
      await page.keyboard.press("Enter");
      await linkButton.click();
      await address.fill(typed);
      await address.press("Enter");
      await expect(body.getByRole("link", { name: typed })).toHaveAttribute("href", href);
    }
    expect(dialogs).toEqual([]);
    await closeComposer(page);
    await discardDrafts(rpc, account, subject);
  });

  test("send later, then cancel the scheduled send", async ({ page, rpc, account }, testInfo) => {
    const subject = uniqueName(testInfo);
    await goToFolder(page, account);
    await compose(page, subject);
    const box = composer(page);
    await box.getByRole("button", { name: "Schedule send" }).click();
    await page
      .getByRole("menu", { name: "Schedule send" })
      .getByRole("menuitem", { name: "In 1 hour", exact: true })
      .click();
    await box.getByRole("button", { name: /^Send .+/ }).click();
    await expect(box).toHaveCount(0);

    await goToFolder(page, account, "scheduled");
    const pending = scheduledRow(page, subject);
    await expect(pending).toContainText(`To: ${OUTSIDE}`);
    await pending.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(pending).toHaveCount(0);
    await discardDrafts(rpc, account, subject);
  });

  test("snooze with a short wake and see the message return", async ({ page, rpc, account }) => {
    const target = await findIn(rpc, account, "inbox", TARGET);
    await rpc("mail.messages.snooze", {
      ...scope(account),
      id: target?.id,
      wakeAt: new Date(Date.now() + 15_000).toISOString(),
    });
    try {
      await expect
        .poll(async () => findIn(rpc, account, "inbox", TARGET), {
          timeout: 10_000,
        })
        .toBeUndefined();
      await goToFolder(page, account, "snoozed");
      await expect(page.getByRole("main").getByText(TARGET, { exact: true })).toBeVisible();
      await expect
        .poll(async () => findIn(rpc, account, "inbox", TARGET), {
          timeout: 90_000,
          intervals: [2_000],
        })
        .toBeDefined();
    } finally {
      await unstrand(rpc, account);
    }
  });

  test("snooze from the toolbar, then wake it from Snoozed", async ({ page, rpc, account }) => {
    await openTarget(page, account);
    try {
      await messageToolbar(page).getByRole("button", { name: "Snooze" }).click();
      const snoozed = page.waitForResponse("**/rpc/mail/messages/snooze");
      await page
        .getByRole("menu", { name: "Snooze" })
        .getByRole("menuitem", { name: "Tomorrow 9 AM", exact: true })
        .click();
      await expect(mailRow(page, TARGET)).toHaveCount(0);
      expect((await snoozed).ok()).toBe(true);
      await snoozeArmed(rpc, account, TARGET);
      await goToFolder(page, account, "snoozed");
      const row = snoozedRow(page, TARGET);
      await expect(row).toContainText("Returns");
      await row.getByRole("button", { name: "Wake now", exact: true }).click();
      await expect(row).toHaveCount(0);
      await expect.poll(async () => findIn(rpc, account, "inbox", TARGET), SLOW_POLL).toBeDefined();
    } finally {
      await unstrand(rpc, account);
    }
  });

  test("snooze to a picked date and time, then wake it from Snoozed", async ({
    page,
    rpc,
    account,
  }) => {
    const wake = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const value = `${wake.toISOString().slice(0, 10)}T10:00`;
    await openTarget(page, account);
    try {
      await messageToolbar(page).getByRole("button", { name: "Snooze" }).click();
      await page
        .getByRole("menu", { name: "Snooze" })
        .getByRole("menuitem", { name: "Pick date & time…", exact: true })
        .click();
      await page.getByLabel("When it comes back").fill(value);
      const snoozed = page.waitForResponse("**/rpc/mail/messages/snooze");
      await page.getByRole("button", { name: "Confirm snooze", exact: true }).click();
      await expect(mailRow(page, TARGET)).toHaveCount(0);
      expect((await snoozed).ok()).toBe(true);
      await snoozeArmed(rpc, account, TARGET);
      await goToFolder(page, account, "snoozed");
      const row = snoozedRow(page, TARGET);
      await expect(row).toContainText("Returns");
      await row.getByRole("button", { name: "Wake now", exact: true }).click();
      await expect(row).toHaveCount(0);
      await expect.poll(async () => findIn(rpc, account, "inbox", TARGET), SLOW_POLL).toBeDefined();
    } finally {
      await unstrand(rpc, account);
    }
  });

  test("save an attachment to a drive, then delete the file", async ({ page, rpc, account }) => {
    const invite = "Invitation: Rebrand review @ Thu Oct 8, 2026 15:00 UTC";
    const drive = {
      workspaceSlug: account.workspaceSlug,
      driveSlug: account.driveSlugs.webdav,
    };
    const savedFiles = async () =>
      (
        await rpc<{ entries: { id: string; name: string }[] }>("drive.search", {
          ...drive,
          query: "invite.ics",
        })
      ).entries.filter((e) => e.name === "invite.ics");
    await openTarget(page, account, "inbox", invite);
    try {
      await page
        .getByRole("main")
        .getByRole("button", {
          name: "Save invite.ics to a drive",
          exact: true,
        })
        .click();
      const picker = page.getByRole("dialog", { name: "Save to Drive" });
      await pickDrive(picker, rpc, account, account.driveSlugs.webdav ?? "");
      await picker.getByRole("button", { name: "Team", exact: true }).click();
      await picker.getByRole("button", { name: "Save here", exact: true }).click();
      await expect(
        toasts(page).getByText("Saved invite.ics to Team", { exact: true }),
      ).toBeVisible();
      expect(await savedFiles()).toHaveLength(1);
    } finally {
      for (const file of await savedFiles()) {
        await rpc("drive.delete", { ...drive, fileId: file.id });
      }
    }
  });

  test("Link a file from Drive is not offered when no drive has shareable links", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const subject = uniqueName(testInfo);
    await goToFolder(page, account);
    await compose(page, subject);
    try {
      await expect(composer(page).getByRole("button", { name: "Attach files" })).toBeVisible();
      await expect(
        composer(page).getByRole("button", { name: "Link a file from Drive" }),
      ).toHaveCount(0);
    } finally {
      await page.keyboard.press("Escape");
      await closeComposer(page);
      await discardDrafts(rpc, account, subject);
    }
    expect(await findIn(rpc, account, "sent", subject)).toBeUndefined();
  });

  test("create and delete a custom label in the sidebar", async ({ page, account }) => {
    const name = RETRY_LABEL;
    await goToFolder(page, account);
    const sidebar = folders(page);
    await sidebar.getByRole("button", { name: "Add custom label" }).click();
    await sidebar.getByRole("textbox", { name: "Label name" }).fill(name);
    await sidebar.getByRole("button", { name: "Add label", exact: true }).click();
    const link = sidebar.getByRole("link", { name, exact: true });
    await expect(link).toBeVisible();
    await link.hover();
    await sidebar.getByRole("button", { name: `Delete label ${name}` }).click();
    await confirmDialog(page, "Delete this label?")
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(link).toHaveCount(0);
    await page.reload();
    await expect(sidebar.getByRole("link", { name: "Clients", exact: true })).toBeVisible();
    await expect(link).toHaveCount(0);
  });

  test("forward to an outside address, then undo within the 5 s hold", async ({
    page,
    rpc,
    account,
  }) => {
    await openTarget(page, account);
    await messageToolbar(page).getByRole("button", { name: "Forward", exact: true }).click();
    const box = composer(page);
    await addRecipient(page);
    const subjectBox = box.getByRole("textbox", { name: "Subject line…" });
    await expect(subjectBox).toHaveValue(`Fwd: ${TARGET}`);
    const sends = recordSends(page);
    await box.getByRole("button", { name: "Send", exact: true }).click();
    await undoSend(page);
    await page.waitForTimeout(6_000);
    expect(sends).toEqual([]);
    await closeComposer(page);
    await discardDrafts(rpc, account, `Fwd: ${TARGET}`);
  });

  test("forward carries the original's attachments into the composer and the saved draft", async ({
    page,
    rpc,
    account,
  }) => {
    const invite = "Invitation: Rebrand review @ Thu Oct 8, 2026 15:00 UTC";
    const subject = `Fwd: ${invite}`;
    await openTarget(page, account, "inbox", invite);
    try {
      await messageToolbar(page).getByRole("button", { name: "Forward", exact: true }).click();
      const box = composer(page);
      await expect(box.getByText("invite.ics", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(box.getByRole("textbox", { name: "Subject line…" })).toHaveValue(subject);
      await addRecipient(page);
      await expect(box.getByText("Draft saved")).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(async () => {
          const draft = await findIn(rpc, account, "drafts", subject);
          if (!draft) return null;
          const { attachments } = await rpc<{ attachments: { filename: string }[] }>(
            "mail.attachments.list",
            { ...scope(account), id: draft.id },
          );
          return attachments.map((a) => a.filename);
        }, SLOW_POLL)
        .toEqual(["invite.ics"]);
      await closeComposer(page);
    } finally {
      await discardDrafts(rpc, account, subject);
    }
  });

  test("select two messages and mark them unread, then read, in bulk", async ({
    page,
    rpc,
    account,
  }) => {
    const subjects = [TARGET, "Your order A-42 has shipped"];
    await goToFolder(page, account);
    await showTab(page, "All");
    const select = async () => {
      for (const subject of subjects) {
        await mailRow(page, subject).getByRole("button", { name: "Select", exact: true }).click();
      }
      await expect(bulkToolbar(page)).toContainText("2 selected");
    };
    await select();
    await bulkToolbar(page).getByRole("button", { name: "Unread", exact: true }).click();
    for (const subject of subjects) {
      await expect
        .poll(async () => (await findIn(rpc, account, "inbox", subject))?.isRead)
        .toBe(false);
    }
    await expect(bulkToolbar(page)).toHaveCount(0);
    await select();
    await bulkToolbar(page).getByRole("button", { name: "Read", exact: true }).click();
    for (const subject of subjects) {
      await expect
        .poll(async () => (await findIn(rpc, account, "inbox", subject))?.isRead)
        .toBe(true);
    }
  });

  test("the Inbox row and the mailbox switcher show the server's unread count, and it follows marking and opening mail", async ({
    page,
    rpc,
    account,
  }) => {
    const subjects = [TARGET, "Your order A-42 has shipped"];
    const inboxShows = (unread: number) =>
      expect(
        folders(page).getByRole("link", {
          name: unread > 0 ? `Inbox ${unread}` : "Inbox",
          exact: true,
        }),
      ).toBeVisible();

    const { unread: before } = await rpc<{ unread: number }>(
      "mail.messages.unreadCount",
      scope(account),
    );
    await page.goto(mailPath(account));
    await inboxShows(before);
    await showTab(page, "All");
    try {
      for (const subject of subjects) {
        await mailRow(page, subject).getByRole("button", { name: "Select", exact: true }).click();
      }
      await bulkToolbar(page).getByRole("button", { name: "Unread", exact: true }).click();
      await inboxShows(before + 2);

      await folders(page).getByRole("button", { name: "Switch mailbox" }).click();
      await expect(
        page
          .getByRole("menuitem")
          .filter({ hasText: account.email })
          .getByText(String(before + 2), { exact: true }),
      ).toBeVisible();
      await page.keyboard.press("Escape");

      await openMail(page, TARGET);
      await inboxShows(before + 1);

      await page.goto(workspacePath(account, "/m/all/inbox"));
      await inboxShows(before + 1);
    } finally {
      const ids = await Promise.all(subjects.map((s) => findIn(rpc, account, "inbox", s)));
      await rpc("mail.messages.markRead", {
        ...scope(account),
        ids: ids.flatMap((email) => (email ? [email.id] : [])),
        read: true,
      });
    }
  });

  test("Refresh keeps the list in date order after mail left the inbox elsewhere, and loading more shows each message once", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const name = uniqueName(testInfo);
    const list = (pageToken?: string) =>
      rpc<{ emails: ListedEmail[]; nextPageToken?: string }>("mail.messages.list", {
        ...scope(account),
        folder: "inbox",
        limit: 100,
        pageToken,
      });
    const topRows = async () => (await mailList(page).allInnerTexts()).slice(0, 8);
    const listAnswer = (paged: boolean) =>
      page.waitForResponse(
        (response) =>
          response.url().endsWith("/rpc/mail/messages/list") &&
          (response.request().postData() ?? "").includes('"pageToken":"') === paged,
        { timeout: 30_000 },
      );
    await setMailboxAi(rpc, account, false);
    const fixtures: FixtureMail[] = [];
    try {
      for (let i = 1; i <= 5; i += 1) {
        fixtures.push(
          await appendFixture(env.imap, {
            from: `${PEOPLE.sam.name} <${PEOPLE.sam.email}>`,
            subject: `${name} ${i}`,
          }),
        );
      }
      const { emails: before } = await list();
      await page.goto(mailPath(account));
      await showTab(page, "All");
      await expect(mailList(page).first()).toBeVisible();
      await page.waitForLoadState("networkidle");

      for (const fixture of fixtures) await deleteFixture(env.imap, fixture);
      const { emails: after, nextPageToken } = await list();
      const { emails: older } = await list(nextPageToken);
      const inbox = [...after, ...older];
      const moved = after.find(
        (email) =>
          !before.some((was) => was.id === email.id) &&
          inbox.filter((other) => other.subject === email.subject).length === 1 &&
          inbox.filter((other) => other.threadId === email.threadId).length === 1,
      );
      if (!moved) throw new Error("No message moved up to the first page");

      const newest = await topRows();
      const refreshed = listAnswer(false);
      await page.getByRole("main").getByRole("button", { name: "Refresh", exact: true }).click();
      await (await refreshed).finished();

      const more = listAnswer(true);
      const row = mailRow(page, moved.subject);
      await mailList(page).first().hover();
      const scrollToMoved = () =>
        expect(async () => {
          await page.mouse.wheel(0, 600);
          await expect(row).toBeVisible({ timeout: 250 });
        }).toPass({ timeout: 30_000 });
      await scrollToMoved();
      await page.mouse.wheel(0, -100_000);
      await expect.poll(topRows, "the older message is not on top").toEqual(newest);

      await page.mouse.wheel(0, 100_000);
      await (await more).finished();
      await page.mouse.wheel(0, -100_000);
      await scrollToMoved();
      await expect(row.getByText("2", { exact: true }), "listed once").toHaveCount(0);
    } finally {
      for (const fixture of fixtures) await deleteFixture(env.imap, fixture);
      await setMailboxAi(rpc, account, true);
    }
  });

  test("scrolling to the end loads more mail when the muted conversations arrive after the mail", async ({
    page,
    rpc,
    account,
  }) => {
    await setMailboxAi(rpc, account, false);
    try {
      const listed = Promise.withResolvers<void>();
      await page.route("**/rpc/mail/mute/list", async (route) => {
        await listed.promise;
        await route.continue();
      });
      const mail = page.waitForResponse("**/rpc/mail/messages/list");
      await page.goto(mailPath(account));
      await showTab(page, "All");
      await (await mail).finished();
      await expect(mailList(page)).toHaveCount(0);
      listed.resolve();
      await expect(mailList(page).first()).toBeVisible();
      const more = page.waitForResponse(
        (response) =>
          response.url().endsWith("/rpc/mail/messages/list") &&
          (response.request().postData() ?? "").includes('"pageToken":"'),
        { timeout: 30_000 },
      );
      await mailList(page).first().hover();
      await page.mouse.wheel(0, 100_000);
      expect((await more).ok()).toBe(true);
    } finally {
      await setMailboxAi(rpc, account, true);
    }
  });

  test("a mailbox that could not be loaded stays named above All inboxes until Reload brings all its mail", async ({
    page,
    rpc,
    account,
  }) => {
    await setMailboxAi(rpc, account, false);
    try {
      const failNextList = () =>
        page.route(
          "**/rpc/mail/messages/list",
          async (route) => {
            const response = await route.fetch();
            const { json, ...rest } = listAnswerSchema.parse(await response.json());
            json.emails = [];
            delete json.nextPageToken;
            json.mailboxErrors = [
              { mailboxId: "down", mailboxEmail: account.email, error: "Connection timed out" },
            ];
            await route.fulfill({ response, json: { ...rest, json } });
          },
          { times: 1 },
        );
      const reload = page.getByRole("main").getByRole("button", { name: "Reload", exact: true });
      await failNextList();
      const banner = page.getByRole("main").getByText(`${account.email} could not be loaded`);
      await page.goto(workspacePath(account, "/m/all/inbox"));
      await showTab(page, "All");
      await expect(banner).toBeVisible();
      await expect(mailList(page)).toHaveCount(0);
      await expect(page.getByText("Your inbox could not be fully loaded")).toBeVisible();

      await folders(page).getByRole("link", { name: "Sent" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Sent" })).toBeVisible();
      await expect(banner).toHaveCount(0);
      await folders(page)
        .getByRole("link", { name: /^Inbox( \d+)?$/ })
        .click();
      await expect(mailList(page).first(), "a check adds its newest mail").toBeVisible();
      await expect(banner, "its older mail is still missing").toBeVisible();

      await failNextList();
      const failedAgain = page.waitForResponse("**/rpc/mail/messages/list");
      await reload.click();
      await (await failedAgain).finished();
      await expect(reload).toBeEnabled();
      await expect(banner).toBeVisible();
      await expect(mailList(page).first(), "a failed reload keeps its rows").toBeVisible();

      await reload.click();
      await expect(banner).toHaveCount(0);
      const older = page.waitForRequest(
        (request) =>
          request.url().endsWith("/rpc/mail/messages/list") &&
          (request.postData() ?? "").includes('"pageToken":"'),
      );
      await mailList(page).first().hover();
      await page.mouse.wheel(0, 100_000);
      expect((await (await older).response())?.ok()).toBe(true);
    } finally {
      await setMailboxAi(rpc, account, true);
    }
  });

  test("several mailboxes that could not be loaded take one line, and its list says why each failed", async ({
    page,
    rpc,
    account,
  }) => {
    const down = [
      ["studio@demo.trymetis.email", "This account needs to be reconnected."],
      ["press@demo.trymetis.email", "That didn't go through. Try again."],
    ] as const;
    await setMailboxAi(rpc, account, false);
    try {
      await page.route("**/rpc/mail/messages/list", async (route) => {
        const response = await route.fetch();
        const { json, ...rest } = listAnswerSchema.parse(await response.json());
        json.mailboxErrors = down.map(([mailboxEmail, error]) => ({
          mailboxId: mailboxEmail,
          mailboxEmail,
          error,
        }));
        await route.fulfill({ response, json: { ...rest, json } });
      });
      await page.goto(workspacePath(account, "/m/all/inbox"));
      await page
        .getByRole("main")
        .getByRole("button", { name: "2 mailboxes could not be loaded" })
        .click();
      const reasons = page.getByRole("dialog", { name: "Mailboxes that could not be loaded" });
      for (const [email, reason] of down) {
        await expect(reasons.getByRole("listitem").filter({ hasText: email })).toContainText(
          reason,
        );
      }
    } finally {
      await setMailboxAi(rpc, account, true);
    }
  });

  test("a row shows its whole date beside the sender, with the subject under them on a phone and beside them on a computer", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const name = uniqueName(testInfo);
    const sender = "The International Partnerships Department of Fernhill Studio";
    const subject = `${name} with a subject that is too long for one line of a phone`;
    const fixture = await appendFixture(env.imap, {
      from: `${sender} <${PEOPLE.sam.email}>`,
      subject,
    });
    await setMailboxAi(rpc, account, false);
    try {
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(workspacePath(account, "/m/all/inbox"));
        await expect(mailList(page).first()).toBeVisible();
        const search = page.getByRole("textbox", { name: "Search emails" });
        await search.fill(name);
        await search.press("Enter");
        const row = mailRow(page, subject);
        await expect(row).toBeVisible();
        const box = async (text: string) => {
          const bounds = await row.getByText(text, { exact: true }).boundingBox();
          if (!bounds) throw new Error(`${text} is not on the row`);
          return bounds;
        };
        const date = await box("01/06/20");
        const from = await box(sender);
        const title = await box(subject);
        const whole = await row.boundingBox();
        expect(from.x + from.width, "the date is beside the sender").toBeLessThan(date.x);
        expect(date.x + date.width).toBeLessThanOrEqual((whole?.x ?? 0) + (whole?.width ?? 0));
        expect(Math.abs(date.y + date.height / 2 - (from.y + from.height / 2))).toBeLessThan(4);
        if (width === 390) expect(title.y).toBeGreaterThanOrEqual(from.y + from.height);
        else expect(Math.abs(title.y - from.y)).toBeLessThan(4);
      }
    } finally {
      await deleteFixture(env.imap, fixture);
      await setMailboxAi(rpc, account, true);
    }
  });

  test("a long message scrolls to its last line, with its subject and Reply always in view", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const subject = `${uniqueName(testInfo)} long`;
    const lines = Array.from({ length: 200 }, (_, i) => `Line ${i + 1} of a long message.`);
    const last = `The very last line of ${subject}.`;
    const fixture = await appendFixture(env.imap, {
      from: `${PEOPLE.sam.name} <${PEOPLE.sam.email}>`,
      subject,
      body: [...lines, last, ""].join("\r\n\r\n"),
    });
    await setMailboxAi(rpc, account, false);
    try {
      await page.goto(mailPath(account));
      await searchAndOpen(page, subject);
      const text = page.getByRole("main").getByText(last);
      await expect(text).toBeVisible();
      const paneBottom = page.viewportSize()?.height ?? 0;
      const textBottom = async () => {
        const box = await text.boundingBox();
        return box ? box.y + box.height : Number.POSITIVE_INFINITY;
      };
      expect(await textBottom()).toBeGreaterThan(paneBottom);
      await messageHeading(page).hover();
      await page.mouse.wheel(0, 100_000);
      await expect.poll(textBottom).toBeLessThanOrEqual(paneBottom);
      await expect(messageHeading(page)).toBeInViewport();
      await expect(
        replyGroup(page).getByRole("button", { name: "Reply", exact: true }),
      ).toBeInViewport();
    } finally {
      await deleteFixture(env.imap, fixture);
      await setMailboxAi(rpc, account, true);
    }
  });

  test("a 1,000 character subject takes two lines beside Reply, on a computer and a phone, and Message details shows all of it", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const worded = `${uniqueName(testInfo)} ${"a very long subject that never ends ".repeat(40)}`
      .slice(0, 999)
      .replace(/ $/, "x")
      .padEnd(1000, "x");
    const oneWord = "S".repeat(998 - "Subject: ".length);
    const fixture = await appendFixture(env.imap, {
      from: `${PEOPLE.sam.name} <${PEOPLE.sam.email}>`,
      subject: worded,
    });
    await setMailboxAi(rpc, account, false);
    try {
      for (const [query, subject] of [
        [worded.slice(0, worded.indexOf(" ")), worded],
        ["exactly the RFC 5322 line limit", oneWord],
      ] as const) {
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(mailPath(account));
          await searchAndOpen(page, query, subject);
          await expect
            .poll(async () => (await messageHeading(page).boundingBox())?.height ?? 0)
            .toBeLessThan(70);
          const reply = await replyGroup(page)
            .getByRole("button", { name: "Reply", exact: true })
            .boundingBox();
          const heading = await messageHeading(page).boundingBox();
          if (!reply || !heading) throw new Error("the subject row is not on screen");
          expect(reply.x, "Reply sits beside the subject").toBeGreaterThanOrEqual(
            heading.x + heading.width,
          );
          expect(reply.x + reply.width, "Reply is on screen").toBeLessThanOrEqual(width);
        }
        const details = await openMessageDetails(page);
        await expect(details.getByText(subject, { exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
      }
    } finally {
      await deleteFixture(env.imap, fixture);
      await setMailboxAi(rpc, account, true);
    }
  });

  test("on a phone the toolbar stays on one line, and More holds Forward and Star", async ({
    page,
    rpc,
    account,
  }) => {
    const starred = async () => (await findIn(rpc, account, "inbox", TARGET))?.isStarred;
    await page.setViewportSize({ width: 390, height: 844 });
    await openTarget(page, account);
    await expect(messageToolbar(page).getByRole("button", { name: "Star" })).toHaveCount(0);
    expect((await messageToolbar(page).boundingBox())?.height ?? 0).toBeLessThan(60);
    const inMore = async (name: string) =>
      (await openMoreMenu(page)).getByRole("menuitem", { name, exact: true });
    await (await inMore("Star")).click();
    await expect.poll(starred).toBe(true);
    await (await inMore("Unstar")).click();
    await expect.poll(starred).toBe(false);
    await (await inMore("Forward")).click();
    await expect(composer(page)).toBeVisible();
    await closeComposer(page);
  });

  test("opening one message marks its whole conversation read, and bulk Unread and Read change every message of a row", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const name = uniqueName(testInfo);
    const unread = async () =>
      (await rpc<{ unread: number }>("mail.messages.unreadCount", scope(account))).unread;
    const from = `${PEOPLE.sam.name} <${PEOPLE.sam.email}>`;
    const before = await unread();
    await setMailboxAi(rpc, account, false);
    const fixtures: FixtureMail[] = [];
    try {
      const first = await appendFixture(env.imap, {
        from,
        subject: `${name} first`,
        unread: true,
      });
      fixtures.push(first);
      for (const part of ["second", "third"]) {
        fixtures.push(
          await appendFixture(env.imap, {
            from,
            subject: `${name} ${part}`,
            headers: [
              ["In-Reply-To", first.messageId],
              ["References", first.messageId],
            ],
            unread: true,
          }),
        );
      }
      expect(await unread()).toBe(before + 3);

      await page.goto(mailPath(account));
      await searchAndOpen(page, `${name} third`);
      await expect.poll(unread, "the two messages the search left out are read too").toBe(before);

      await page.goto(mailPath(account));
      const search = page.getByRole("textbox", { name: "Search emails" });
      await search.fill(name);
      await search.press("Enter");
      const row = mailList(page).filter({ hasText: name });
      await expect(row).toHaveCount(1);
      const change = async (action: "Unread" | "Read") => {
        await row.getByRole("button", { name: "Select", exact: true }).click();
        await expect(bulkToolbar(page)).toContainText("1 selected");
        await bulkToolbar(page).getByRole("button", { name: action, exact: true }).click();
      };
      await change("Unread");
      await expect.poll(unread).toBe(before + 3);
      await change("Read");
      await expect.poll(unread).toBe(before);
    } finally {
      for (const fixture of fixtures) await deleteFixture(env.imap, fixture);
      await setMailboxAi(rpc, account, true);
    }
  });

  test("a stance and Draft apology from the Reply menu each open a reply the AI wrote", async ({
    page,
    rpc,
    account,
  }) => {
    const subject = `Re: ${COMPOSE_AI.subject}`;
    await openTarget(page, account, "inbox", COMPOSE_AI.subject);
    await replyMenuItem(page, "Accept");
    await expect(page.getByRole("dialog", { name: /^Reply/ })).toBeVisible();
    await expect(composerBody(page)).toContainText(/\w{3,}/);
    await closeComposer(page);
    await discardDrafts(rpc, account, subject);

    await replyMenuItem(page, "Draft apology");
    const apology = confirmDialog(page, "Draft an apology");
    await apology
      .getByRole("textbox", { name: "What are you apologizing for?" })
      .fill(COMPOSE_AI.apology.situation);
    await apology.getByRole("button", { name: "Draft reply", exact: true }).click();
    await expect(page.getByRole("dialog", { name: /^Reply/ })).toBeVisible();
    await expect(composerBody(page)).toContainText(/\w{3,}/);
    await closeComposer(page);
    await discardDrafts(rpc, account, subject);
  });

  test("Stance in a reply completes what was typed, and Undo brings the typed text back", async ({
    page,
    rpc,
    account,
  }) => {
    const subject = `Re: ${COMPOSE_AI.subject}`;
    await openTarget(page, account, "inbox", COMPOSE_AI.subject);
    await openReply(page);
    const box = composer(page);
    const body = composerBody(page);
    await body.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.type(COMPOSE_AI.draft.text);
    const toolbar = box.getByRole("toolbar", { name: "Formatting" });
    await toolbar.getByRole("button", { name: "Stance" }).click();
    await page.getByRole("menuitem", { name: "Accept", exact: true }).click();
    await expect(body).not.toContainText(COMPOSE_AI.draft.text, { timeout: 60_000 });
    await expect(body).toContainText(/\w{3,}/);
    await toolbar.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(body).toContainText(COMPOSE_AI.draft.text);
    await closeComposer(page);
    await discardDrafts(rpc, account, subject);
  });

  test("Rewrite replaces the selected text with the AI's edit, Undo restores it, and Discard draft removes the message", async ({
    page,
    account,
  }) => {
    await goToFolder(page, account);
    await folders(page).getByRole("button", { name: "Compose", exact: true }).click();
    const box = composer(page);
    const body = composerBody(page);
    await body.click();
    await page.keyboard.type(COMPOSE_AI.rewrite.text);
    await page.keyboard.press("ControlOrMeta+a");
    const toolbar = box.getByRole("toolbar", { name: "Formatting" });
    await toolbar.getByRole("button", { name: "Rewrite" }).click();
    await page.getByRole("menuitem", { name: "Shorten", exact: true }).click();
    await expect(body).not.toContainText(COMPOSE_AI.rewrite.text, { timeout: 60_000 });
    await expect(body).toContainText(/\w{3,}/);
    await toolbar.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(body).toContainText(COMPOSE_AI.rewrite.text);
    await box.getByRole("button", { name: "Discard draft", exact: true }).click();
    await expect(box).toHaveCount(0);
  });

  test.describe("malformed and oversized mail", () => {
    test.skip(!env.edge, "the edge-case seed is off");

    test("edge mail opens and renders without breaking the page", async ({
      page,
      rpc,
      account,
    }) => {
      test.setTimeout(15 * 60_000);
      const dialogs: string[] = [];
      page.on("dialog", (dialog) => {
        dialogs.push(dialog.message());
        void dialog.dismiss();
      });
      const outside: string[] = [];
      page.on("request", (req) => {
        if (new URL(req.url()).hostname.endsWith(".invalid")) outside.push(req.url());
      });

      await setMailboxAi(rpc, account, false);
      try {
        await page.goto(mailPath(account));
        await showTab(page, "All");
        const title = await page.title();
        for (const [query, subject] of RENDERED) {
          await test.step(subject, async () => {
            await searchAndOpen(page, query, subject);
            await page.waitForLoadState("networkidle");
            expect(await page.title(), subject).toBe(title);
            expect(page.url(), subject).toContain(mailPath(account));
          });
        }
        expect(dialogs).toEqual([]);
        expect(outside).toEqual([]);
      } finally {
        await setMailboxAi(rpc, account, true);
      }
    });

    test("View original shows the start of an oversized message and offers only the download", async ({
      page,
      rpc,
      account,
    }) => {
      test.setTimeout(5 * 60_000);
      await setMailboxAi(rpc, account, false);
      try {
        await page.goto(mailPath(account));
        await showTab(page, "All");
        await searchAndOpen(page, "max-body-plain-20mb");
        const tab = await openFromMore(page, "View original");
        await expect(
          tab.getByText(
            "This message is too large to show in full. Download the original to see all of it.",
          ),
        ).toBeVisible({ timeout: 60_000 });
        await expect(tab.getByRole("button", { name: "Copy to clipboard" })).toHaveCount(0);
        await expect(tab.getByRole("link", { name: "Download original" })).toBeVisible();
        await tab.close();
      } finally {
        await setMailboxAi(rpc, account, true);
      }
    });

    test("hostile HTML renders in a frame without scripts, forms or navigation", async ({
      page,
      rpc,
      account,
    }) => {
      await setMailboxAi(rpc, account, false);
      try {
        await page.goto(mailPath(account));
        await showTab(page, "All");
        await searchAndOpen(page, "html-hostile");
        const frame = page.getByRole("main").locator("iframe");
        await expect(frame).toBeAttached();
        const sandbox = (await frame.getAttribute("sandbox")) ?? "";
        expect(sandbox).not.toContain("allow-scripts");
        expect(sandbox).not.toContain("allow-forms");
        expect(sandbox).not.toContain("allow-top-navigation");
        const body = frame.contentFrame().locator("body");
        await expect(body).toContainText("Click to confirm");
        await expect(body.locator("script")).toHaveCount(0);
        await expect(body.locator("form")).toHaveCount(0);
      } finally {
        await setMailboxAi(rpc, account, true);
      }
    });
  });
}
