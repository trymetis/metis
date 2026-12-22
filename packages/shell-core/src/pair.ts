import { normalizeServer } from "./store";

export const PAIR_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const PAIR_CODE_LENGTH = 10;
export const PAIR_PAYLOAD_SCHEME = "metis-pair:";
export const PAIR_PAYLOAD_VERSION = "v1";

const PAIR_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CODE_SEPARATORS = /[\s-]/g;

export type PairInput =
  | { kind: "token"; server: string; token: string }
  | { kind: "code"; code: string };

export function isPairToken(value: unknown): value is string {
  return typeof value === "string" && PAIR_TOKEN_PATTERN.test(value);
}

export function normalizePairCode(input: string): string | null {
  const code = input.replace(CODE_SEPARATORS, "").toUpperCase();
  if (code.length !== PAIR_CODE_LENGTH) return null;

  for (const char of code) {
    if (!PAIR_CODE_ALPHABET.includes(char)) return null;
  }

  return code;
}

export function formatPairCode(code: string): string {
  const half = PAIR_CODE_LENGTH / 2;
  return `${code.slice(0, half)}-${code.slice(half)}`;
}

export function pairPayload(server: string, token: string): string {
  const params = new URLSearchParams({ server, token });
  return `${PAIR_PAYLOAD_SCHEME}${PAIR_PAYLOAD_VERSION}?${params.toString()}`;
}

export function parsePairPayload(text: string): { server: string; token: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith(`${PAIR_PAYLOAD_SCHEME}${PAIR_PAYLOAD_VERSION}?`)) return null;

  const params = new URLSearchParams(
    trimmed.slice(PAIR_PAYLOAD_SCHEME.length + PAIR_PAYLOAD_VERSION.length + 1),
  );
  const rawServer = params.get("server");
  const token = params.get("token");
  if (!rawServer || !isPairToken(token)) return null;

  const server = normalizeServer(rawServer);
  if (!server || server !== rawServer) return null;

  return { server, token };
}

export function parsePairInput(text: string): PairInput | null {
  const payload = parsePairPayload(text);
  if (payload) return { kind: "token", ...payload };

  const code = normalizePairCode(text);
  return code ? { kind: "code", code } : null;
}

export interface PairRequest {
  text: string;
  server?: string;
  confirmedServer?: string;
}

export type PairResult =
  | { ok: true }
  | { ok: false; error: string }
  | { ok: false; confirm: "server" | "switch"; server: string };

export type PairSecret = { token: string } | { code: string };

export type PairPlan =
  | { kind: "error"; error: string }
  | { kind: "confirm"; confirm: "server" | "switch"; server: string }
  | { kind: "redeem"; server: string; secret: PairSecret; switchFrom: string | null };

export const PAIR_INVALID_INPUT = "That isn't a valid code. Check it and try again.";
export const PAIR_SERVER_REQUIRED = "Enter your server's address, for example mail.example.com";

export function planPairing(request: PairRequest, saved: string | null): PairPlan {
  const parsed = parsePairInput(request.text);
  if (!parsed) return { kind: "error", error: PAIR_INVALID_INPUT };

  const server =
    parsed.kind === "token" ? parsed.server : (saved ?? normalizeServer(request.server ?? ""));
  if (!server) return { kind: "error", error: PAIR_SERVER_REQUIRED };

  if (parsed.kind === "token" && server !== saved && request.confirmedServer !== server) {
    return { kind: "confirm", confirm: saved ? "switch" : "server", server };
  }

  return {
    kind: "redeem",
    server,
    secret: parsed.kind === "token" ? { token: parsed.token } : { code: parsed.code },
    switchFrom: saved && saved !== server ? saved : null,
  };
}

function waitText(seconds: number): string {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export function tooManyRequestsMessage(retryAfterSec: number | null): string {
  if (retryAfterSec === null || !Number.isFinite(retryAfterSec) || retryAfterSec <= 0) {
    return "Too many requests. Try again in a minute.";
  }

  return `Too many requests. Try again in ${waitText(Math.ceil(retryAfterSec))}.`;
}
