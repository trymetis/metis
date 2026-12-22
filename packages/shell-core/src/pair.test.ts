import { describe, expect, test } from "bun:test";

import {
  formatPairCode,
  isPairToken,
  normalizePairCode,
  PAIR_CODE_ALPHABET,
  pairPayload,
  parsePairInput,
  parsePairPayload,
  planPairing,
  tooManyRequestsMessage,
} from "./pair";

const TOKEN = "A".repeat(43);

describe("PAIR_CODE_ALPHABET", () => {
  test("is Crockford base32: 32 symbols without I, L, O and U", () => {
    expect(PAIR_CODE_ALPHABET).toHaveLength(32);
    expect(new Set(PAIR_CODE_ALPHABET).size).toBe(32);
    for (const left of ["I", "L", "O", "U"]) expect(PAIR_CODE_ALPHABET).not.toContain(left);
  });
});

describe("normalizePairCode", () => {
  test("uppercases and drops dashes and spaces", () => {
    expect(normalizePairCode("ab3de-fg7hj")).toBe("AB3DEFG7HJ");
    expect(normalizePairCode(" AB3DE FG7HJ ")).toBe("AB3DEFG7HJ");
  });

  test.each([
    ["a letter outside the alphabet", "AB3DEFG7HO"],
    ["an I", "AB3DEFG7HI"],
    ["a U", "AB3DEFG7HU"],
    ["a short code", "AB3DEFG7H"],
    ["a long code", "AB3DEFG7HJK"],
    ["punctuation", "AB3DE.FG7H"],
    ["an empty string", ""],
  ])("rejects %s", (_label, input) => {
    expect(normalizePairCode(input)).toBeNull();
  });
});

describe("formatPairCode", () => {
  test("splits the code into two groups of five", () => {
    expect(formatPairCode("AB3DEFG7HJ")).toBe("AB3DE-FG7HJ");
  });
});

describe("isPairToken", () => {
  test("accepts 32 random bytes in base64url only", () => {
    expect(isPairToken(TOKEN)).toBe(true);
    expect(isPairToken("A".repeat(42))).toBe(false);
    expect(isPairToken(`${"A".repeat(42)}=`)).toBe(false);
    expect(isPairToken(undefined)).toBe(false);
  });
});

describe("parsePairPayload", () => {
  test("reads a payload it wrote", () => {
    expect(parsePairPayload(pairPayload("https://mail.example.com", TOKEN))).toEqual({
      server: "https://mail.example.com",
      token: TOKEN,
    });
  });

  test("accepts a loopback server over http", () => {
    expect(parsePairPayload(pairPayload("http://localhost:3000", TOKEN))?.server).toBe(
      "http://localhost:3000",
    );
  });

  test.each([
    ["a plain http server", "http://mail.example.com"],
    ["a server with a path", "https://mail.example.com/app"],
    ["a server with credentials", "https://user:pass@mail.example.com"],
    ["a bare host", "mail.example.com"],
  ])("rejects %s", (_label, server) => {
    expect(parsePairPayload(pairPayload(server, TOKEN))).toBeNull();
  });

  test("rejects other schemes, versions and malformed tokens", () => {
    const params = new URLSearchParams({ server: "https://mail.example.com", token: TOKEN });
    expect(parsePairPayload(`metis-suite://pair?${params.toString()}`)).toBeNull();
    expect(parsePairPayload(`metis-pair:v2?${params.toString()}`)).toBeNull();
    expect(parsePairPayload(pairPayload("https://mail.example.com", "short"))).toBeNull();
    expect(parsePairPayload("https://mail.example.com")).toBeNull();
  });
});

describe("parsePairInput", () => {
  test("reads a scanned or pasted payload as a token with its server", () => {
    expect(parsePairInput(pairPayload("https://mail.example.com", TOKEN))).toEqual({
      kind: "token",
      server: "https://mail.example.com",
      token: TOKEN,
    });
  });

  test("reads a typed code", () => {
    expect(parsePairInput("ab3de-fg7hj")).toEqual({ kind: "code", code: "AB3DEFG7HJ" });
  });

  test("rejects anything else", () => {
    expect(parsePairInput("hello")).toBeNull();
    expect(parsePairInput("")).toBeNull();
  });
});

describe("planPairing", () => {
  const SERVER = "https://mail.example.com";
  const OTHER = "https://other.example.org";
  const scanned = pairPayload(SERVER, TOKEN);

  test("asks before using a scanned server when none is saved", () => {
    expect(planPairing({ text: scanned }, null)).toEqual({
      kind: "confirm",
      confirm: "server",
      server: SERVER,
    });
  });

  test("asks before switching to a scanned server that differs from the saved one", () => {
    expect(planPairing({ text: scanned }, OTHER)).toEqual({
      kind: "confirm",
      confirm: "switch",
      server: SERVER,
    });
  });

  test("redeems a scanned token once its server is confirmed", () => {
    expect(planPairing({ text: scanned, confirmedServer: SERVER }, OTHER)).toEqual({
      kind: "redeem",
      server: SERVER,
      secret: { token: TOKEN },
      switchFrom: OTHER,
    });
  });

  test("redeems a scanned token for the saved server without asking", () => {
    expect(planPairing({ text: scanned }, SERVER)).toEqual({
      kind: "redeem",
      server: SERVER,
      secret: { token: TOKEN },
      switchFrom: null,
    });
  });

  test("a confirmation for another server does not count", () => {
    expect(planPairing({ text: scanned, confirmedServer: OTHER }, null)).toMatchObject({
      kind: "confirm",
    });
  });

  test("a typed code goes to the saved server and ignores a typed address", () => {
    expect(planPairing({ text: "ab3de-fg7hj", server: OTHER }, SERVER)).toEqual({
      kind: "redeem",
      server: SERVER,
      secret: { code: "AB3DEFG7HJ" },
      switchFrom: null,
    });
  });

  test("a typed code with no saved server uses the typed address", () => {
    expect(planPairing({ text: "AB3DEFG7HJ", server: "mail.example.com" }, null)).toEqual({
      kind: "redeem",
      server: SERVER,
      secret: { code: "AB3DEFG7HJ" },
      switchFrom: null,
    });
  });

  test("a typed code needs a server address", () => {
    expect(planPairing({ text: "AB3DEFG7HJ" }, null)).toMatchObject({ kind: "error" });
    expect(
      planPairing({ text: "AB3DEFG7HJ", server: "http://mail.example.com" }, null),
    ).toMatchObject({ kind: "error" });
  });

  test("rejects input that is neither a payload nor a code", () => {
    expect(planPairing({ text: "hello" }, SERVER)).toMatchObject({ kind: "error" });
  });
});

describe("tooManyRequestsMessage", () => {
  test("says when to try again", () => {
    expect(tooManyRequestsMessage(1)).toBe("Too many requests. Try again in 1 second.");
    expect(tooManyRequestsMessage(42.2)).toBe("Too many requests. Try again in 43 seconds.");
    expect(tooManyRequestsMessage(61)).toBe("Too many requests. Try again in 2 minutes.");
    expect(tooManyRequestsMessage(null)).toBe("Too many requests. Try again in a minute.");
  });
});
