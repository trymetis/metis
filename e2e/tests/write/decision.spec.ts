import { env } from "@metis/e2e/lib/env";
import { APPROVAL_BATCH_CHAT, APPROVAL_CHAT, GATED_SUBJECTS } from "@metis/e2e/lib/llm-scenarios";
import type { Page } from "@playwright/test";
import { z } from "zod";

import { withTotp } from "../../clients/totp";
import {
  ask,
  assistantComposer,
  chatResponse,
  conversation,
  deleteOpenThread,
  failure,
  settle,
} from "../chat";
import { expect, type Rpc, test } from "../fixtures";
import { type Account, harness, mailPath, workspacePath } from "../harness";
import { mailList, mailRow, searchAndOpen, setMailboxAi, showTab } from "../mail";
import { labelMap, nodeOf, restoreLabels, runWorkflow, waitForRun } from "../workflow";

const TRIAGE = "Triage with the decision model";

async function hitsDuring(path: string, run: () => Promise<void>): Promise<number> {
  const before = (await harness.hits()).length;
  await run();
  return (await harness.hits()).slice(before).filter((h) => h.path === path).length;
}

async function retryFailedSteps(page: Page) {
  await page
    .getByRole("alert")
    .getByRole("button", { name: "Retry failed steps", exact: true })
    .click();
  const confirm = page.getByRole("alertdialog", { name: "Retry this run?" });
  await confirm.getByRole("button", { name: "Retry failed steps", exact: true }).click();
  await expect(confirm).toBeHidden();
}

function teamFolders(rpc: Rpc, account: Account) {
  const driveSlug = account.driveSlugs[APPROVAL_CHAT.drive] ?? "";
  const scope = { workspaceSlug: account.workspaceSlug, driveSlug };
  const find = async (name: string) =>
    (
      await rpc<{ entries: { id: string; name: string }[] }>("drive.list", {
        ...scope,
        parentId: APPROVAL_CHAT.parentFolder,
      })
    ).entries.find((e) => e.name === name);
  const remove = async (name: string) => {
    const folder = await find(name);
    if (folder) await rpc("drive.delete", { ...scope, fileId: folder.id });
  };
  return { find, remove };
}

async function useCache(rpc: Rpc, values: Record<string, unknown>) {
  await withTotp(async (code) => {
    const form = await rpc<{ version: number; values: Record<string, unknown> }>(
      "dashboard.system.form",
      { section: "cache" },
    );
    await rpc("dashboard.system.update", {
      expectedVersion: form.version,
      sections: [{ section: "cache", values: { ...form.values, ...values }, entries: null }],
      code,
      force: false,
    });
  });
}

async function openTriage(page: Page, account: Account) {
  await page.goto(workspacePath(account, "/workflow"));
  await page
    .getByRole("list", { name: "Workflows" })
    .getByRole("link")
    .filter({ hasText: TRIAGE })
    .first()
    .click();
  await expect(page.getByRole("textbox", { name: "Workflow name" })).toHaveValue(TRIAGE);
}

export default function decisionSpecs() {
  test("Triage with the decision model: the Ask calls replay and each Branch routes by the recorded answers", async ({
    page,
    rpc,
    account,
  }) => {
    const before = await labelMap(rpc, account);
    try {
      const run = await runWorkflow(rpc, account, TRIAGE);
      expect(run.status).toBe("completed");
      const asked = nodeOf(run, "ask").items;
      expect(asked.length).toBeGreaterThan(0);
      for (const branch of ["act", "team", "urgency"]) {
        for (const item of nodeOf(run, branch).items) {
          expect(item.decision?.handle, `${branch} ${item.id}`).toBeTruthy();
        }
      }
      const todo = new Set(nodeOf(run, "todo").items.map((i) => i.itemKey));
      for (const item of nodeOf(run, "act").items) {
        expect(todo.has(item.itemKey), item.itemKey).toBe(item.decision?.handle === "yes");
      }
      await page.goto(workspacePath(account, `/workflow/runs/${run.id}`));
      await expect(page.getByText("Path taken")).toBeVisible();
    } finally {
      await restoreLabels(rpc, account, before);
    }
  });

  test("Try on recent mail replays, and moving a threshold re-routes the preview without a new request", async ({
    page,
    account,
  }) => {
    await openTriage(page, account);
    const canvas = page.getByRole("application");
    const inspector = page.getByRole("region", { name: "Inspector" });
    await canvas.getByRole("group", { name: "Ask", exact: true }).click();
    await inspector.getByRole("button", { name: "Try on recent mail", exact: true }).click();
    const sheet = page.getByRole("region", { name: "Try on recent mail" });
    await sheet.getByRole("button", { name: "Ask", exact: true }).click();
    const kickoff = sheet
      .locator("div:has(> span)")
      .filter({ has: page.getByText("Rebrand kickoff", { exact: true }) });
    await expect(kickoff.getByText("Q1:", { exact: true })).toBeVisible();
    await expect(sheet.getByText("That didn't go through. Try again.")).toHaveCount(0);

    const extra = await hitsDuring("/systemone", async () => {
      await canvas.getByRole("group", { name: "Branch", exact: true }).first().click();
      const yesThreshold = inspector
        .getByRole("group")
        .filter({ has: page.getByText(/^Yes when at least \d+%$/) })
        .filter({ hasNot: page.getByText(/^No when at most \d+%$/) });
      const label = yesThreshold.getByText(/^Yes when at least \d+%$/);
      const before = await label.innerText();
      await yesThreshold.getByRole("slider").focus();
      await page.keyboard.press("Home");
      await expect(label).not.toHaveText(before);
      await page.waitForLoadState("networkidle");
    });
    expect(extra).toBe(0);
  });

  test("a message the classifier was unsure about shows no label, and reloading sends no decision request for it", async ({
    page,
    account,
  }) => {
    await page.goto(mailPath(account));
    await showTab(page, "All");
    await expect(mailRow(page, "Rebrand kickoff")).toBeVisible();
    await page.waitForLoadState("networkidle");
    const unlabeled = mailList(page).filter({
      hasNot: page.getByText(
        /^(Action Required|Work|Personal|Transactions|Updates|Newsletter|Promo|Social|Clients)$/,
      ),
    });
    await expect.poll(() => unlabeled.count()).toBeGreaterThan(0);

    const requests = await hitsDuring("/systemone", async () => {
      const labels = page.waitForResponse(/\/rpc\/mail\/labels\/getMap/);
      await page.reload();
      await labels;
      await showTab(page, "All");
      await page.waitForLoadState("networkidle");
    });
    expect(requests).toBe(0);
  });

  test("opening a thread the summary gate skipped shows no cards and sends no summarizer request", async ({
    page,
    account,
  }) => {
    await page.goto(mailPath(account));
    await showTab(page, "All");
    const skipped: string[] = [];
    for (const subject of GATED_SUBJECTS) {
      let smartReplies = 0;
      const countReplies = (res: import("@playwright/test").Response) => {
        if (res.url().includes("/rpc/ai/smartReplies") && res.ok()) smartReplies++;
      };
      page.on("response", countReplies);
      let spec: unknown;
      const completions = await hitsDuring("/chat/completions", async () => {
        const summary = page.waitForResponse(/\/rpc\/ai\/threadSummary/, {
          timeout: 60_000,
        });
        await searchAndOpen(page, subject);
        spec = z
          .object({ json: z.object({ spec: z.unknown() }) })
          .parse(await (await summary).json()).json.spec;
        await page.waitForLoadState("networkidle");
      });
      page.off("response", countReplies);
      if (spec === null) {
        skipped.push(subject);
        await expect(
          page.getByRole("main").getByText("No summary for this email", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          page.getByRole("main").getByRole("button", { name: "Show summary" }),
        ).toHaveCount(0);
        expect(completions - smartReplies, `${subject}: summarizer calls`).toBe(0);
      }
    }
    expect(skipped).toEqual(GATED_SUBJECTS);
  });

  test("with AI off for the mailbox an Ask run is blocked, and retrying after turning AI on completes it", async ({
    page,
    rpc,
    account,
  }) => {
    const before = await labelMap(rpc, account);
    await setMailboxAi(rpc, account, false);
    let runId = "";
    try {
      const run = await runWorkflow(rpc, account, TRIAGE);
      runId = run.id;
      expect(["blocked", "failed", "partial"]).toContain(run.status);
      const blocked = nodeOf(run, "ask")
        .items.map((i) => i.error ?? "")
        .join(" ");
      expect(`${run.error ?? ""} ${blocked}`).toContain("AI is turned off for this mailbox");
    } finally {
      await setMailboxAi(rpc, account, true);
    }
    try {
      await page.goto(workspacePath(account, `/workflow/runs/${runId}`));
      await retryFailedSteps(page);
      const done = await waitForRun(rpc, account, runId);
      expect(done.status).toBe("completed");
    } finally {
      await restoreLabels(rpc, account, before);
    }
  });

  test("an approval-gated write: the workspace agent creates a drive folder once approved", async ({
    page,
    rpc,
    account,
  }) => {
    const folders = teamFolders(rpc, account);
    try {
      await page.goto(workspacePath(account, "/assistant"));
      await ask(page, assistantComposer(page), "workspace", APPROVAL_CHAT.turn);
      expect(await failure(page)).toBeNull();

      const continued = chatResponse(page, "workspace");
      await page
        .getByRole("region", { name: "Approval needed" })
        .getByRole("button", { name: "Approve", exact: true })
        .click();
      await (await continued).body();

      expect(await folders.find(APPROVAL_CHAT.folder)).toBeDefined();
    } finally {
      await folders.remove(APPROVAL_CHAT.folder);
      await deleteOpenThread(page, rpc, account);
    }
  });

  test("two approvals in one step: they are counted, one is approved after a reload, one is declined with a reason", async ({
    page,
    rpc,
    account,
  }) => {
    const { approved, declined, reason, turn } = APPROVAL_BATCH_CHAT;
    const folders = teamFolders(rpc, account);
    try {
      await page.goto(workspacePath(account, "/assistant"));
      const composer = assistantComposer(page);
      await ask(page, composer, "workspace", turn);
      expect(await failure(page)).toBeNull();
      const card = page.getByRole("region", { name: "Approval needed" });
      await expect(card.getByText("1 of 2", { exact: true })).toBeVisible();
      await page.reload();
      await expect(card.getByText("1 of 2", { exact: true })).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expect(card).toContainText(approved);
      const waiting = (folder: string) =>
        conversation(page).getByRole("button", {
          name: new RegExp(`^Waiting for your approval: creating "${folder}"`),
        });
      await expect(waiting(approved)).toBeVisible();
      await expect(waiting(declined)).toBeVisible();
      await waiting(approved).click();
      await expect(conversation(page).getByText(`"name": "${approved}"`)).toBeVisible();
      await card.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(card.getByText("2 of 2", { exact: true })).toBeVisible();
      await expect(card).toContainText(declined);
      expect(await folders.find(approved), "nothing runs until both are answered").toBeUndefined();

      const continued = chatResponse(page, "workspace");
      await composer.click();
      await page.keyboard.type(reason);
      await page.getByRole("button", { name: "Decline with reason", exact: true }).click();
      await settle(page, await continued);
      expect(await failure(page)).toBeNull();
      await expect(card).toBeHidden();
      expect(await folders.find(approved)).toBeDefined();
      expect(await folders.find(declined)).toBeUndefined();

      await page.reload();
      await expect(conversation(page).getByText(turn, { exact: true })).toBeVisible();
      await expect(card).toBeHidden();
    } finally {
      await folders.remove(approved);
      await folders.remove(declined);
      await deleteOpenThread(page, rpc, account);
    }
  });

  test("stopping while an approved action runs says it may have finished, and Retry shows what happened", async ({
    page,
    rpc,
    account,
  }) => {
    const folders = teamFolders(rpc, account);
    try {
      await page.goto(workspacePath(account, "/assistant"));
      await ask(page, assistantComposer(page), "workspace", APPROVAL_CHAT.turn);
      let answered: Promise<unknown> = Promise.resolve();
      await page.route(
        "**/api/ai/chat/workspace",
        (route) => {
          answered = route.fetch();
        },
        { times: 1 },
      );
      await page
        .getByRole("region", { name: "Approval needed" })
        .getByRole("button", { name: "Approve", exact: true })
        .click();
      await page.getByRole("button", { name: "Stop", exact: true }).click();
      const log = conversation(page);
      await expect(log.getByText("Stopped, may still have finished")).toBeVisible();
      await answered;

      const models = await harness.hits();
      await page.getByRole("button", { name: "Retry" }).click();
      await expect(log.getByText("Stopped, may still have finished")).toBeHidden();
      await expect(page.getByText("Stopped before it finished.")).toBeHidden();
      expect(await folders.find(APPROVAL_CHAT.folder)).toBeDefined();
      expect((await harness.hits()).length, "Retry asks the model nothing").toBe(models.length);
    } finally {
      await folders.remove(APPROVAL_CHAT.folder);
      await deleteOpenThread(page, rpc, account);
    }
  });

  test("an approval the server no longer holds never runs, and the chat offers a retry", async ({
    page,
    rpc,
    account,
  }) => {
    const folders = teamFolders(rpc, account);
    try {
      await page.goto(workspacePath(account, "/assistant"));
      await ask(page, assistantComposer(page), "workspace", APPROVAL_CHAT.turn);
      const card = page.getByRole("region", { name: "Approval needed" });
      await expect(card).toBeVisible();

      await useCache(rpc, { driver: "redis", url: env.cache.redisUrl });
      await card.getByRole("button", { name: "Approve", exact: true }).click();
      await page.getByRole("button", { name: "Reload chat" }).click();
      const notice = page.getByRole("status").filter({ hasText: "Nothing was changed." });
      await expect(notice).toBeVisible();
      expect(await folders.find(APPROVAL_CHAT.folder)).toBeUndefined();
      await expect(card).toBeHidden();
      await expect(notice.getByRole("button", { name: "Retry" })).toBeVisible();
    } finally {
      await useCache(rpc, { driver: "memory" });
      await folders.remove(APPROVAL_CHAT.folder);
      await deleteOpenThread(page, rpc, account);
    }
  });
}
