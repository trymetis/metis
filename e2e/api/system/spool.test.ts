import { expect, test } from "vitest";
import { z } from "zod";

import type { Account } from "../../clients/harness";
import type { Rpc } from "../../clients/rpc";
import { setServer } from "../support/config";
import { uniqueName } from "../support/poll";
import { ana, scope } from "../support/session";
import { at, cel, edge, graphOf, lit, node, waitForRun } from "../support/workflow";

const SERVER = "Print Vendor";
const WARNING = `The FTP server "${SERVER}" has Pool size 1, so a workflow Copy a file within its drives is blocked unless the process that runs workflows has METIS_WORKFLOW_SPOOL_DIR set to a writable folder, or the Pool size is 2 or more.`;
const BLOCKED =
  "This copy can't be done on this drive. Ask your administrator to fix it, then click Retry failed steps on this run.";

async function overviewWarnings(rpc: Rpc): Promise<string[]> {
  return z.object({ warnings: z.array(z.string()) }).parse(await rpc("dashboard.system.overview"))
    .warnings;
}

async function ftpsDrive(rpc: Rpc, account: Account): Promise<{ id: string; slug: string }> {
  const slug = account.driveSlugs.ftps;
  if (!slug) throw new Error("no ftps drive is enrolled");
  const { directory } = await rpc<{ directory: { drives: { id: string; slug: string }[] } }>(
    "workflows.list",
    scope(account),
  );
  const found = directory.drives.find((d) => d.slug === slug);
  if (!found) throw new Error("the ftps drive is not in the workflow directory");
  return found;
}

test("with Pool size 1 and no spool folder, a workflow copy within that FTP server is blocked and the dashboard warns", async () => {
  const { rpc, account } = await ana();
  const drive = await ftpsDrive(rpc, account);
  const original = `${uniqueName()}.txt`;
  const saved = await setServer(rpc, "ftpServers", SERVER, { poolSize: 1 });
  try {
    expect(saved.warnings).toContain(WARNING);
    expect(await overviewWarnings(rpc)).toContain(WARNING);

    const { workflow } = await rpc<{ workflow: { id: string } }>("workflows.create", {
      ...scope(account),
      workflow: {
        name: uniqueName(),
        enabled: true,
        graph: graphOf(
          [
            node("manual", "trigger.manual", at(0)),
            node("write", "drive.write", at(1), {
              drive: lit(drive.id),
              folder: lit(""),
              name: lit(original),
              content: lit("hello from the e2e suite\n"),
            }),
            node("copy", "drive.copy", at(2), {
              file: cel("item"),
              drive: lit(drive.id),
              folder: lit(""),
              name: lit(`copy-${original}`),
            }),
          ],
          [edge("manual", "write"), edge("write", "copy")],
        ),
      },
    });
    try {
      const { runId } = await rpc<{ runId: string }>("workflows.run", {
        ...scope(account),
        id: workflow.id,
      });
      const run = await waitForRun(rpc, account, runId);
      expect(run.status).toBe("partial");
      const detail = await rpc<{
        run: { nodes: { nodeId: string; lines: { status: string; detail: string | null }[] }[] };
      }>("workflows.getRun", { ...scope(account), runId });
      const line = detail.run.nodes.find((n) => n.nodeId === "copy")?.lines[0];
      expect(line?.status).toBe("blocked");
      expect(line?.detail).toBe(BLOCKED);
    } finally {
      await rpc("workflows.delete", { ...scope(account), id: workflow.id });
    }
  } finally {
    const restored = await setServer(rpc, "ftpServers", SERVER, { poolSize: 2 });
    expect(restored.warnings).not.toContain(WARNING);
    const { entries } = await rpc<{ entries: { id: string; name: string }[] }>("drive.list", {
      workspaceSlug: account.workspaceSlug,
      driveSlug: drive.slug,
      parentId: null,
    });
    for (const entry of entries.filter((e) => e.name.endsWith(original))) {
      await rpc("drive.delete", {
        workspaceSlug: account.workspaceSlug,
        driveSlug: drive.slug,
        fileId: entry.id,
      });
    }
  }
});
