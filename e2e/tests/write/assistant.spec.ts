import { WORKSPACE_CHATS } from "@metis/e2e/lib/llm-scenarios";

import { ask, assistantComposer, deleteOpenThread, failure } from "../chat";
import { expect, test, uniqueName } from "../fixtures";
import { workspacePath } from "../harness";

export default function assistantSpecs() {
  test("a chat is renamed, pinned, archived, restored and deleted from the archive", async ({
    page,
    account,
    rpc,
  }, testInfo) => {
    const title = uniqueName(testInfo);
    const renamed = `${title} renamed`;
    await rpc("assistant.createThread", { workspaceSlug: account.workspaceSlug, title });
    await page.goto(workspacePath(account, "/assistant"));

    const rail = page.getByRole("complementary");
    const actions = (name: string) => rail.getByRole("button", { name: `Actions for ${name}` });

    await rail.getByRole("textbox", { name: "Filter chats" }).fill(title);
    await actions(title).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const field = rail.getByRole("textbox", { name: "Chat title" });
    await field.fill(renamed);
    await field.press("Enter");
    const link = rail.getByRole("link", { name: new RegExp(renamed) });
    await expect(link).toBeVisible();

    await actions(renamed).click();
    await page.getByRole("menuitem", { name: "Pin" }).click();
    await expect(link.getByLabel("Pinned")).toBeVisible();

    await actions(renamed).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await expect(link).toHaveCount(0);

    const archive = rail.getByRole("region", { name: "Archived conversations" });
    await archive.getByRole("button", { name: /^Archived \(\d+\)$/ }).click();
    await expect(archive.getByRole("link", { name: new RegExp(renamed) })).toBeVisible();

    await actions(renamed).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Restore", "Delete"]);
    await page.getByRole("menuitem", { name: "Restore" }).click();
    await expect(archive.getByRole("link", { name: new RegExp(renamed) })).toHaveCount(0);
    await expect(link).toBeVisible();
    await expect(link.getByLabel("Pinned"), "archiving unpins").toHaveCount(0);

    await actions(renamed).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Rename", "Pin", "Archive"]);
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await expect(archive.getByRole("link", { name: new RegExp(renamed) })).toBeVisible();
    await actions(renamed).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page
      .getByRole("alertdialog", { name: "Delete this conversation?" })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(link).toHaveCount(0);
  });

  test("a chat outside the archive cannot be deleted", async ({ account, rpc }, testInfo) => {
    const scope = { workspaceSlug: account.workspaceSlug };
    const { id: threadId } = await rpc<{ id: string }>("assistant.createThread", {
      ...scope,
      title: uniqueName(testInfo),
    });
    const listed = async () =>
      (
        await rpc<{ threads: { id: string }[]; archived: { id: string }[] }>(
          "assistant.listThreads",
          scope,
        )
      ).threads.some((thread) => thread.id === threadId);
    await expect(rpc("assistant.deleteThread", { ...scope, threadId })).rejects.toMatchObject({
      status: 400,
    });
    expect(await listed()).toBe(true);
    await rpc("assistant.archiveThread", { ...scope, threadId, archived: true });
    expect(await listed()).toBe(false);
    await rpc("assistant.deleteThread", { ...scope, threadId });
  });

  test("a message in an archived chat brings it back to the list", async ({
    page,
    account,
    rpc,
  }, testInfo) => {
    const title = uniqueName(testInfo);
    const scope = { workspaceSlug: account.workspaceSlug };
    const { id: threadId } = await rpc<{ id: string }>("assistant.createThread", {
      ...scope,
      title,
    });
    await rpc("assistant.archiveThread", { ...scope, threadId, archived: true });
    await page.goto(workspacePath(account, `/assistant/${threadId}`));
    try {
      await ask(page, assistantComposer(page), "workspace", WORKSPACE_CHATS.live[0]);
      expect(await failure(page)).toBeNull();
      const { threads } = await rpc<{ threads: { id: string }[] }>("assistant.listThreads", scope);
      expect(threads.map((thread) => thread.id)).toContain(threadId);
    } finally {
      await deleteOpenThread(page, rpc, account);
    }
  });
}
