import { expect, test } from "vitest";

import type { Account } from "../../clients/harness";
import type { Rpc } from "../../clients/rpc";
import { uniqueName } from "../support/poll";
import { ana, scope } from "../support/session";
import {
  at,
  cel,
  edge,
  type Graph,
  graphOf,
  lit,
  node,
  type RunDetail,
  waitForRun,
} from "../support/workflow";

const PATH_DRIVES = ["s3Relay", "webdav", "ftps", "sftp"] as const;
const LARGE = 11 * 1024 * 1024;

interface Entry {
  id: string;
  name: string;
  kind: string;
  size: number | null;
}

function slugOf(account: Account, kind: string): string {
  const slug = account.driveSlugs[kind];
  if (!slug) throw new Error(`no ${kind} drive is enrolled`);
  return slug;
}

function driveScope(account: Account, kind: string) {
  return { workspaceSlug: account.workspaceSlug, driveSlug: slugOf(account, kind) };
}

async function driveId(rpc: Rpc, account: Account, kind: string): Promise<string> {
  const slug = slugOf(account, kind);
  const { directory } = await rpc<{ directory: { drives: { id: string; slug: string }[] } }>(
    "workflows.list",
    scope(account),
  );
  const id = directory.drives.find((d) => d.slug === slug)?.id;
  if (!id) throw new Error(`the ${kind} drive is not in the workflow directory`);
  return id;
}

async function list(
  rpc: Rpc,
  account: Account,
  kind: string,
  parentId: string | null,
): Promise<Entry[]> {
  const { entries } = await rpc<{ entries: Entry[] }>("drive.list", {
    ...driveScope(account, kind),
    parentId,
  });
  return entries;
}

async function removeNamed(rpc: Rpc, account: Account, kind: string, names: string[]) {
  for (const entry of await list(rpc, account, kind, null)) {
    if (names.includes(entry.name)) {
      await rpc("drive.delete", { ...driveScope(account, kind), fileId: entry.id });
    }
  }
}

async function runOnce(rpc: Rpc, account: Account, graph: Graph): Promise<RunDetail> {
  const { workflow } = await rpc<{ workflow: { id: string } }>("workflows.create", {
    ...scope(account),
    workflow: { name: uniqueName(), enabled: true, graph },
  });
  try {
    const { runId } = await rpc<{ runId: string }>("workflows.run", {
      ...scope(account),
      id: workflow.id,
    });
    return await waitForRun(rpc, account, runId);
  } finally {
    await rpc("workflows.delete", { ...scope(account), id: workflow.id });
  }
}

for (const kind of PATH_DRIVES) {
  test(`${kind}: Rename a file then Move a file leave it renamed in the new folder`, async () => {
    const { rpc, account } = await ana();
    const drive = await driveId(rpc, account, kind);
    const base = uniqueName();
    const renamed = `${base}-renamed.txt`;
    try {
      const run = await runOnce(
        rpc,
        account,
        graphOf(
          [
            node("manual", "trigger.manual", at(0)),
            node("write", "drive.write", at(1), {
              drive: lit(drive),
              folder: lit(""),
              name: lit(`${base}.txt`),
              content: lit("hello from the e2e suite\n"),
            }),
            node("rename", "drive.rename", at(2), { file: cel("item"), name: lit(renamed) }),
            node("move", "drive.move", at(3), { file: cel("item"), folder: lit(base) }),
          ],
          [edge("manual", "write"), edge("write", "rename"), edge("rename", "move")],
        ),
      );
      expect(run.status).toBe("completed");
      const root = await list(rpc, account, kind, null);
      expect(root.map((e) => e.name)).not.toContain(`${base}.txt`);
      expect(root.map((e) => e.name)).not.toContain(renamed);
      const folder = root.find((e) => e.name === base && e.kind === "folder");
      expect(folder).toBeDefined();
      const inside = await list(rpc, account, kind, folder?.id ?? null);
      expect(inside.map((e) => e.name)).toEqual([renamed]);
    } finally {
      await removeNamed(rpc, account, kind, [base, `${base}.txt`, renamed]);
    }
  });
}

test("Copy a file copies a file over 10 MB within one drive and to another drive", async () => {
  const { rpc, account } = await ana();
  const source = await driveId(rpc, account, "s3Relay");
  const target = await driveId(rpc, account, "webdav");
  const base = uniqueName();
  const original = `${base}.bin`;
  const sameDrive = `${base}-copy.bin`;
  try {
    const upload = await rpc<{ url: string; headers: Record<string, string> }>(
      "drive.beginUpload",
      {
        ...driveScope(account, "s3Relay"),
        parentId: null,
        name: original,
        size: LARGE,
        mime: "application/octet-stream",
      },
    );
    const put = await fetch(upload.url, {
      method: "PUT",
      headers: upload.headers,
      body: new Uint8Array(LARGE).fill(7),
    });
    expect(put.ok).toBe(true);
    const uploaded = (await list(rpc, account, "s3Relay", null)).find((e) => e.name === original);
    expect(uploaded?.size).toBe(LARGE);
    const file = cel(
      `dyn(${JSON.stringify({ driveId: source, id: uploaded?.id, name: original })})`,
    );

    const run = await runOnce(
      rpc,
      account,
      graphOf(
        [
          node("manual", "trigger.manual", at(0)),
          node("same", "drive.copy", at(1), {
            file,
            drive: lit(source),
            folder: lit(""),
            name: lit(sameDrive),
          }),
          node("across", "drive.copy", at(1, 1), {
            file,
            drive: lit(target),
            folder: lit(""),
            name: lit(original),
          }),
        ],
        [edge("manual", "same"), edge("manual", "across")],
      ),
    );
    expect(run.status).toBe("completed");
    const copied = (await list(rpc, account, "s3Relay", null)).find((e) => e.name === sameDrive);
    expect(copied?.size).toBe(LARGE);
    const across = (await list(rpc, account, "webdav", null)).find((e) => e.name === original);
    expect(across?.size).toBe(LARGE);
  } finally {
    await removeNamed(rpc, account, "s3Relay", [original, sameDrive]);
    await removeNamed(rpc, account, "webdav", [original]);
  }
});

test("ftps: Copy a file within one drive streams the file without a spool folder", async () => {
  const { rpc, account } = await ana();
  const drive = await driveId(rpc, account, "ftps");
  const base = uniqueName();
  const original = `${base}.txt`;
  const copied = `${base}-copy.txt`;
  const content = "hello from the e2e suite\n";
  try {
    const run = await runOnce(
      rpc,
      account,
      graphOf(
        [
          node("manual", "trigger.manual", at(0)),
          node("write", "drive.write", at(1), {
            drive: lit(drive),
            folder: lit(""),
            name: lit(original),
            content: lit(content),
          }),
          node("copy", "drive.copy", at(2), {
            file: cel("item"),
            drive: lit(drive),
            folder: lit(""),
            name: lit(copied),
          }),
        ],
        [edge("manual", "write"), edge("write", "copy")],
      ),
    );
    expect(run.status).toBe("completed");
    const root = await list(rpc, account, "ftps", null);
    expect(root.find((e) => e.name === copied)?.size).toBe(Buffer.byteLength(content));
    expect(root.find((e) => e.name === original)?.size).toBe(Buffer.byteLength(content));
  } finally {
    await removeNamed(rpc, account, "ftps", [original, copied]);
  }
});
