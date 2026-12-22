import { expect, test } from "vitest";

import { type Rpc, RpcError, rpcWithCookie } from "../../clients/rpc";
import { signIn } from "../../clients/sign-in";
import { withTotp } from "../../clients/totp";
import { inviteToWorkspace } from "../support/invites";
import { uniqueName } from "../support/poll";
import { ana, totpCode } from "../support/session";

const OUTSIDE_DOMAIN = "discard.demo.trymetis.email";

async function member(): Promise<Rpc> {
  const { account } = await ana();
  const cookie = await signIn(account.member.email, account.member.password, () =>
    totpCode(account.member.totpURI),
  );
  return rpcWithCookie(cookie);
}

async function rejection(call: Promise<unknown>): Promise<RpcError> {
  const err = await call.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(err instanceof RpcError)) throw new Error("expected an RpcError");
  return err;
}

async function inviteToken(rpc: Rpc, workspaceSlug: string, email: string): Promise<string> {
  return (await inviteToWorkspace(rpc, workspaceSlug, email)).token;
}

async function withWorkspace<T>(rpc: Rpc, run: (workspaceSlug: string) => Promise<T>): Promise<T> {
  const created = await rpc<{ slug: string }>("workspaces.create", { name: uniqueName() });
  try {
    return await run(created.slug);
  } finally {
    await withTotp((code) => rpc("workspaces.delete", { workspaceSlug: created.slug, code }));
  }
}

test("the instance owner's address can't be invited, and the owner can't delete their own account", async () => {
  const { rpc, account } = await ana();

  const invite = await rejection(
    rpc("dashboard.invites.create", { email: account.email, instanceRole: null }),
  );
  expect(invite.message).toBe("The instance owner's address can't be invited");

  const remove = await rejection(rpc("user.prepareDeleteAccount", { email: account.email }));
  expect(remove.message).toBe(
    "You're this instance's owner. Point METIS_OWNER_EMAIL at another account first, then come back.",
  );
});

test("a workspace invite works only for the account it was sent to", async () => {
  const { rpc, account } = await ana();
  const cy = await member();
  await withWorkspace(rpc, async (workspaceSlug) => {
    const token = await inviteToken(rpc, workspaceSlug, `${uniqueName()}@${OUTSIDE_DOMAIN}`);
    const refused = await rejection(cy("invites.accept", { token }));
    expect(refused.message).toBe(
      "This invite was sent to a different email address. Sign out, then open the link again and sign in with the invited account.",
    );
    const { members } = await rpc<{ members: { email: string }[] }>("workspaces.listMembers", {
      workspaceSlug,
    });
    expect(members.map((m) => m.email)).not.toContain(account.member.email);
  });
});

test("only an admin or the drive's owner can list a linked drive's top-level folders", async () => {
  const { rpc, account } = await ana();
  const cy = await member();
  await withWorkspace(rpc, async (workspaceSlug) => {
    const { drives } = await rpc<{ drives: { driveId: string; provider: string }[] }>(
      "workspaceDrives.attachable",
      { workspaceSlug },
    );
    const drive = drives.find((d) => d.provider === "s3") ?? drives[0];
    if (!drive) throw new Error("Ana has no drive to link");
    const { linkId } = await rpc<{ linkId: string }>("workspaceDrives.attach", {
      workspaceSlug,
      driveId: drive.driveId,
    });

    await cy("invites.accept", {
      token: await inviteToken(rpc, workspaceSlug, account.member.email),
    });

    const refused = await rejection(cy("workspaceDrives.roots", { workspaceSlug, linkId }));
    expect(refused.status).toBe(403);
    expect(refused.message).toBe("Only an admin can change what someone else's drive shows");

    const { roots } = await rpc<{ roots: { id: string; name: string }[] }>(
      "workspaceDrives.roots",
      { workspaceSlug, linkId },
    );
    expect(roots.length).toBeGreaterThan(0);
  });
});

test("only a workspace admin can reorder its drives, a stale list is refused, and the first drive becomes the default", async () => {
  const { rpc, account } = await ana();
  const cy = await member();
  await withWorkspace(rpc, async (workspaceSlug) => {
    const { drives } = await rpc<{ drives: { driveId: string }[] }>("workspaceDrives.attachable", {
      workspaceSlug,
    });
    const [first, second] = drives;
    if (!first || !second) throw new Error("Ana needs two drives to link");
    const a = await rpc<{ linkId: string; slug: string }>("workspaceDrives.attach", {
      workspaceSlug,
      driveId: first.driveId,
    });
    const b = await rpc<{ linkId: string; slug: string }>("workspaceDrives.attach", {
      workspaceSlug,
      driveId: second.driveId,
    });
    const order = async () =>
      (
        await rpc<{ drives: { linkId: string }[] }>("workspaceDrives.list", { workspaceSlug })
      ).drives.map((d) => d.linkId);
    expect(await order(), "a newly linked drive goes to the end").toEqual([a.linkId, b.linkId]);

    await cy("invites.accept", {
      token: await inviteToken(rpc, workspaceSlug, account.member.email),
    });
    const refused = await rejection(
      cy("workspaceDrives.reorder", { workspaceSlug, linkIds: [b.linkId, a.linkId] }),
    );
    expect(refused.status).toBe(403);
    expect(refused.message).toBe("Only a workspace admin can change the order");

    const stale = await rejection(
      rpc("workspaceDrives.reorder", { workspaceSlug, linkIds: [b.linkId] }),
    );
    expect(stale.status).toBe(409);
    expect(stale.message).toBe(
      "The list changed while you were ordering it. Reload the page and try again.",
    );
    expect(await order()).toEqual([a.linkId, b.linkId]);

    await rpc("workspaceDrives.reorder", { workspaceSlug, linkIds: [b.linkId, a.linkId] });
    expect(await order()).toEqual([b.linkId, a.linkId]);
    const { workspaces } = await rpc<{
      workspaces: { slug: string; firstDriveSlug: string | null }[];
    }>("workspaces.list", {});
    expect(workspaces.find((w) => w.slug === workspaceSlug)?.firstDriveSlug).toBe(b.slug);
  });
});
