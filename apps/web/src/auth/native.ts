import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import {
  isPairToken,
  normalizePairCode,
  PAIR_CODE_ALPHABET,
  PAIR_CODE_LENGTH,
} from "@metis/shell-core/pair";
import type { BetterAuthPlugin, GenericEndpointContext, User } from "better-auth";
import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

import { isRecord } from "@/lib/guards";

import { isNativeChallenge, isNativeToken } from "./native-link";
import { sanitizeCallbackPath } from "./two-factor-callback";
import { describeUserAgent } from "./user-agent";

const LOGIN_CODE_TTL_MS = 60 * 1000;
const CONNECT_TICKET_TTL_MS = 2 * 60 * 1000;
const PAIRING_TTL_MS = 60 * 1000;
const PAIRED_TTL_MS = 2 * 60 * 1000;
const PAIRING_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const CONNECT_START_PREFIX = "/api/connections/start/";

export const NATIVE_TICKET_PARAM = "nativeTicket";

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

function newToken(): string {
  return randomBytes(32).toString("base64url");
}

function sameDigest(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function loginCodeIdentifier(code: string): string {
  return `native-login:${sha256(code)}`;
}

export function connectTicketIdentifier(ticket: string): string {
  return `native-connect:${sha256(ticket)}`;
}

export function parseConnectTicket(raw: string): { userId: string; pathname: string } | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.userId !== "string") return null;
    if (typeof parsed.pathname !== "string") return null;
    return { userId: parsed.userId, pathname: parsed.pathname };
  } catch {
    return null;
  }
}

function hasTwoFactor(user: User): boolean {
  return "twoFactorEnabled" in user && user.twoFactorEnabled === true;
}

function pairingIdentifier(pairingId: string): string {
  return `native-pair:${pairingId}`;
}

function pairTokenIdentifier(digest: string): string {
  return `native-pair-token:${digest}`;
}

function pairCodeIdentifier(digest: string): string {
  return `native-pair-code:${digest}`;
}

function pairedIdentifier(pairingId: string): string {
  return `native-paired:${pairingId}`;
}

function userPairingIdentifier(userId: string): string {
  return `native-pair-user:${userId}`;
}

function newPairCode(): string {
  const bytes = randomBytes(PAIR_CODE_LENGTH);
  let code = "";
  for (const byte of bytes) code += PAIR_CODE_ALPHABET[byte % PAIR_CODE_ALPHABET.length];
  return code;
}

const pairingSchema = z.object({
  userId: z.string(),
  creatorSessionId: z.string(),
  tokenDigest: z.string(),
  codeDigest: z.string(),
});
type Pairing = z.infer<typeof pairingSchema>;

const pairSecretSchema = z.object({ pairingId: z.string() });

const pairedSchema = z.object({
  creatorSessionId: z.string(),
  sessionId: z.string(),
  device: z.string(),
});

function parseJson<T>(schema: z.ZodType<T>, raw: string): T | null {
  try {
    return schema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

async function readPairing(
  ctx: GenericEndpointContext,
  pairingId: string,
): Promise<Pairing | null> {
  const row = await ctx.context.internalAdapter.findVerificationValue(pairingIdentifier(pairingId));
  if (!row || row.expiresAt < new Date()) return null;
  return parseJson(pairingSchema, row.value);
}

async function deletePairing(ctx: GenericEndpointContext, pairingId: string, pairing: Pairing) {
  const adapter = ctx.context.internalAdapter;
  await Promise.all([
    adapter.deleteVerificationByIdentifier(pairingIdentifier(pairingId)),
    adapter.deleteVerificationByIdentifier(pairTokenIdentifier(pairing.tokenDigest)),
    adapter.deleteVerificationByIdentifier(pairCodeIdentifier(pairing.codeDigest)),
  ]);
}

async function dropUserPairing(ctx: GenericEndpointContext, userId: string) {
  const adapter = ctx.context.internalAdapter;
  const row = await adapter.findVerificationValue(userPairingIdentifier(userId));
  await adapter.deleteVerificationByIdentifier(userPairingIdentifier(userId));

  const previous = row ? parseJson(pairSecretSchema, row.value) : null;
  if (!previous) return;

  const pairing = await readPairing(ctx, previous.pairingId);
  if (pairing) await deletePairing(ctx, previous.pairingId, pairing);
}

export interface LinkedDevice {
  userId: string;
  sessionId: string;
  device: string;
  headers: Headers | undefined;
}

export interface NativeOptions {
  onDeviceLinked: (linked: LinkedDevice) => Promise<void>;
}

function parseLoginCode(raw: string): { userId: string; challenge: string } | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.userId !== "string") return null;
    if (!isNativeChallenge(parsed.challenge)) return null;
    return { userId: parsed.userId, challenge: parsed.challenge };
  } catch {
    return null;
  }
}

export const native = (options: NativeOptions) =>
  ({
    id: "metis-native",
    endpoints: {
      createNativeLoginCode: createAuthEndpoint(
        "/native/code",
        {
          method: "POST",
          use: [sessionMiddleware],
          body: z.object({ challenge: z.string() }),
        },
        async (ctx) => {
          if (!isNativeChallenge(ctx.body.challenge)) {
            throw ctx.error("BAD_REQUEST", { message: "Invalid challenge" });
          }
          if (!hasTwoFactor(ctx.context.session.user)) {
            throw ctx.error("FORBIDDEN", {
              message: "Set up two-factor authentication first.",
            });
          }
          const code = newToken();
          await ctx.context.internalAdapter.createVerificationValue({
            identifier: loginCodeIdentifier(code),
            value: JSON.stringify({
              userId: ctx.context.session.user.id,
              challenge: ctx.body.challenge,
            }),
            expiresAt: new Date(Date.now() + LOGIN_CODE_TTL_MS),
          });
          return ctx.json({ code });
        },
      ),
      exchangeNativeLoginCode: createAuthEndpoint(
        "/native/exchange",
        {
          method: "POST",
          body: z.object({ code: z.string(), verifier: z.string() }),
        },
        async (ctx) => {
          const { code, verifier } = ctx.body;
          if (!isNativeToken(code) || !isNativeToken(verifier)) {
            throw ctx.error("BAD_REQUEST", { message: "Invalid code" });
          }
          const row = await ctx.context.internalAdapter.consumeVerificationValue(
            loginCodeIdentifier(code),
          );
          const grant = row ? parseLoginCode(row.value) : null;
          if (!grant || !sameDigest(sha256(verifier), grant.challenge)) {
            throw ctx.error("BAD_REQUEST", { message: "Invalid code" });
          }
          const user = await ctx.context.internalAdapter.findUserById(grant.userId);
          if (!user) {
            throw ctx.error("BAD_REQUEST", { message: "Invalid code" });
          }
          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true });
        },
      ),
      createNativeConnectTicket: createAuthEndpoint(
        "/native/connect-ticket",
        {
          method: "POST",
          use: [sessionMiddleware],
          body: z.object({ path: z.string() }),
        },
        async (ctx) => {
          const path = sanitizeCallbackPath(ctx.body.path);
          if (!path?.startsWith(CONNECT_START_PREFIX)) {
            throw ctx.error("BAD_REQUEST", { message: "Invalid path" });
          }
          if (!hasTwoFactor(ctx.context.session.user)) {
            throw ctx.error("FORBIDDEN", {
              message: "Set up two-factor authentication first.",
            });
          }
          const url = new URL(path, ctx.context.baseURL);
          url.searchParams.delete(NATIVE_TICKET_PARAM);
          const ticket = newToken();
          await ctx.context.internalAdapter.createVerificationValue({
            identifier: connectTicketIdentifier(ticket),
            value: JSON.stringify({
              userId: ctx.context.session.user.id,
              pathname: url.pathname,
            }),
            expiresAt: new Date(Date.now() + CONNECT_TICKET_TTL_MS),
          });
          url.searchParams.set(NATIVE_TICKET_PARAM, ticket);
          return ctx.json({ url: url.toString() });
        },
      ),
      createNativePairing: createAuthEndpoint(
        "/native/pair",
        {
          method: "POST",
          use: [sessionMiddleware],
        },
        async (ctx) => {
          const { user, session } = ctx.context.session;
          if (!hasTwoFactor(user)) {
            throw ctx.error("FORBIDDEN", {
              message: "Set up two-factor authentication first.",
            });
          }

          await dropUserPairing(ctx, user.id);

          const pairingId = randomBytes(16).toString("base64url");
          const token = newToken();
          const code = newPairCode();
          const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
          const pairing: Pairing = {
            userId: user.id,
            creatorSessionId: session.id,
            tokenDigest: sha256(token),
            codeDigest: sha256(code),
          };

          const adapter = ctx.context.internalAdapter;
          const secret = JSON.stringify({ pairingId });

          await adapter.createVerificationValue({
            identifier: pairingIdentifier(pairingId),
            value: JSON.stringify(pairing),
            expiresAt,
          });

          await adapter.createVerificationValue({
            identifier: pairTokenIdentifier(pairing.tokenDigest),
            value: secret,
            expiresAt,
          });

          await adapter.createVerificationValue({
            identifier: pairCodeIdentifier(pairing.codeDigest),
            value: secret,
            expiresAt,
          });

          await adapter.createVerificationValue({
            identifier: userPairingIdentifier(user.id),
            value: secret,
            expiresAt,
          });

          return ctx.json({
            pairingId,
            token,
            code,
            server: new URL(ctx.context.baseURL).origin,
            expiresAt: expiresAt.toISOString(),
          });
        },
      ),
      redeemNativePairing: createAuthEndpoint(
        "/native/pair/redeem",
        {
          method: "POST",
          body: z.object({ token: z.string().optional(), code: z.string().optional() }),
        },
        async (ctx) => {
          const invalid = () =>
            ctx.error("BAD_REQUEST", { message: "That code isn't valid or has expired." });

          const { token } = ctx.body;
          const code = ctx.body.code === undefined ? null : normalizePairCode(ctx.body.code);
          const identifier = isPairToken(token)
            ? pairTokenIdentifier(sha256(token))
            : code
              ? pairCodeIdentifier(sha256(code))
              : null;
          if (!identifier) throw invalid();

          const adapter = ctx.context.internalAdapter;
          const secretRow = await adapter.consumeVerificationValue(identifier);
          const secret = secretRow ? parseJson(pairSecretSchema, secretRow.value) : null;
          if (!secret) throw invalid();

          const pairingRow = await adapter.consumeVerificationValue(
            pairingIdentifier(secret.pairingId),
          );
          const pairing = pairingRow ? parseJson(pairingSchema, pairingRow.value) : null;
          if (!pairing) throw invalid();

          await Promise.all([
            adapter.deleteVerificationByIdentifier(pairTokenIdentifier(pairing.tokenDigest)),
            adapter.deleteVerificationByIdentifier(pairCodeIdentifier(pairing.codeDigest)),
            adapter.deleteVerificationByIdentifier(userPairingIdentifier(pairing.userId)),
          ]);

          const user = await adapter.findUserById(pairing.userId);
          if (!user) throw invalid();

          const session = await adapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });

          const device = describeUserAgent(ctx.headers?.get("user-agent") ?? null);
          await adapter.createVerificationValue({
            identifier: pairedIdentifier(secret.pairingId),
            value: JSON.stringify({
              creatorSessionId: pairing.creatorSessionId,
              sessionId: session.id,
              device,
            }),
            expiresAt: new Date(Date.now() + PAIRED_TTL_MS),
          });

          await options.onDeviceLinked({
            userId: user.id,
            sessionId: session.id,
            device,
            headers: ctx.headers,
          });

          return ctx.json({ ok: true });
        },
      ),
      nativePairingStatus: createAuthEndpoint(
        "/native/pair/status",
        {
          method: "GET",
          use: [sessionMiddleware],
          query: z.object({ pairingId: z.string() }),
        },
        async (ctx) => {
          const { pairingId } = ctx.query;
          const sessionId = ctx.context.session.session.id;
          if (!PAIRING_ID_PATTERN.test(pairingId)) return ctx.json({ state: "expired" as const });

          const adapter = ctx.context.internalAdapter;
          const pairedRow = await adapter.findVerificationValue(pairedIdentifier(pairingId));
          const paired =
            pairedRow && pairedRow.expiresAt >= new Date()
              ? parseJson(pairedSchema, pairedRow.value)
              : null;

          if (paired?.creatorSessionId === sessionId) {
            return ctx.json({
              state: "linked" as const,
              device: paired.device,
              sessionId: paired.sessionId,
            });
          }

          const pairing = await readPairing(ctx, pairingId);
          if (pairing?.creatorSessionId === sessionId) {
            return ctx.json({ state: "pending" as const });
          }

          return ctx.json({ state: "expired" as const });
        },
      ),
      cancelNativePairing: createAuthEndpoint(
        "/native/pair/cancel",
        {
          method: "POST",
          use: [sessionMiddleware],
          body: z.object({ pairingId: z.string() }),
        },
        async (ctx) => {
          const { pairingId } = ctx.body;
          if (!PAIRING_ID_PATTERN.test(pairingId)) return ctx.json({ ok: true });

          const pairing = await readPairing(ctx, pairingId);
          if (pairing?.creatorSessionId === ctx.context.session.session.id) {
            await deletePairing(ctx, pairingId, pairing);
            await ctx.context.internalAdapter.deleteVerificationByIdentifier(
              userPairingIdentifier(pairing.userId),
            );
          }

          return ctx.json({ ok: true });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;
