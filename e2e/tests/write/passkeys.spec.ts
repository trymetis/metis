import { consoleMailHitsSchema } from "@metis/e2e/lib/console-mail";
import type { BrowserContext, CDPSession, Locator, Page } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { z } from "zod";

import { withTotp } from "../../clients/totp";
import { enterCode } from "../auth";
import { expect, rpcFor, test } from "../fixtures";
import { APP, HARNESS, SIGNED_OUT } from "../harness";
import { beginAuthorization, clientIdFor, finishAuthorization } from "../mcp";
import { inviteToSignUp, signUpByInvite } from "../second-user";

const PASSKEY_NAME = "Passkey";
const SECOND_PASSKEY = "Work laptop";
const RENAMED_PASSKEY = "Travel key";
const BACKUP_CODE = /^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/;
const MAGIC_LINK = /https?:\/\/[^\s"'<>()[\]]+\/magic-link\/verify\?[^\s"'<>()[\]]+/;
const MAGIC_LINK_SUBJECT = "Sign in to Metis Suite";
const MAIL_TIMEOUT_MS = 30_000;
const MAIL_POLL_MS = 500;
const TWO_FACTOR_WINDOW_MS = 11_000;

interface VirtualAuthenticator {
  cdp: CDPSession;
  authenticatorId: string;
}

async function addVirtualAuthenticator(
  context: BrowserContext,
  page: Page,
): Promise<VirtualAuthenticator> {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, authenticatorId };
}

async function replaceVirtualAuthenticator(
  context: BrowserContext,
  page: Page,
  current: VirtualAuthenticator,
): Promise<VirtualAuthenticator> {
  await current.cdp.send("WebAuthn.removeVirtualAuthenticator", {
    authenticatorId: current.authenticatorId,
  });
  await current.cdp.detach();
  return addVirtualAuthenticator(context, page);
}

async function magicLinkFor(email: string, since: number): Promise<string> {
  const deadline = Date.now() + MAIL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const res = await fetch(`${HARNESS}/console-mail-hits`);
    const link = consoleMailHitsSchema
      .parse(await res.json())
      .filter(
        (hit) =>
          hit.to === email && hit.subject === MAGIC_LINK_SUBJECT && Date.parse(hit.at) >= since,
      )
      .map((hit) => MAGIC_LINK.exec(hit.text)?.[0])
      .findLast((found) => found !== undefined);
    if (link) return link;
    await new Promise((done) => setTimeout(done, MAIL_POLL_MS));
  }
  throw new Error(`no sign-in link reached the console endpoint for ${email}`);
}

async function confirmWithPasskey(scope: Locator): Promise<void> {
  const confirmed = scope.getByText("Passkey confirmed");
  await expect(async () => {
    if (!(await confirmed.isVisible())) {
      await scope.getByRole("button", { name: "Use your passkey", exact: true }).click();
    }
    await expect(confirmed).toBeVisible({ timeout: 3_000 });
  }).toPass({ intervals: [TWO_FACTOR_WINDOW_MS], timeout: 60_000 });
}

const ES256 = -7;
const EDDSA = -8;
const RS256 = -257;

const enrollmentSchema = z
  .object({ options: z.object({ pubKeyCredParams: z.array(z.unknown()) }).passthrough() })
  .passthrough();

async function createNextPasskeyWith(page: Page, alg: number): Promise<void> {
  await page.route(
    "**/api/auth/two-factor/enroll",
    async (route) => {
      const response = await route.fetch();
      const body = enrollmentSchema.parse(await response.json());
      body.options.pubKeyCredParams = [{ type: "public-key", alg }];
      await route.fulfill({ response, json: body });
    },
    { times: 1 },
  );
}

function section(page: Page, heading: string) {
  return page
    .getByRole("main")
    .locator("section")
    .filter({ has: page.getByRole("heading", { level: 2, name: heading }) });
}

export default function passkeySpecs() {
  test("a member sets up two-factor with a passkey, signs in with it, adds a second passkey and an authenticator, and confirms with each", async ({
    browser,
    rpc,
  }) => {
    const id = Date.now().toString(36);
    const user = {
      name: `Pat Passkey ${id}`,
      email: `pat-${id}@demo.trymetis.email`,
      password: `pat-passkey-password-${id}`,
    };
    const newPassword = `${user.password}-changed`;
    const context = await browser.newContext({
      baseURL: APP,
      storageState: SIGNED_OUT,
      timezoneId: "UTC",
    });
    const page = await context.newPage();
    try {
      let authenticatorDevice = await addVirtualAuthenticator(context, page);
      await signUpByInvite(page, await inviteToSignUp(rpc, user.email), user);
      const main = page.getByRole("main");
      let backupCodes: string[] = [];

      await test.step("setup starts with an ES256 passkey, as phones and password managers make, and shows backup codes", async () => {
        await createNextPasskeyWith(page, ES256);
        await main.getByPlaceholder("Your password").fill(user.password);
        await main.getByRole("button", { name: "Set up a passkey instead", exact: true }).click();
        await expect(main.getByText("Save these backup codes")).toBeVisible();
        await expect(page).toHaveURL(/\/2fa\/setup/);
        backupCodes = (await main.getByRole("listitem").allInnerTexts())
          .map((code) => code.trim())
          .filter((code) => BACKUP_CODE.test(code));
        expect(backupCodes.length).toBeGreaterThan(0);
        await main.getByRole("button", { name: "I've saved my backup codes, continue" }).click();
        await page.waitForURL((url) => !url.pathname.startsWith("/2fa"));
      });

      await test.step("signing in again finishes with the passkey", async () => {
        await context.clearCookies();
        await page.goto("/");
        await main.getByRole("textbox", { name: "Email address" }).fill(user.email);
        await main.getByRole("textbox", { name: "Password" }).fill(user.password);
        await main.getByRole("button", { name: "Sign in", exact: true }).click();
        await page.waitForURL(/\/2fa\/verify/);
        await expect(main.getByText("Use the passkey you added to this account.")).toBeVisible();
        await expect(
          main.getByRole("button", { name: "Use your authenticator instead", exact: true }),
        ).toHaveCount(0);
        await main.getByRole("button", { name: "Use your passkey", exact: true }).click();
        await page.waitForURL(/\/w\//);
      });

      await test.step("a sign-in link from email also finishes with the passkey", async () => {
        await context.clearCookies();
        await page.goto("/");
        await main.getByRole("textbox", { name: "Email address" }).fill(user.email);
        const since = Date.now() - 1_000;
        await main.getByRole("button", { name: "Email me a sign-in link", exact: true }).click();
        await expect(
          main.getByRole("heading", { level: 2, name: "Check your email" }),
        ).toBeVisible();
        await page.goto(await magicLinkFor(user.email, since));
        await page.waitForURL(/\/2fa\/verify/);
        await main.getByRole("button", { name: "Use your passkey", exact: true }).click();
        await page.waitForURL(/\/w\//);
      });

      const patRpc = rpcFor(context.request);

      await test.step("deleting a workspace is confirmed with the passkey", async () => {
        const name = `Pat workspace ${id}`;
        const { slug } = await patRpc<{ slug: string }>("workspaces.create", { name });
        await page.goto(`/w/${slug}/settings/general`);
        await main.getByPlaceholder(`Type “${name}” to confirm`).fill(name);
        await main.getByRole("button", { name: "Delete workspace", exact: true }).click();
        const dialog = page.getByRole("alertdialog", { name: `Delete “${name}”?` });
        await confirmWithPasskey(dialog);
        await dialog.getByRole("button", { name: "Delete workspace", exact: true }).click();
        await page.waitForURL((url) => !url.pathname.startsWith(`/w/${slug}`));
        const { workspaces } = await patRpc<{ workspaces: { slug: string }[] }>("workspaces.list");
        expect(workspaces.map((w) => w.slug)).not.toContain(slug);
      });

      await test.step("an MCP client is approved on the consent page with the passkey", async () => {
        const clientId = clientIdFor(`pat-passkey-${id}`);
        const start = await beginAuthorization(clientId);
        try {
          await page.goto(start.authorizationUrl.toString());
          await confirmWithPasskey(main);
          await main.getByRole("button", { name: "Approve", exact: true }).click();
          const tokens = await finishAuthorization(clientId, start);
          expect(tokens.access_token).toBeTruthy();
        } finally {
          await patRpc("mcp.deleteClient", { clientId }).catch(() => undefined);
        }
      });

      await test.step("an invite with an instance role is sent from the dashboard with the passkey", async () => {
        const { users } = await rpc<{ users: { id: string; email: string }[] }>(
          "dashboard.users.list",
          {},
        );
        const userId = users.find((u) => u.email === user.email)?.id;
        expect(userId, "Pat in the dashboard's user list").toBeDefined();
        const invitee = `pat-invite-${id}@discard.demo.trymetis.email`;
        await withTotp((code) => rpc("dashboard.users.setRole", { userId, role: "admin", code }));
        try {
          await page.goto("/dashboard/accounts/invites");
          await main.getByRole("textbox", { name: "Invite email" }).fill(invitee);
          await main.getByRole("combobox", { name: "Instance role", exact: true }).click();
          await page.getByRole("option", { name: "Observer", exact: true }).click();
          await main.getByRole("button", { name: "Invite", exact: true }).click();
          const dialog = page.getByRole("alertdialog", { name: "Send invite" });
          await confirmWithPasskey(dialog);
          await dialog.getByRole("button", { name: "Send invite", exact: true }).click();
          await expect(dialog).toBeHidden();
          await expect(
            page
              .getByRole("region", { name: /^Notifications/ })
              .getByText(`Invite sent to ${invitee}`),
          ).toBeVisible();
        } finally {
          const { invites } = await rpc<{ invites: { id: string; email: string }[] }>(
            "dashboard.invites.list",
            {},
          );
          const sent = invites.find((i) => i.email === invitee);
          if (sent) await rpc("dashboard.invites.revoke", { inviteId: sent.id });
          await withTotp((code) => rpc("dashboard.users.setRole", { userId, role: "user", code }));
        }
      });

      let secret = "";
      const totp = () => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate();
      const askFirst = section(page, "Ask me first with").getByRole("combobox", {
        name: "Ask me first with",
      });

      await test.step("an authenticator app is added after confirming with the account password", async () => {
        await page.goto("/settings/security");
        const authenticator = section(page, "Authenticator app");
        await authenticator
          .getByRole("button", { name: "Set up an authenticator", exact: true })
          .click();
        const confirm = page.getByRole("alertdialog", { name: "Set up an authenticator app" });
        await expect(confirm.getByRole("button", { name: "Use your passkey" })).toHaveCount(0);
        await confirm.getByRole("textbox", { name: "Account password" }).fill(user.password);
        await confirm.getByRole("button", { name: "Continue", exact: true }).click();
        const scan = page.getByRole("dialog", { name: "Scan the QR code" });
        await scan.getByText("Can't scan? Show manual key").click();
        secret = (await scan.getByRole("code").innerText()).replace(/\s+/g, "");
        await enterCode(page, totp());
        await scan.getByRole("button", { name: "Verify and add", exact: true }).click();
        await expect(scan).toBeHidden();
        await expect(
          authenticator.getByRole("button", { name: "Remove authenticator", exact: true }),
        ).toBeVisible();
        await expect(askFirst).toContainText("Passkey");
      });

      await test.step("a password change is confirmed with the passkey", async () => {
        const change = section(page, "Change password");
        await change.getByRole("textbox", { name: "Current password" }).fill(user.password);
        await change.getByRole("textbox", { name: "New password" }).fill(newPassword);
        await change.getByRole("button", { name: "Change password", exact: true }).click();
        const confirm = page.getByRole("dialog", { name: "Confirm password change" });
        await confirmWithPasskey(confirm);
        await confirm.getByRole("button", { name: "Verify", exact: true }).click();
        await expect(confirm).toBeHidden();
        await expect(
          change.getByText("Password changed. Other sessions were signed out."),
        ).toBeVisible();
      });

      await test.step("asking first with the authenticator app opens confirmations on the code", async () => {
        const passkeys = section(page, "Passkeys");
        const dialog = page.getByRole("alertdialog", { name: `Remove ${PASSKEY_NAME}?` });
        const code = dialog.locator('input[autocomplete="one-time-code"]');

        await passkeys.getByRole("button", { name: `Remove ${PASSKEY_NAME}`, exact: true }).click();
        await expect(
          dialog.getByRole("button", { name: "Use your passkey", exact: true }),
        ).toBeVisible();
        await expect(code).toHaveCount(0);
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(dialog).toBeHidden();

        await askFirst.click();
        await page.getByRole("option", { name: "Authenticator app", exact: true }).click();
        await expect(askFirst).toContainText("Authenticator app");
        await page.reload();
        await expect(askFirst).toContainText("Authenticator app");

        await passkeys.getByRole("button", { name: `Remove ${PASSKEY_NAME}`, exact: true }).click();
        await expect(code).toBeVisible();
        await expect(
          dialog.getByRole("button", { name: "Use a passkey instead", exact: true }),
        ).toBeVisible();
        await expect(
          dialog.getByRole("button", { name: "Use your passkey", exact: true }),
        ).toHaveCount(0);
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(dialog).toBeHidden();
      });

      await test.step("a second passkey, made with EdDSA, is added from the Passkeys card with the account password", async () => {
        authenticatorDevice = await replaceVirtualAuthenticator(context, page, authenticatorDevice);
        await createNextPasskeyWith(page, EDDSA);
        const passkeys = section(page, "Passkeys");
        await passkeys.getByRole("button", { name: "Add a passkey", exact: true }).click();
        const dialog = page.getByRole("alertdialog", { name: "Add a passkey" });
        await expect(dialog.getByRole("button", { name: "Use your passkey" })).toHaveCount(0);
        await dialog.getByRole("textbox", { name: "Passkey name" }).fill(SECOND_PASSKEY);
        const password = dialog.getByRole("textbox", { name: "Account password" });
        await password.fill(newPassword);
        await password.press("Enter");
        await expect(dialog).toBeHidden();
        await expect(
          passkeys.getByRole("list", { name: "Passkeys" }).getByRole("listitem"),
        ).toHaveCount(2);
        await expect(passkeys.getByText(SECOND_PASSKEY, { exact: true })).toBeVisible();
      });

      await test.step("the second passkey is renamed", async () => {
        const passkeys = section(page, "Passkeys");
        await passkeys
          .getByRole("button", { name: `Rename ${SECOND_PASSKEY}`, exact: true })
          .click();
        const dialog = page.getByRole("dialog", { name: "Rename passkey" });
        const name = dialog.getByRole("textbox", { name: "Passkey name" });
        await expect(name).toHaveValue(SECOND_PASSKEY);
        await name.fill(RENAMED_PASSKEY);
        await dialog.getByRole("button", { name: "Save", exact: true }).click();
        await expect(dialog).toBeHidden();
        await expect(passkeys.getByText(RENAMED_PASSKEY, { exact: true })).toBeVisible();
        await expect(passkeys.getByText(SECOND_PASSKEY, { exact: true })).toHaveCount(0);
      });

      await test.step("the first passkey is removed with a backup code, and the spent code is refused and cleared after that", async () => {
        const passkeys = section(page, "Passkeys");
        await passkeys.getByRole("button", { name: `Remove ${PASSKEY_NAME}`, exact: true }).click();
        const dialog = page.getByRole("alertdialog", { name: `Remove ${PASSKEY_NAME}?` });
        await dialog
          .getByRole("button", { name: "Use a backup code instead", exact: true })
          .click();
        await dialog.getByRole("textbox", { name: "Backup code" }).fill(backupCodes[0] ?? "");
        await dialog.getByRole("button", { name: "Remove passkey", exact: true }).click();
        await expect(dialog).toBeHidden();
        const left = passkeys.getByRole("list", { name: "Passkeys" }).getByRole("listitem");
        await expect(left).toHaveCount(1);
        await expect(left).toContainText(RENAMED_PASSKEY);
        await expect(askFirst).toBeVisible();

        await passkeys
          .getByRole("button", { name: `Remove ${RENAMED_PASSKEY}`, exact: true })
          .click();
        const again = page.getByRole("alertdialog", { name: `Remove ${RENAMED_PASSKEY}?` });
        await again.getByRole("button", { name: "Use a backup code instead", exact: true }).click();
        const backup = again.getByRole("textbox", { name: "Backup code" });
        await backup.fill(backupCodes[0] ?? "");
        await expect(backup).toHaveValue(backupCodes[0] ?? "");
        await again.getByRole("button", { name: "Remove passkey", exact: true }).click();
        await expect(backup).toHaveValue("");
        await expect(again).toBeVisible();
        await again.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(again).toBeHidden();
        await expect(left).toHaveCount(1);
      });

      await test.step("the authenticator is removed with the remaining passkey; that passkey can't follow", async () => {
        const authenticator = section(page, "Authenticator app");
        await authenticator
          .getByRole("button", { name: "Remove authenticator", exact: true })
          .click();
        const dialog = page.getByRole("alertdialog", { name: "Remove your authenticator app?" });
        await dialog.getByRole("button", { name: "Use a passkey instead", exact: true }).click();
        await confirmWithPasskey(dialog);
        await dialog.getByRole("button", { name: "Remove authenticator", exact: true }).click();
        await expect(dialog).toBeHidden();
        await expect(
          authenticator.getByRole("button", { name: "Set up an authenticator", exact: true }),
        ).toBeVisible();
        await expect(section(page, "Ask me first with")).toHaveCount(0);
        const passkeys = section(page, "Passkeys");
        await expect(
          passkeys.getByRole("button", { name: `Remove ${RENAMED_PASSKEY}`, exact: true }),
        ).toBeDisabled();
        await expect(
          passkeys.getByText(
            "Add an authenticator app or another passkey first. You need at least one way to confirm it’s you.",
          ),
        ).toBeVisible();
      });

      await test.step("security activity lists each change", async () => {
        await page.reload();
        const events = page.getByRole("list", { name: "Audit events" }).getByRole("listitem");
        for (const sentence of [
          `added the passkey “${PASSKEY_NAME}”`,
          "added an authenticator app",
          `added the passkey “${SECOND_PASSKEY}”`,
          `removed the passkey “${PASSKEY_NAME}”`,
          "removed their authenticator app",
        ]) {
          await expect(events.filter({ hasText: sentence }).first()).toBeVisible();
        }
      });

      await test.step("turning two-factor off with the passkey sends the member back to setup", async () => {
        const disable = section(page, "Disable two-factor authentication");
        await disable.getByRole("textbox", { name: "Account password" }).fill(newPassword);
        await disable.getByRole("button", { name: "Disable 2FA", exact: true }).click();
        const turnOff = page.getByRole("alertdialog", { name: "Disable two-factor auth?" });
        await confirmWithPasskey(turnOff);
        await turnOff.getByRole("button", { name: "Disable 2FA", exact: true }).click();
        await page.waitForURL(/\/2fa\/setup/);
      });

      await test.step("two-factor is set up again with an RS256 passkey, and the account is deleted with it", async () => {
        await createNextPasskeyWith(page, RS256);
        await main.getByPlaceholder("Your password").fill(newPassword);
        await main.getByRole("button", { name: "Set up a passkey instead", exact: true }).click();
        await expect(main.getByText("Save these backup codes")).toBeVisible();
        await main.getByRole("button", { name: "I've saved my backup codes, continue" }).click();
        await page.waitForURL((url) => !url.pathname.startsWith("/2fa"));

        await page.goto("/settings/security");
        const remove = section(page, "Delete account");
        await remove
          .getByRole("textbox", { name: `Type “${user.email}” to confirm` })
          .fill(user.email);
        await remove.getByRole("button", { name: "Delete account", exact: true }).click();
        await page
          .getByRole("alertdialog", { name: "Delete your account?" })
          .getByRole("button", { name: "Continue", exact: true })
          .click();
        const confirm = page.getByRole("alertdialog", { name: "Confirm it’s you" });
        await confirmWithPasskey(confirm);
        await confirm.getByRole("button", { name: "Delete account", exact: true }).click();
        await page.waitForURL(`${APP}/`);
      });

      await test.step("the instance audit log records the authenticator removal, two-factor turned off and the deleted account", async () => {
        const { events } = await rpc<{ events: { action: string; actorEmail: string }[] }>(
          "dashboard.audit",
          { q: user.email },
        );
        for (const action of ["authenticator.removed", "two_factor.disabled", "account.deleted"]) {
          expect(events).toContainEqual(
            expect.objectContaining({ action, actorEmail: user.email }),
          );
        }
      });
    } finally {
      await context.close();
    }
  });
}
