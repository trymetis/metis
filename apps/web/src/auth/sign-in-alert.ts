import "server-only";
import { eq } from "drizzle-orm";

import { config } from "@/config";
import { db } from "@/db";
import { userPrefs } from "@/db/schema";
import { type TimeFormat, usesTwelveHour } from "@/lib/time-format";
import { sendSignInAlertEmail } from "@/services/mailer";

import type { CompletedSignIn, SignInMethod } from "./sign-in-notifier";
import { describeUserAgent } from "./user-agent";

const METHOD_LABELS: Record<SignInMethod, string> = {
  password: "Password",
  "magic-link": "Email sign-in link",
  totp: "Authenticator code",
  "backup-code": "Backup code",
  passkey: "Passkey",
  "native-app": "Desktop or mobile app, from a signed-in browser",
  "device-link": "Desktop or mobile app, added from another signed-in device",
};

async function alertPrefs(userId: string): Promise<{ on: boolean; timeFormat: TimeFormat }> {
  const [row] = await db
    .select({ on: userPrefs.signInAlerts, timeFormat: userPrefs.timeFormat })
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId))
    .limit(1);
  return { on: row?.on ?? true, timeFormat: row?.timeFormat ?? "auto" };
}

function alertTime(at: Date, timeFormat: TimeFormat): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
    hour12: usesTwelveHour(timeFormat, "en-GB"),
  }).format(at);
}

export async function sendSignInAlert(signIn: CompletedSignIn): Promise<void> {
  try {
    const prefs = await alertPrefs(signIn.userId);
    if (!prefs.on) return;
    await sendSignInAlertEmail({
      to: signIn.email,
      url: new URL("/settings/account", config.auth.url).toString(),
      when: `${alertTime(signIn.at, prefs.timeFormat)} UTC`,
      device: describeUserAgent(signIn.userAgent),
      ipAddress: signIn.ipAddress || "Unknown",
      method: METHOD_LABELS[signIn.method],
    });
  } catch (err) {
    console.error("[auth] failed to send sign-in alert", err);
  }
}
