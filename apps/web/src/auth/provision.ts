import "server-only";
import { generateRandomString, verifyPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";

import { recordAuditEvent } from "@/audit";
import { getInstanceConfig } from "@/config/runtime";
import { db } from "@/db";
import { account, passkey, totp, twoFactor, user as userTable } from "@/db/schema";
import { sendAccountHandoverEmail } from "@/services/mailer";

import { TWO_FACTOR_ISSUER } from "./base";
import { isOwnerEmail } from "./owner";
import { getAuth } from "./server";
import { createAccount, emailInUse, refreshHasAnyUser } from "./signup";
import { enrollTwoFactor, totpUri } from "./two-factor";
import { extractTotpSecret } from "./two-factor-code";
import { newBackupCodes, newTotpSecret, openSecret, verifyTotpCode } from "./two-factor/secrets";

export const HANDOVER_LINK_MAX_AGE_SEC = 7 * 24 * 60 * 60;

const RESET_PATH = "/reset-password";

export type ProvisionRefusal = {
  error: string;
  reason: "exists" | "owner" | "not_found" | "credentials" | "no_password";
};

export interface ProvisionedAccount {
  userId: string;
  email: string;
  workspaceSlug: string;
  totpSecret: string;
  totpUri: string;
  backupCodes: string[];
}

export interface HandedOver {
  emailed: boolean;
  link: string | null;
  expiresAt: Date;
}

export async function provisionAccount(opts: {
  email: string;
  name: string;
  password: string;
}): Promise<ProvisionedAccount | ProvisionRefusal> {
  const email = opts.email.trim().toLowerCase();
  if (isOwnerEmail(email)) {
    return {
      error: "The owner account comes only from the setup page",
      reason: "owner",
    };
  }
  const created = await db.transaction(async (tx) => {
    if (await emailInUse(email, tx)) return null;
    return createAccount(tx, { email, name: opts.name, password: opts.password });
  });
  if (!created) return { error: "An account with that email already exists", reason: "exists" };
  await refreshHasAnyUser();

  const secret = newTotpSecret();
  const backupCodes = newBackupCodes();
  await enrollTwoFactor(await getAuth().$context, {
    userId: created.userId,
    secret,
    backupCodes,
  });
  await recordAuditEvent(
    { userId: created.userId, email, via: "cli" },
    { action: "account.created" },
  );
  console.log(`[provision] created ${email} with two-factor authentication`);

  const uri = totpUri(secret, TWO_FACTOR_ISSUER, email);
  return {
    userId: created.userId,
    email,
    workspaceSlug: created.workspaceSlug,
    totpSecret: extractTotpSecret(uri) ?? "",
    totpUri: uri,
    backupCodes,
  };
}

async function credentialsMatch(
  userId: string,
  password: string,
  code: string,
): Promise<"ok" | "no_password" | "wrong"> {
  const [credential] = await db
    .select({ password: account.password })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
    .limit(1);
  if (!credential?.password) return "no_password";
  if (!(await verifyPassword({ hash: credential.password, password }))) return "wrong";

  const [factor] = await db
    .select({ secret: totp.secret, verified: totp.verified })
    .from(totp)
    .where(eq(totp.userId, userId))
    .limit(1);
  if (!factor?.verified) return "wrong";
  const ctx = await getAuth().$context;
  const secret = await openSecret(ctx.secretConfig, factor.secret);
  return (await verifyTotpCode(secret, code.trim())) ? "ok" : "wrong";
}

async function newPasswordLink(userId: string): Promise<{ url: string; expiresAt: Date }> {
  const ctx = await getAuth().$context;
  const token = generateRandomString(32, "a-z", "A-Z", "0-9");
  const expiresAt = new Date(Date.now() + HANDOVER_LINK_MAX_AGE_SEC * 1000);
  await ctx.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt,
  });
  const url = `${ctx.baseURL}/reset-password/${token}?callbackURL=${encodeURIComponent(RESET_PATH)}`;
  return { url, expiresAt };
}

const UNDELIVERED_DRIVERS = new Set(["noop", "log"]);

async function emailLink(to: string, url: string): Promise<boolean> {
  const { driver } = getInstanceConfig().mailer;
  if (driver === "noop") return false;
  try {
    await sendAccountHandoverEmail({ to, url });
    return !UNDELIVERED_DRIVERS.has(driver);
  } catch (err) {
    console.error("[provision] failed to send the handover email", err);
    return false;
  }
}

export async function handOverAccount(opts: {
  email: string;
  password: string;
  code: string;
}): Promise<HandedOver | ProvisionRefusal> {
  const email = opts.email.trim().toLowerCase();
  const [target] = await db
    .select({ id: userTable.id })
    .from(userTable)
    .where(eq(userTable.email, email))
    .limit(1);
  if (!target) return { error: "No account has that email", reason: "not_found" };

  const checked = await credentialsMatch(target.id, opts.password, opts.code);
  if (checked === "no_password") {
    return {
      error: "That account has no password, so it was already handed over",
      reason: "no_password",
    };
  }
  if (checked === "wrong") {
    return { error: "The password or the authenticator code is wrong", reason: "credentials" };
  }

  await db.transaction(async (tx) => {
    await tx.delete(passkey).where(eq(passkey.userId, target.id));
    await tx.delete(totp).where(eq(totp.userId, target.id));
    await tx.delete(twoFactor).where(eq(twoFactor.userId, target.id));
    await tx
      .update(userTable)
      .set({ twoFactorEnabled: false, updatedAt: new Date() })
      .where(eq(userTable.id, target.id));
    await tx
      .update(account)
      .set({ password: null, updatedAt: new Date() })
      .where(and(eq(account.userId, target.id), eq(account.providerId, "credential")));
  });
  const ctx = await getAuth().$context;
  await ctx.internalAdapter.deleteUserSessions(target.id);

  const link = await newPasswordLink(target.id);
  const emailed = await emailLink(email, link.url);
  await recordAuditEvent(
    { userId: target.id, email, via: "cli" },
    { action: "account.handed_over", detail: { emailed } },
  );
  console.log(`[provision] handed over ${email}${emailed ? "" : ", link shown on the server"}`);

  return { emailed, link: emailed ? null : link.url, expiresAt: link.expiresAt };
}
