import { env } from "@metis/e2e/lib/env";
import { z } from "zod";

import { withTotp } from "../../clients/totp";
import { expect, type Rpc, test, uniqueName } from "../fixtures";
import { workspacePath } from "../harness";
import {
  labelMap,
  nodeOf,
  restoreLabels,
  runWorkflow,
  waitForRun,
  workflowNamed,
  workspace,
} from "../workflow";

const GATEWAY_SERVER = "Fernhill Inbound";
const REGISTRATION_REASON =
  "Push registration failed, so this trigger checks for changes and tries again within an hour: The gateway accepts only a public URL that starts with https:// and has no username, password or # part.";

async function setPublicUrl(rpc: Rpc, publicUrl: string): Promise<void> {
  await withTotp(async (code) => {
    const form = await rpc<{ version: number; values: Record<string, unknown> }>(
      "dashboard.system.form",
      { section: "workflowRunner" },
    );
    await rpc("dashboard.system.update", {
      expectedVersion: form.version,
      sections: [
        { section: "workflowRunner", values: { ...form.values, publicUrl }, entries: null },
      ],
      code,
      force: true,
    });
  });
}

async function gatewayTokens(init: { method: "POST" | "DELETE"; address: string }) {
  return fetch(`${env.gateway.url}/v1/tokens`, {
    method: init.method,
    headers: {
      authorization: `Bearer ${env.gateway.adminToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ address: init.address }),
  });
}

export default function workflowSpecs() {
  test("create a workflow from a template, save it, turn it on from the list and delete it", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const name = uniqueName(testInfo);
    const list = page.getByRole("list", { name: "Workflows" });
    const row = list.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
    const canvas = page.getByRole("application");
    const inspector = page.getByRole("region", { name: "Inspector" });
    const workflowName = page.getByRole("textbox", { name: "Workflow name" });
    await page.goto(workspacePath(account, "/workflow"));
    await page.getByRole("button", { name: "New workflow", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New workflow" });
    await dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await dialog.getByRole("combobox", { name: "Template" }).click();
    await page.getByRole("option", { name: "Label mail from a sender", exact: true }).click();
    try {
      await dialog.getByRole("button", { name: "Create workflow", exact: true }).click();
      await expect(page).toHaveURL(/\/workflow\/[^/?]+$/);
      await expect(workflowName).toHaveValue(name);
      await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
      const created = await workflowNamed(rpc, account, name);
      expect(created.enabled).toBe(false);
      expect(created.graph.nodes.map((n: { step: string }) => n.step)).toEqual(["trigger.manual"]);

      await canvas.getByRole("group", { name: "If", exact: true }).click();
      await inspector
        .getByRole("textbox", { name: "Condition" })
        .fill('item.from == "nobody@discard.demo.trymetis.email"');
      await canvas.getByRole("group", { name: "Label", exact: true }).click();
      await inspector.getByRole("combobox", { name: "Label" }).click();
      await page.getByRole("option", { name: "Work", exact: true }).click();
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();

      await page.getByRole("button", { name: "Back to workflows", exact: true }).click();
      await row.getByRole("switch", { name: `Turn ${name} on` }).click();
      await expect.poll(async () => (await workflowNamed(rpc, account, name)).enabled).toBe(true);

      await row.getByRole("link").first().click();
      await page.getByRole("button", { name: "More workflow actions", exact: true }).click();
      await page.getByRole("menuitem", { name: "Delete workflow", exact: true }).click();
      await page
        .getByRole("alertdialog", { name: "Delete this workflow?" })
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await expect(list).toBeVisible();
      await expect(row).toHaveCount(0);
      await expect
        .poll(() =>
          workflowNamed(rpc, account, name).then(
            () => "listed",
            () => "gone",
          ),
        )
        .toBe("gone");
    } finally {
      const leftover = await workflowNamed(rpc, account, name).catch(() => null);
      if (leftover)
        await rpc("workflows.delete", {
          ...workspace(account),
          id: leftover.id,
        });
    }
  });

  test("Run now draws the run on the canvas, and a step's name and skip flag save", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const name = uniqueName(testInfo);
    const { directory } = await rpc<{ directory: { mailboxes: { id: string; slug: string }[] } }>(
      "workflows.list",
      workspace(account),
    );
    const mailboxId =
      directory.mailboxes.find((m) => m.slug === account.mailboxSlug)?.id ??
      directory.mailboxes[0]?.id ??
      "";
    const { workflow } = await rpc<{ workflow: { id: string } }>("workflows.create", {
      ...workspace(account),
      workflow: {
        name,
        enabled: true,
        graph: {
          version: 2,
          nodes: [
            { id: "manual", step: "trigger.manual", position: { x: 0, y: 0 }, params: {} },
            {
              id: "inbox",
              step: "mail.list",
              position: { x: 352, y: 0 },
              params: {
                mailbox: { kind: "literal", value: mailboxId },
                folder: { kind: "literal", value: "inbox" },
                limit: { kind: "literal", value: 10 },
              },
            },
            {
              id: "none",
              step: "logic.filter",
              position: { x: 704, y: 0 },
              params: {
                condition: {
                  kind: "expr",
                  cel: 'item.subject.contains("e2e-subject-that-matches-nothing")',
                },
              },
            },
            {
              id: "star",
              step: "mail.star",
              position: { x: 1056, y: 0 },
              params: {
                message: { kind: "expr", cel: "item" },
                starred: { kind: "literal", value: true },
              },
            },
          ],
          edges: [
            { id: "e1", source: "manual", sourceHandle: "out", target: "inbox" },
            { id: "e2", source: "inbox", sourceHandle: "out", target: "none" },
            { id: "e3", source: "none", sourceHandle: "out", target: "star" },
          ],
          settings: {},
        },
      },
    });
    try {
      await page.goto(workspacePath(account, `/workflow/${workflow.id}`));
      await expect(page.getByRole("textbox", { name: "Workflow name" })).toHaveValue(name);

      await page.getByRole("button", { name: "Run now", exact: true }).click();
      await expect(page.getByText(/^Showing run \w{8} on the canvas$/)).toBeVisible();
      await expect(
        page.getByRole("list", { name: "Recent runs" }).getByRole("button").first(),
      ).toContainText("completed", { timeout: 60_000 });

      const canvas = page.getByRole("application");
      const inspector = page.getByRole("region", { name: "Inspector" });
      await canvas.getByRole("group", { name: "Star", exact: true }).click();
      const title = inspector.getByRole("textbox", { name: "Name", exact: true });
      await title.fill("Star nothing");
      await title.press("Tab");
      await inspector.getByRole("switch", { name: "Skip this step" }).click();
      await expect(canvas.getByRole("group", { name: "Star nothing", exact: true })).toContainText(
        "Skipped",
      );
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();

      const saved = await workflowNamed(rpc, account, name);
      const star = saved.graph.nodes.find((n) => n.id === "star");
      expect(star?.title).toBe("Star nothing");
      expect(star?.skip).toBe(true);
    } finally {
      await rpc("workflows.delete", { ...workspace(account), id: workflow.id });
    }
  });

  test("run Label rebrand mail and the two merge workflows, and check their history", async ({
    page,
    rpc,
    account,
  }) => {
    const before = await labelMap(rpc, account);
    try {
      const rebrand = await runWorkflow(rpc, account, "Label rebrand mail");
      expect(rebrand.status).toBe("completed");
      expect(nodeOf(rebrand, "label").items.length).toBeGreaterThan(0);

      const append = await runWorkflow(rpc, account, "Collect rebrand and Codeyard mail");
      expect(append.status).toBe("completed");
      const appended = nodeOf(append, "append").items.map((i) => i.id);
      expect(new Set(appended).size).toBe(appended.length);
      const fromBranches = new Set([
        ...nodeOf(append, "rebrand").items.map((i) => i.id),
        ...nodeOf(append, "codeyard").items.map((i) => i.id),
      ]);
      expect(nodeOf(append, "label").items.length).toBeLessThanOrEqual(fromBranches.size);

      const join = await runWorkflow(rpc, account, "Label orders once both checks finish");
      expect(join.status).toBe("completed");
      const barriers = nodeOf(join, "join").items.filter((item) => item.inputs !== null);
      expect(barriers.length).toBeGreaterThan(0);
      for (const item of barriers) {
        expect(item.inputs?.map((i) => i.port).toSorted()).toEqual([0, 1]);
        for (const input of item.inputs ?? []) expect(input.state).toBe("settled");
      }
      expect(nodeOf(join, "label").reached).toBe(true);

      await page.goto(workspacePath(account, `/workflow/runs/${append.id}`));
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "Collect rebrand and Codeyard mail",
        }),
      ).toBeVisible();
      await page.getByRole("group", { name: /^Merge: / }).click();
      const step = page.getByRole("region", { name: "Selected step" });
      await expect(step).toBeVisible();
      await expect(step.getByText("Merge", { exact: true })).toBeVisible();
    } finally {
      await restoreLabels(rpc, account, before);
    }
  });

  test("resolve an unconfirmed upload from the run detail", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const driveSlug = account.driveSlugs.webdav;
    const { directory } = await rpc<{ directory: { drives: { id: string; slug: string }[] } }>(
      "workflows.list",
      workspace(account),
    );
    const driveId = directory.drives.find((d) => d.slug === driveSlug)?.id;
    if (!driveId) throw new Error("the webdav drive is not in the workflow directory");
    const { workflow } = await rpc<{ workflow: { id: string } }>("workflows.create", {
      ...workspace(account),
      workflow: {
        name: uniqueName(testInfo),
        enabled: true,
        graph: {
          version: 2,
          nodes: [
            { id: "manual", step: "trigger.manual", position: { x: 0, y: 0 }, params: {} },
            {
              id: "write",
              step: "drive.write",
              position: { x: 352, y: 0 },
              params: {
                drive: { kind: "literal", value: driveId },
                folder: { kind: "literal", value: "" },
                name: { kind: "literal", value: `${uniqueName(testInfo)}.txt` },
                contents: {
                  kind: "expr",
                  cel: 'dyn({"id": "gone", "name": "gone.txt", "mimeType": "text/plain", "size": 1})',
                },
              },
            },
          ],
          edges: [
            { id: "manual:out->write", source: "manual", target: "write", sourceHandle: "out" },
          ],
          settings: {},
        },
      },
    });
    try {
      const { runId } = await rpc<{ runId: string }>("workflows.run", {
        ...workspace(account),
        id: workflow.id,
      });
      await waitForRun(rpc, account, runId);
      await page.goto(workspacePath(account, `/workflow/runs/${runId}`));
      await page
        .getByRole("complementary", { name: "Run details" })
        .getByRole("button", { name: "Create a file" })
        .click();
      await page
        .getByRole("region", { name: "Selected step" })
        .getByRole("button", { name: "Resolve", exact: true })
        .first()
        .click();
      const dialog = page.getByRole("dialog", { name: "Resolve an unconfirmed upload" });
      await expect(dialog.getByText("Found in the drive", { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Close without retrying", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByText(/^Closed by /).first()).toBeVisible();
      const write = (
        await rpc<{
          run: { nodes: { nodeId: string; items: { resolvable: boolean }[] }[] };
        }>("workflows.getRun", { ...workspace(account), runId })
      ).run.nodes.find((n) => n.nodeId === "write");
      expect(write?.items[0]?.resolvable).toBe(false);
    } finally {
      await rpc("workflows.delete", { ...workspace(account), id: workflow.id });
    }
  });

  test("a gateway trigger whose push registration failed shows the reason in red in the editor", async ({
    page,
    rpc,
    account,
  }, testInfo) => {
    const address = `push-editor-${Date.now().toString(36)}@${env.gateway.domain}`;
    const minted = await gatewayTokens({ method: "POST", address });
    expect(minted.status, await minted.clone().text()).toBe(200);
    const { token } = z.object({ token: z.string() }).parse(await minted.json());
    let workflowId: string | null = null;
    try {
      await setPublicUrl(rpc, env.publicUrl.replace("https://", "http://"));
      const connected = await rpc<{ slug: string | null }>("connections.createCredential", {
        email: address,
        credentials: { provider: "cloudflare", server: GATEWAY_SERVER, token },
        attachToWorkspaceSlug: account.workspaceSlug,
      });
      const { directory } = await rpc<{
        directory: { mailboxes: { id: string; slug: string }[] };
      }>("workflows.list", workspace(account));
      const mailboxId = directory.mailboxes.find((m) => m.slug === connected.slug)?.id;
      expect(mailboxId, "the connected mailbox in the workflow directory").toBeTruthy();

      const { workflow } = await rpc<{ workflow: { id: string } }>("workflows.create", {
        ...workspace(account),
        workflow: {
          name: uniqueName(testInfo),
          enabled: true,
          graph: {
            version: 2,
            nodes: [
              {
                id: "arrives",
                step: "trigger.mail.received",
                position: { x: 0, y: 0 },
                params: {
                  mailbox: { kind: "literal", value: mailboxId },
                  folder: { kind: "literal", value: "inbox" },
                },
              },
              {
                id: "seen",
                step: "logic.set",
                position: { x: 352, y: 0 },
                params: {
                  fields: {
                    kind: "literal",
                    value: [{ name: "event", value: { kind: "expr", cel: "item" } }],
                  },
                },
              },
            ],
            edges: [
              { id: "arrives:out->seen", source: "arrives", target: "seen", sourceHandle: "out" },
            ],
            settings: {},
          },
        },
      });
      workflowId = workflow.id;

      await expect
        .poll(
          async () => {
            const { workflows } = await rpc<{
              workflows: { id: string; sources: { error: string | null }[] }[];
            }>("workflows.list", workspace(account));
            return workflows.find((w) => w.id === workflow.id)?.sources[0]?.error ?? null;
          },
          { timeout: 3 * 60_000, intervals: [3_000] },
        )
        .toBe(REGISTRATION_REASON);

      await page.goto(workspacePath(account, `/workflow/${workflow.id}`));
      await page
        .getByRole("application")
        .getByRole("group", { name: "Mail arrives", exact: true })
        .click();
      const trigger = page
        .getByRole("region", { name: "Inspector" })
        .getByRole("region", { name: "Trigger" });
      await expect(trigger).toContainText("Checks for changes every few minutes.");
      const reason = trigger.getByText(REGISTRATION_REASON, { exact: true });
      await expect(reason).toBeVisible();
      await expect(reason).toHaveClass(/\btext-destructive-text\b/);
    } finally {
      if (workflowId) await rpc("workflows.delete", { ...workspace(account), id: workflowId });
      const { mailboxes } = await rpc<{ mailboxes: { mailboxId: string; email: string }[] }>(
        "mailboxes.list",
      );
      const mailbox = mailboxes.find((m) => m.email === address);
      if (mailbox) await rpc("mailboxes.delete", { mailboxId: mailbox.mailboxId });
      await gatewayTokens({ method: "DELETE", address });
      await setPublicUrl(rpc, "");
    }
  });
}
