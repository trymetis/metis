import { describe, expect, test } from "vitest";
import { z } from "zod";

import { APP, harness } from "../../clients/harness";
import { rpcWithCookie } from "../../clients/rpc";
import { ana } from "../support/session";

const RETRY_FALLBACK_SEC = 60;
const APP_USER_AGENT = "Mozilla/5.0 (Linux; Android 15) MetisSuite/0.1.1";

const pairingSchema = z.object({
  pairingId: z.string(),
  token: z.string(),
  code: z.string(),
  server: z.string(),
  expiresAt: z.string(),
});
type Pairing = z.infer<typeof pairingSchema>;

const statusSchema = z.object({
  state: z.enum(["pending", "linked", "expired"]),
  device: z.string().optional(),
  sessionId: z.string().optional(),
});

async function auth(
  path: string,
  init: {
    method?: "GET" | "POST";
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const send = () =>
    fetch(`${APP}/api/auth${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        origin: APP,
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  let res = await send();
  while (res.status === 429) {
    const wait = Number(res.headers.get("x-retry-after") ?? RETRY_FALLBACK_SEC);
    await new Promise((done) => setTimeout(done, (wait + 1) * 1000));
    res = await send();
  }
  return { status: res.status, body: await res.json().catch(() => null), res };
}

function sessionCookie(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .filter((pair) => pair.includes("=") && !pair.endsWith("="))
    .join("; ");
}

async function createPairing(cookie: string): Promise<Pairing> {
  const created = await auth("/native/pair", {
    cookie,
    body: {},
    headers: { "x-totp-code": await harness.totp() },
  });
  expect(created.status).toBe(200);
  return pairingSchema.parse(created.body);
}

async function status(cookie: string, pairingId: string) {
  const params = new URLSearchParams({ pairingId });
  const res = await auth(`/native/pair/status?${params.toString()}`, { cookie });
  expect(res.status).toBe(200);
  return statusSchema.parse(res.body);
}

async function redeem(secret: { token: string } | { code: string }) {
  return auth("/native/pair/redeem", {
    body: secret,
    headers: { "user-agent": APP_USER_AGENT },
  });
}

describe("adding a device from a signed-in session", () => {
  test("creating a code needs a fresh second factor", async () => {
    const { cookie } = await ana();
    const res = await auth("/native/pair", { cookie, body: {} });
    expect(res.status).toBe(400);
    expect(z.object({ code: z.string() }).parse(res.body).code).toBe("TOTP_CODE_REQUIRED");
  });

  test("a typed code signs the new device in once, and the creator sees it linked", async () => {
    const { cookie } = await ana();
    const rpc = rpcWithCookie(cookie);

    const pairing = await createPairing(cookie);
    expect(pairing.server).toBe(new URL(APP).origin);
    expect(pairing.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
    expect(await status(cookie, pairing.pairingId)).toEqual({ state: "pending" });

    const typed = `${pairing.code.slice(0, 5).toLowerCase()}-${pairing.code.slice(5)}`;
    const redeemed = await redeem({ code: typed });
    expect(redeemed.status).toBe(200);

    const device = sessionCookie(redeemed.res);
    const session = await auth("/get-session", { cookie: device });
    expect(z.object({ user: z.object({ email: z.string() }) }).parse(session.body).user.email).toBe(
      (await ana()).account.email,
    );

    const linked = await status(cookie, pairing.pairingId);
    try {
      expect(linked.state).toBe("linked");
      expect(linked.device).toBe("Metis app on Android");

      expect(await status(device, pairing.pairingId)).toEqual({ state: "expired" });
      expect((await redeem({ code: pairing.code })).status).toBe(400);
      expect((await redeem({ token: pairing.token })).status).toBe(400);

      const { events } = await rpc<{
        events: { action: string; targetLabel: string | null }[];
      }>("audit.mine");
      expect(events).toContainEqual(
        expect.objectContaining({ action: "device.linked", targetLabel: "Metis app on Android" }),
      );
    } finally {
      if (linked.sessionId) await rpc("user.revokeSession", { sessionId: linked.sessionId });
    }
  });

  test("the QR token signs a device in, and the typed code of the same pairing stops working", async () => {
    const { cookie } = await ana();
    const pairing = await createPairing(cookie);

    const redeemed = await redeem({ token: pairing.token });
    expect(redeemed.status).toBe(200);
    expect((await redeem({ code: pairing.code })).status).toBe(400);

    const { sessionId } = await status(cookie, pairing.pairingId);
    expect(sessionId).toBeTruthy();
    if (sessionId) await rpcWithCookie(cookie)("user.revokeSession", { sessionId });
  });

  test("a cancelled code and a replaced code no longer work", async () => {
    const { cookie } = await ana();

    const cancelled = await createPairing(cookie);
    const res = await auth("/native/pair/cancel", {
      cookie,
      body: { pairingId: cancelled.pairingId },
    });
    expect(res.status).toBe(200);
    expect(await status(cookie, cancelled.pairingId)).toEqual({ state: "expired" });
    expect((await redeem({ code: cancelled.code })).status).toBe(400);

    const replaced = await createPairing(cookie);
    const current = await createPairing(cookie);
    expect((await redeem({ token: replaced.token })).status).toBe(400);
    await auth("/native/pair/cancel", { cookie, body: { pairingId: current.pairingId } });
  });

  test("a malformed or unknown code is refused without a session", async () => {
    for (const code of ["", "SHORT", "AB3DEFG7HO", "0000000000"]) {
      const res = await redeem({ code });
      expect(res.status).toBe(400);
      expect(sessionCookie(res.res)).toBe("");
    }

    expect((await redeem({ token: "A".repeat(43) })).status).toBe(400);
  });
});
