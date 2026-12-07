import { env } from "@metis/e2e/lib/env";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";

import type { Account } from "../../clients/harness";
import type { Rpc } from "../../clients/rpc";
import { sectionForm, setSection } from "../support/config";
import { uniqueName, until } from "../support/poll";
import { ana, scope } from "../support/session";
import { at, edge, graphOf, lit, node } from "../support/workflow";

const FEED_TIMEOUT = 3 * 60_000;
const SENDER = "Raj Mehta <raj@demo.trymetis.email>";

interface Gateway {
  label: string;
  provider: "cloudflare" | "resend" | "ses";
  server: string;
  url: string;
  domain: string;
  adminToken: string;
  deliver(to: string, subject: string): Promise<void>;
}

async function deliverCloudflare(to: string, subject: string): Promise<void> {
  const raw = [
    `From: ${SENDER}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${uniqueName()}@demo.trymetis.email>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    `Body of ${subject}.`,
    "",
  ].join("\r\n");
  const res = await fetch(
    `${env.gateway.url}/cdn-cgi/local/email?from=raj@demo.trymetis.email&to=${encodeURIComponent(to)}`,
    { method: "POST", body: raw },
  );
  expect(res.status, await res.clone().text()).toBe(200);
}

async function deliverThroughControl(control: string, to: string | string[], subject: string) {
  const res = await fetch(`${control}/inbound`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ from: SENDER, to, subject, text: `Body of ${subject}.` }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
}

const GATEWAYS: Gateway[] = [
  {
    label: "Cloudflare Email",
    provider: "cloudflare",
    server: "Fernhill Inbound",
    url: env.gateway.url,
    domain: env.gateway.domain,
    adminToken: env.gateway.adminToken,
    deliver: deliverCloudflare,
  },
  {
    label: "Resend",
    provider: "resend",
    server: "Fernhill Updates",
    url: env.resend.gatewayUrl,
    domain: env.resend.domain,
    adminToken: env.resend.adminToken,
    deliver: (to, subject) => deliverThroughControl(env.resend.controlUrl, to, subject),
  },
  {
    label: "Amazon SES",
    provider: "ses",
    server: "Fernhill Team",
    url: env.ses.gatewayUrl,
    domain: env.ses.domain,
    adminToken: env.ses.adminToken,
    deliver: (to, subject) => deliverThroughControl(env.ses.controlUrl, [to], subject),
  },
];

function v1(
  gateway: Gateway,
  token: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  return fetch(`${gateway.url}/v1${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function mint(gateway: Gateway, address: string): Promise<string> {
  const res = await v1(gateway, gateway.adminToken, "/tokens", {
    method: "POST",
    body: { address },
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return z.object({ token: z.string() }).parse(await res.json()).token;
}

async function revoke(gateway: Gateway, address: string): Promise<void> {
  await v1(gateway, gateway.adminToken, "/tokens", { method: "DELETE", body: { address } });
}

function freshAddress(gateway: Gateway, prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}@${gateway.domain}`;
}

const sourcesSchema = z.object({
  workflows: z.array(
    z.object({
      id: z.string(),
      sources: z.array(z.object({ baselined: z.boolean(), push: z.boolean() })),
    }),
  ),
});

const sourceErrorsSchema = z.object({
  workflows: z.array(
    z.object({
      id: z.string(),
      sources: z.array(z.object({ push: z.boolean(), error: z.string().nullable() })),
    }),
  ),
});

const HTTP_PUBLIC_URL_WARNING =
  "The workflow public URL is not an https:// address, so Microsoft, Google and mail gateway push cannot reach it and their workflow triggers keep checking for changes.";
const FAILED_REGISTRATION =
  /^Push registration with a mail gateway failed for \d+ workflow triggers?\. /;

async function overviewWarnings(rpc: Rpc): Promise<string[]> {
  return z.object({ warnings: z.array(z.string()) }).parse(await rpc("dashboard.system.overview"))
    .warnings;
}

async function sources(rpc: Rpc, account: Account, workflowId: string) {
  const { workflows } = sourcesSchema.parse(await rpc("workflows.list", scope(account)));
  return workflows.find((w) => w.id === workflowId)?.sources ?? [];
}

async function firedFor(
  rpc: Rpc,
  account: Account,
  workflowId: string,
  subject: string,
): Promise<void> {
  await until(
    async () => {
      const { runs } = await rpc<{ runs: { id: string }[] }>("workflows.runs", {
        ...scope(account),
        workflowId,
        limit: 20,
      });
      for (const listed of runs) {
        const run = await rpc<{ run: { trigger: { event: unknown } } }>("workflows.getRun", {
          ...scope(account),
          runId: listed.id,
        });
        const event = z.object({ subject: z.string() }).safeParse(run.run.trigger.event);
        if (event.success && event.data.subject === subject) return true;
      }
      return false;
    },
    (found) => found,
    { timeout: FEED_TIMEOUT, interval: 3_000, what: `a run for "${subject}"` },
  );
}

describe("push registration on the gateway", () => {
  test.each(GATEWAYS)(
    "$label refuses the admin token, plain http and a callback that cannot answer the challenge",
    async (gateway) => {
      const address = freshAddress(gateway, "push-contract");
      const token = await mint(gateway, address);
      try {
        const health = z
          .object({ push: z.boolean() })
          .parse(await (await v1(gateway, token, "/health")).json());
        expect(health.push).toBe(true);

        const secret = "e2e-push-secret-that-metis-never-holds-0001";
        const callback = `${env.publicUrl}/api/inbound/gateway/not-a-mailbox`;
        const asAdmin = await v1(gateway, gateway.adminToken, "/push", {
          method: "PUT",
          body: { url: callback, secret },
        });
        expect(asAdmin.status).toBe(403);

        const plain = await v1(gateway, token, "/push", {
          method: "PUT",
          body: { url: callback.replace("https://", "http://"), secret },
        });
        expect(plain.status).toBe(400);

        const unanswered = await v1(gateway, token, "/push", {
          method: "PUT",
          body: { url: callback, secret },
        });
        expect(unanswered.status, await unanswered.clone().text()).toBe(422);

        expect((await v1(gateway, token, "/push", { method: "DELETE" })).status).toBe(200);
      } finally {
        await revoke(gateway, address);
      }
    },
  );
});

describe("workflow mail triggers on gateway mailboxes start from a push", () => {
  beforeAll(async () => {
    const { rpc } = await ana();
    await setSection(rpc, "workflowRunner", { publicUrl: env.publicUrl });
  });

  afterAll(async () => {
    const { rpc } = await ana();
    await setSection(rpc, "workflowRunner", { publicUrl: "" });
  });

  test.each(GATEWAYS)(
    "$label pushes arriving mail and Sent copies to the instance that registered",
    async (gateway) => {
      const { rpc, account } = await ana();
      const address = freshAddress(gateway, "push");
      const token = await mint(gateway, address);
      let workflowId: string | null = null;
      try {
        const connected = await rpc<{ slug: string | null }>("connections.createCredential", {
          email: address,
          credentials: { provider: gateway.provider, server: gateway.server, token },
          attachToWorkspaceSlug: account.workspaceSlug,
        });
        const { directory } = await rpc<{
          directory: { mailboxes: { id: string; slug: string }[] };
        }>("workflows.list", scope(account));
        const mailboxId = directory.mailboxes.find((m) => m.slug === connected.slug)?.id;
        expect(mailboxId, "the connected mailbox in the workflow directory").toBeTruthy();

        const graph = graphOf(
          [
            node("arrives", "trigger.mail.received", at(0), {
              mailbox: lit(mailboxId),
              folder: lit("inbox"),
            }),
            node("sent", "trigger.mail.sent", at(0, 1), { mailbox: lit(mailboxId) }),
            node("seenArrives", "logic.set", at(1), {
              fields: lit([{ name: "event", value: { kind: "expr", cel: "item" } }]),
            }),
            node("seenSent", "logic.set", at(1, 1), {
              fields: lit([{ name: "event", value: { kind: "expr", cel: "item" } }]),
            }),
          ],
          [edge("arrives", "seenArrives"), edge("sent", "seenSent")],
        );
        const { workflow } = await rpc<{ workflow: { id: string } }>("workflows.create", {
          ...scope(account),
          workflow: { name: uniqueName(), enabled: true, graph },
        });
        workflowId = workflow.id;

        await until(
          () => sources(rpc, account, workflow.id),
          (list) => list.length === 2 && list.every((s) => s.baselined && s.push),
          { timeout: FEED_TIMEOUT, what: "both triggers baselined with a live push registration" },
        );

        const arriving = `${uniqueName()} pushed`;
        await gateway.deliver(address, arriving);
        await firedFor(rpc, account, workflow.id, arriving);

        const outgoing = `${uniqueName()} pushed sent copy`;
        const sent = await v1(gateway, token, "/send", {
          method: "POST",
          body: { from: address, to: ["out@discard.demo.trymetis.email"], subject: outgoing },
        });
        expect(sent.status, await sent.clone().text()).toBe(200);
        await firedFor(rpc, account, workflow.id, outgoing);
      } finally {
        if (workflowId) await rpc("workflows.delete", { ...scope(account), id: workflowId });
        const { mailboxes } = await rpc<{ mailboxes: { mailboxId: string; email: string }[] }>(
          "mailboxes.list",
        );
        const mailbox = mailboxes.find((m) => m.email === address);
        if (mailbox) await rpc("mailboxes.delete", { mailboxId: mailbox.mailboxId });
        await revoke(gateway, address);
      }
    },
  );
});

describe("a public URL that is not https", () => {
  afterAll(async () => {
    const { rpc } = await ana();
    const { values } = await sectionForm(rpc, "workflowRunner");
    if (values.publicUrl) await setSection(rpc, "workflowRunner", { publicUrl: "" });
  });

  test("is warned about on save and on the System overview, and a gateway trigger shows why its push registration failed", async () => {
    const { rpc, account } = await ana();
    const gateway = GATEWAYS[0];
    if (!gateway) throw new Error("no gateway");
    const address = freshAddress(gateway, "push-http");
    const token = await mint(gateway, address);
    let workflowId: string | null = null;
    try {
      const saved = await setSection(
        rpc,
        "workflowRunner",
        { publicUrl: env.publicUrl.replace("https://", "http://") },
        { force: true },
      );
      expect(saved.warnings).toContain(HTTP_PUBLIC_URL_WARNING);
      expect(await overviewWarnings(rpc)).toContain(HTTP_PUBLIC_URL_WARNING);

      const connected = await rpc<{ slug: string | null }>("connections.createCredential", {
        email: address,
        credentials: { provider: gateway.provider, server: gateway.server, token },
        attachToWorkspaceSlug: account.workspaceSlug,
      });
      const { directory } = await rpc<{
        directory: { mailboxes: { id: string; slug: string }[] };
      }>("workflows.list", scope(account));
      const mailboxId = directory.mailboxes.find((m) => m.slug === connected.slug)?.id;
      expect(mailboxId, "the connected mailbox in the workflow directory").toBeTruthy();

      const graph = graphOf(
        [
          node("arrives", "trigger.mail.received", at(0), {
            mailbox: lit(mailboxId),
            folder: lit("inbox"),
          }),
          node("seen", "logic.set", at(1), {
            fields: lit([{ name: "event", value: { kind: "expr", cel: "item" } }]),
          }),
        ],
        [edge("arrives", "seen")],
      );
      const { workflow } = await rpc<{ workflow: { id: string } }>("workflows.create", {
        ...scope(account),
        workflow: { name: uniqueName(), enabled: true, graph },
      });
      workflowId = workflow.id;

      const [source] = await until(
        async () => {
          const { workflows } = sourceErrorsSchema.parse(
            await rpc("workflows.list", scope(account)),
          );
          return workflows.find((w) => w.id === workflow.id)?.sources ?? [];
        },
        (list) => list.length === 1 && list[0]?.error !== null && list[0]?.error !== undefined,
        { timeout: FEED_TIMEOUT, interval: 3_000, what: "the trigger's push registration reason" },
      );
      expect(source).toEqual({
        push: false,
        error:
          "Push registration failed, so this trigger checks for changes and tries again within an hour: The gateway accepts only a public URL that starts with https:// and has no username, password or # part.",
      });
      expect(await overviewWarnings(rpc)).toContainEqual(
        expect.stringMatching(FAILED_REGISTRATION),
      );
    } finally {
      if (workflowId) await rpc("workflows.delete", { ...scope(account), id: workflowId });
      const { mailboxes } = await rpc<{ mailboxes: { mailboxId: string; email: string }[] }>(
        "mailboxes.list",
      );
      const mailbox = mailboxes.find((m) => m.email === address);
      if (mailbox) await rpc("mailboxes.delete", { mailboxId: mailbox.mailboxId });
      await revoke(gateway, address);
    }

    await setSection(rpc, "workflowRunner", { publicUrl: "" });
    const after = await overviewWarnings(rpc);
    expect(after).not.toContain(HTTP_PUBLIC_URL_WARNING);
    expect(after.some((warning) => FAILED_REGISTRATION.test(warning))).toBe(false);
  });
});
