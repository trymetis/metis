import { z } from "zod";

import { hmacSha256Hex, sameSecret } from "./crypto";
import { FOLDERS } from "./wire";

export const PUSH_TIMESTAMP_HEADER = "Metis-Push-Timestamp";
export const PUSH_SIGNATURE_HEADER = "Metis-Push-Signature";
export const PUSH_TIMEOUT_MS = 5_000;
export const PUSH_WINDOW_SEC = 300;
export const PUSH_URL_MAX_CHARS = 2_048;
export const PUSH_SECRET_MIN_CHARS = 32;
export const PUSH_SECRET_MAX_CHARS = 256;
const CHALLENGE_ANSWER_MAX_CHARS = 256;

export interface PushSubscription {
  url: string;
  secret: string;
  failingSince: string | null;
}

export interface PushStore {
  getPush(address: string): Promise<PushSubscription | null>;
  putPush(address: string, subscription: { url: string; secret: string }): Promise<void>;
  deletePush(address: string): Promise<void>;
  setPushFailing(address: string, since: string | null): Promise<void>;
}

export const pushBodySchema = z.object({
  url: z.string().min(1).max(PUSH_URL_MAX_CHARS),
  secret: z.string().min(PUSH_SECRET_MIN_CHARS).max(PUSH_SECRET_MAX_CHARS),
});

export const pushMessageSchema = z.object({
  type: z.literal("message"),
  address: z.string(),
  folder: z.enum(FOLDERS),
  id: z.string().min(1),
  created_at: z.string(),
  missedSince: z.string().optional(),
});
export type PushMessage = z.infer<typeof pushMessageSchema>;

export const pushChallengeSchema = z.object({
  type: z.literal("challenge"),
  nonce: z.string().min(16).max(128),
});

export const pushEnvelopeSchema = z.discriminatedUnion("type", [
  pushMessageSchema,
  pushChallengeSchema,
]);

export function validPushUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

export function signPush(secret: string, timestamp: string, body: string): Promise<string> {
  return hmacSha256Hex(secret, `${timestamp}.${body}`);
}

export function challengeAnswer(secret: string, nonce: string): Promise<string> {
  return hmacSha256Hex(secret, nonce);
}

export async function verifyPush(opts: {
  secret: string;
  body: string;
  timestamp: string | null;
  signature: string | null;
  nowSec: number;
}): Promise<boolean> {
  const { secret, body, timestamp, signature, nowSec } = opts;
  if (!timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSec - Number(timestamp)) > PUSH_WINDOW_SEC) return false;
  const provided = signature
    .replace(/^sha256=/i, "")
    .trim()
    .toLowerCase();
  return sameSecret(provided, await signPush(secret, timestamp, body));
}

async function post(url: string, secret: string, payload: unknown): Promise<Response> {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  return fetch(url, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    headers: {
      "Content-Type": "application/json",
      [PUSH_TIMESTAMP_HEADER]: timestamp,
      [PUSH_SIGNATURE_HEADER]: `sha256=${await signPush(secret, timestamp, body)}`,
    },
    body,
  });
}

export async function runChallenge(url: string, secret: string): Promise<boolean> {
  const nonce = [...crypto.getRandomValues(new Uint8Array(24))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  try {
    const response = await post(url, secret, { type: "challenge", nonce });
    if (response.status !== 200) {
      await response.body?.cancel();
      return false;
    }
    const answer = (await response.text()).trim().slice(0, CHALLENGE_ANSWER_MAX_CHARS);
    return sameSecret(answer.toLowerCase(), await challengeAnswer(secret, nonce));
  } catch {
    return false;
  }
}

export function pushStoreOf(store: Partial<PushStore>): PushStore | null {
  const { getPush, putPush, deletePush, setPushFailing } = store;
  if (!getPush || !putPush || !deletePush || !setPushFailing) return null;
  return {
    getPush: getPush.bind(store),
    putPush: putPush.bind(store),
    deletePush: deletePush.bind(store),
    setPushFailing: setPushFailing.bind(store),
  };
}

export async function pushMessage(
  store: Partial<PushStore>,
  message: { address: string; folder: PushMessage["folder"]; id: string },
  tag: string,
): Promise<void> {
  const push = pushStoreOf(store);
  if (!push) return;
  try {
    const subscription = await push.getPush(message.address);
    if (!subscription) return;
    const payload: PushMessage = {
      type: "message",
      address: message.address,
      folder: message.folder,
      id: message.id,
      created_at: new Date().toISOString(),
      ...(subscription.failingSince ? { missedSince: subscription.failingSince } : {}),
    };
    let status = 0;
    try {
      const response = await post(subscription.url, subscription.secret, payload);
      status = response.status;
      await response.body?.cancel();
    } catch {
      status = 0;
    }
    if (status === 410) {
      await push.deletePush(message.address);
      return;
    }
    if (status >= 200 && status < 300) {
      if (subscription.failingSince) await push.setPushFailing(message.address, null);
      return;
    }
    if (!subscription.failingSince) {
      await push.setPushFailing(message.address, new Date().toISOString());
    }
  } catch (err) {
    console.error(`[${tag}] push failed`, err);
  }
}
