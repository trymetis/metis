import { totpCode } from "@metis/e2e/api/support/session";
import { APP, HARNESS } from "@metis/e2e/clients/harness";
import { RpcError, rpcWithCookie } from "@metis/e2e/clients/rpc";
import { signIn } from "@metis/e2e/clients/sign-in";
import { consoleMailHitsSchema } from "@metis/e2e/lib/console-mail";
import { expect, test } from "vitest";
import { z } from "zod";

import { metis } from "../clients/hosts";
import { env } from "../lib/env";
import { output } from "./support/output";
import { anaRpc } from "./support/session";

const EMAIL = "dee@demo.trymetis.email";
const NAME = "Dee Park";
const PASSWORD = "dee-account-password-0001";
const NEW_PASSWORD = "dee-own-password-0002";

const RESET_LINK = /https?:\/\/\S+\/api\/auth\/reset-password\/([A-Za-z0-9]+)\?callbackURL=\S+/;
const MAIL_TIMEOUT_MS = 30_000;
const MAIL_POLL_MS = 500;

const createdSchema = z.object({
  userId: z.string(),
  email: z.string(),
  workspaceSlug: z.string(),
  totpSecret: z.string(),
  totpUri: z.string(),
  backupCodes: z.array(z.string()),
});

const connectedSchema = z.object({
  email: z.string(),
  connectionId: z.string(),
  resource: z.string(),
  resourceId: z.string(),
  workspaceSlug: z.string().nullable(),
  slug: z.string().nullable(),
});

const attachedSchema = z.object({
  email: z.string(),
  resource: z.string(),
  resourceId: z.string(),
  workspaceSlug: z.string(),
  linkId: z.string(),
  slug: z.string(),
});

const handedOverSchema = z.object({
  email: z.string(),
  emailed: z.boolean(),
  link: z.string().optional(),
  linkExpiresAt: z.string(),
});

const auditSchema = z.object({
  events: z.array(
    z.object({
      action: z.string(),
      via: z.string(),
      actorEmail: z.string().nullable(),
      resourceKind: z.string().nullable(),
      workspaceName: z.string().nullable(),
      detail: z.record(z.string(), z.unknown()),
    }),
  ),
});

function lines(...values: string[]): string {
  return `${values.join("\n")}\n`;
}

async function resetLinkFor(email: string, since: number): Promise<string> {
  const deadline = Date.now() + MAIL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const res = await fetch(`${HARNESS}/console-mail-hits`);
    const link = consoleMailHitsSchema
      .parse(await res.json())
      .filter((hit) => hit.to === email && Date.parse(hit.at) >= since)
      .map((hit) => RESET_LINK.exec(hit.text)?.[1])
      .findLast((token) => token !== undefined);
    if (link) return link;
    await new Promise((done) => setTimeout(done, MAIL_POLL_MS));
  }
  throw new Error(`no handover email reached the console endpoint for ${email}`);
}

export default function userTests() {
  let created: z.infer<typeof createdSchema>;
  const code = () => totpCode(created.totpUri);

  test("metis user create makes an account with an authenticator app and prints its secret once", async () => {
    const run = await metis("cli-host", ["user", "create", EMAIL, "--name", NAME], {
      input: lines(PASSWORD),
    });
    expect(run.code, output(run)).toBe(0);
    created = createdSchema.parse(JSON.parse(run.stdout));
    expect(created.email).toBe(EMAIL);
    expect(created.totpUri).toContain(created.totpSecret);
    expect(created.backupCodes).toHaveLength(10);

    const again = await metis("cli-host", ["user", "create", EMAIL, "--name", NAME], {
      input: lines(PASSWORD),
    });
    expect(again.code).not.toBe(0);
    expect(output(again)).toContain("An account with that email already exists");

    const owner = await metis("cli-host", ["user", "create", env.owner.email, "--name", "Owner"], {
      input: lines(PASSWORD),
    });
    expect(owner.code).not.toBe(0);
    expect(output(owner)).toContain("The owner account comes only from the setup page");

    const cookie = await signIn(EMAIL, PASSWORD, code);
    const { workspaces } = await rpcWithCookie(cookie)<{ workspaces: { slug: string }[] }>(
      "workspaces.list",
    );
    expect(workspaces.map((ws) => ws.slug)).toContain(created.workspaceSlug);
  });

  test("metis user connect signs in as the user and connects a mailbox into a workspace and a calendar on its own", async () => {
    const mailbox = await metis(
      "cli-host",
      [
        "user",
        "connect",
        "imap",
        EMAIL,
        "--server",
        env.servers.imap,
        "--address",
        EMAIL,
        "--login",
        env.imap.user,
        "--workspace",
        created.workspaceSlug,
      ],
      { input: lines(PASSWORD, code(), env.imap.pass) },
    );
    expect(mailbox.code, output(mailbox)).toBe(0);
    const connectedMailbox = connectedSchema.parse(JSON.parse(mailbox.stdout));
    expect(connectedMailbox).toMatchObject({
      resource: "mailbox",
      workspaceSlug: created.workspaceSlug,
    });
    expect(connectedMailbox.slug).not.toBeNull();

    const calendar = await metis(
      "cli-host",
      [
        "user",
        "connect",
        "caldav",
        EMAIL,
        "--server",
        env.servers.caldav,
        "--address",
        EMAIL,
        "--login",
        env.caldav.user,
      ],
      { input: lines(PASSWORD, code(), env.caldav.pass) },
    );
    expect(calendar.code, output(calendar)).toBe(0);
    const connectedCalendar = connectedSchema.parse(JSON.parse(calendar.stdout));
    expect(connectedCalendar).toMatchObject({
      resource: "calendar",
      workspaceSlug: null,
      slug: null,
    });

    const attach = await metis(
      "cli-host",
      [
        "user",
        "attach",
        "calendar",
        EMAIL,
        connectedCalendar.resourceId,
        "--workspace",
        created.workspaceSlug,
      ],
      { input: lines(PASSWORD, code()) },
    );
    expect(attach.code, output(attach)).toBe(0);
    expect(attachedSchema.parse(JSON.parse(attach.stdout))).toMatchObject({
      resource: "calendar",
      resourceId: connectedCalendar.resourceId,
      workspaceSlug: created.workspaceSlug,
    });

    const twice = await metis(
      "cli-host",
      [
        "user",
        "attach",
        "calendar",
        EMAIL,
        connectedCalendar.resourceId,
        "--workspace",
        created.workspaceSlug,
      ],
      { input: lines(PASSWORD, code()) },
    );
    expect(twice.code).not.toBe(0);
    expect(output(twice)).toContain("That calendar is already in this workspace");
  });

  test("a wrong authenticator code or missing input fails without acting", async () => {
    const wrong = await metis(
      "cli-host",
      ["user", "attach", "mailbox", EMAIL, "unknown", "--workspace", created.workspaceSlug],
      { input: lines(PASSWORD, "000000") },
    );
    expect(wrong.code).not.toBe(0);
    expect(output(wrong)).toContain("Confirming the authenticator code");

    const short = await metis("cli-host", ["user", "handover", EMAIL], { input: lines(PASSWORD) });
    expect(short.code).not.toBe(0);
    expect(output(short)).toContain("standard input");
  });

  test("the owner reads the CLI's actions in the audit log as the user's", async () => {
    const rpc = await anaRpc();
    const { events } = await rpc<z.infer<typeof auditSchema>>("dashboard.audit", { q: EMAIL });
    const mine = auditSchema.parse({ events }).events.filter((event) => event.actorEmail === EMAIL);
    expect(mine).toContainEqual(expect.objectContaining({ action: "account.created", via: "cli" }));
    expect(mine).toContainEqual(
      expect.objectContaining({
        action: "resource.connected",
        resourceKind: "mailbox",
        via: "app",
        detail: { provider: "imap", server: env.servers.imap },
      }),
    );
    expect(mine).toContainEqual(
      expect.objectContaining({
        action: "resource.connected",
        resourceKind: "calendar",
        via: "app",
        detail: { provider: "caldav", server: env.servers.caldav },
      }),
    );
    expect(mine).toContainEqual(
      expect.objectContaining({
        action: "resource.attached",
        resourceKind: "calendar",
        via: "app",
      }),
    );
  });

  test("metis user handover takes back the password and authenticator and emails a link to set a new password", async () => {
    const since = Date.now() - 1_000;
    const run = await metis("cli-host", ["user", "handover", EMAIL], {
      input: lines(PASSWORD, code()),
    });
    expect(run.code, output(run)).toBe(0);
    const handed = handedOverSchema.parse(JSON.parse(run.stdout));
    expect(handed).toMatchObject({ email: EMAIL, emailed: true });
    expect(handed.link).toBeUndefined();
    expect(Date.parse(handed.linkExpiresAt) - Date.now()).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);

    await expect(signIn(EMAIL, PASSWORD, code)).rejects.toThrow("/sign-in/email: HTTP 401");
    const again = await metis("cli-host", ["user", "handover", EMAIL], {
      input: lines(PASSWORD, code()),
    });
    expect(again.code).not.toBe(0);
    expect(output(again)).toContain("already handed over");

    const token = await resetLinkFor(EMAIL, since);
    const callback = await fetch(
      `${APP}/api/auth/reset-password/${token}?callbackURL=${encodeURIComponent("/reset-password")}`,
      { redirect: "manual" },
    );
    expect(callback.headers.get("location")).toContain(`token=${token}`);
    const reset = await fetch(`${APP}/api/auth/reset-password`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: APP },
      body: JSON.stringify({ newPassword: NEW_PASSWORD, token }),
    });
    expect(reset.status).toBe(200);

    const cookie = await signIn(EMAIL, NEW_PASSWORD, () => {
      throw new Error("a handed-over account has no authenticator until its person adds one");
    });
    const gated = await rpcWithCookie(cookie)("workspaces.list").then(
      () => null,
      (err: unknown) => err,
    );
    if (!(gated instanceof RpcError)) throw new Error("the app let an account without 2FA in");
    expect(gated.status).toBe(403);

    const acting = await metis(
      "cli-host",
      ["user", "attach", "mailbox", EMAIL, "unknown", "--workspace", created.workspaceSlug],
      { input: lines(NEW_PASSWORD, code()) },
    );
    expect(acting.code).not.toBe(0);
    expect(output(acting)).toContain("without an authenticator app");

    const rpc = await anaRpc();
    const { events } = await rpc<z.infer<typeof auditSchema>>("dashboard.audit", {
      action: "account.handed_over",
    });
    expect(events).toContainEqual(
      expect.objectContaining({ action: "account.handed_over", via: "cli", actorEmail: EMAIL }),
    );
  });
}
