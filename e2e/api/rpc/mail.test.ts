import { env } from "@metis/e2e/lib/env";
import { appendFixture, deleteFixture, type FixtureMail } from "@metis/e2e/lib/fixture-mail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { APP } from "../../clients/harness";
import type { Rpc } from "../../clients/rpc";
import { until } from "../support/poll";
import { ana, mailboxScope } from "../support/session";

interface Listed {
  id: string;
  threadId?: string;
  from: string;
  subject: string;
  date: string;
  messageIdHeader?: string;
}

interface Attachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

const EDGE_DOMAIN = "@edge.test";
const LONG = 20 * 60_000;

function caseOf(e: Listed): string {
  const header = e.messageIdHeader ?? "";
  const match = /^<edge-(.+)-\d+@edge\.test>$/.exec(header);
  return match?.[1] ?? `${header}|${e.subject}`;
}

function onePerCase(emails: Listed[]): Listed[] {
  const seen = new Map<string, Listed>();
  for (const e of emails) if (!seen.has(caseOf(e))) seen.set(caseOf(e), e);
  return [...seen.values()];
}

function isEdge(e: Listed): boolean {
  return (e.messageIdHeader ?? "").endsWith(`${EDGE_DOMAIN}>`) || e.from.endsWith(EDGE_DOMAIN);
}

async function listInbox(rpc: Rpc, scope: object): Promise<Listed[]> {
  const all: Listed[] = [];
  let pageToken: string | undefined;
  do {
    const page = await rpc<{ emails: Listed[]; nextPageToken?: string }>("mail.messages.list", {
      ...scope,
      folder: "inbox",
      limit: 100,
      ...(pageToken ? { pageToken } : {}),
    });
    all.push(...page.emails);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return all;
}

describe.skipIf(!env.edge)("malformed and oversized mail", () => {
  let rpc: Rpc;
  let scope: object;
  let pageBase: string;
  let cookie: string;
  let inbox: Listed[];
  let edge: Listed[];
  let everyEdge: Listed[];

  function named(subject: string): Listed {
    const found = everyEdge.find((e) => e.subject === subject);
    if (!found) throw new Error(`edge message "${subject}" is not in the inbox`);
    return found;
  }

  function body(subject: string): Promise<{ bodyText?: string; bodyHtml?: string }> {
    return rpc("mail.messages.get", { ...scope, id: named(subject).id, folder: "inbox" });
  }

  function mailPage(page: string, params: Record<string, string>): Promise<Response> {
    return fetch(`${pageBase}/${page}?${new URLSearchParams(params).toString()}`, {
      headers: { cookie },
    });
  }

  beforeAll(async () => {
    const session = await ana();
    rpc = session.rpc;
    cookie = session.cookie;
    scope = mailboxScope(session.account);
    pageBase = `${APP}/w/${session.account.workspaceSlug}/m/${session.account.mailboxSlug}`;
    inbox = await listInbox(rpc, scope);
    everyEdge = inbox.filter(isEdge);
    edge = onePerCase(everyEdge);
  }, LONG);

  test("every inbox page lists, and every listed message has a subject and a readable date", () => {
    expect(everyEdge.length).toBeGreaterThan(0);
    for (const e of inbox) {
      expect(typeof e.subject, e.id).toBe("string");
      expect(Number.isFinite(Date.parse(e.date)), `${e.subject}: date "${e.date}"`).toBe(true);
    }
  });

  test("the realistic mail lists ahead of the older edge mail", () => {
    const firstEdge = inbox.findIndex(isEdge);
    expect(firstEdge).toBeGreaterThanOrEqual(100);
  });

  test(
    "every edge message opens",
    async () => {
      const failed: string[] = [];
      for (const e of edge) {
        try {
          await rpc("mail.messages.get", { ...scope, id: e.id, folder: "inbox" });
        } catch (err) {
          failed.push(`${e.subject}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      expect(failed).toEqual([]);
    },
    LONG,
  );

  test(
    "every edge thread resolves and contains the message it was opened from",
    async () => {
      const threads = new Map<string, Listed>();
      for (const e of edge) if (e.threadId && !threads.has(e.threadId)) threads.set(e.threadId, e);
      expect(threads.size).toBeGreaterThan(0);
      const failed: string[] = [];
      for (const [threadId, opened] of threads) {
        try {
          const { messages } = await rpc<{ messages: { id: string }[] }>("mail.thread.get", {
            ...scope,
            threadId,
          });
          if (!messages.some((m) => m.id === opened.id)) failed.push(`${opened.subject}: missing`);
        } catch (err) {
          failed.push(`${opened.subject}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      expect(failed).toEqual([]);
    },
    LONG,
  );

  test("reference loops and self-references resolve to their own messages", async () => {
    for (const subject of ["loop A", "loop B", "thread-self-reference"]) {
      const e = named(subject);
      expect(e.threadId, subject).toBeDefined();
      const { messages } = await rpc<{ messages: { id: string }[] }>("mail.thread.get", {
        ...scope,
        threadId: e.threadId,
      });
      expect(
        messages.map((m) => m.id),
        subject,
      ).toContain(e.id);
    }
  });

  test(
    "every edge attachment lists with a filename and a size",
    async () => {
      const failed: string[] = [];
      for (const e of edge) {
        try {
          const { attachments } = await rpc<{ attachments: Attachment[] }>(
            "mail.attachments.list",
            { ...scope, id: e.id },
          );
          for (const a of attachments) {
            if (a.filename.length === 0 || a.size < 0) {
              failed.push(`${e.subject}: ${JSON.stringify(a)}`);
            }
          }
        } catch (err) {
          failed.push(`${e.subject}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      expect(failed).toEqual([]);
    },
    LONG,
  );

  test("an attachment without a filename gets a fallback name", async () => {
    const { attachments } = await rpc<{ attachments: Attachment[] }>("mail.attachments.list", {
      ...scope,
      id: named("att-no-filename").id,
    });
    expect(attachments.length).toBeGreaterThan(0);
    for (const a of attachments) expect(a.filename).toBe("attachment");
  });

  test("a zero-byte attachment downloads as empty", async () => {
    const e = named("att-zero-byte");
    const { attachments } = await rpc<{ attachments: Attachment[] }>("mail.attachments.list", {
      ...scope,
      id: e.id,
    });
    const [first] = attachments;
    expect(first).toBeDefined();
    const download = await rpc<{ data: string }>("mail.attachments.download", {
      ...scope,
      id: e.id,
      attachmentId: first?.id,
      mimeType: first?.mimeType,
    });
    expect(download.data).toBe("");
  });

  describe("message bodies in charsets other than UTF-8", () => {
    test.each([
      ["enc-gb2312-multipart", "你好，世界"],
      ["enc-shift-jis", "日本語のテキスト"],
      ["enc-iso-2022-jp", "こんにちは"],
      ["enc-cp936-label", "中文测试邮件"],
      ["enc-latin1-bytes", "Café crème à la française"],
    ])("%s reads in its own charset", async (subject, expected) => {
      const { bodyText } = await body(subject);
      expect(bodyText).toContain(expected);
      expect(bodyText).not.toContain("\u{FFFD}");
    });

    test("the html part of a multipart message reads in its own charset", async () => {
      const { bodyHtml } = await body("enc-gb2312-multipart");
      expect(bodyHtml).toContain("你好，世界");
    });

    test("UTF-8 bytes under a Latin-1 label read as UTF-8", async () => {
      const { bodyText } = await body("enc-latin1-label-utf8-bytes");
      expect(bodyText).toContain("Café — 日本語 — 🎉 labelled latin-1");
    });

    test("a charset label nobody knows still reads", async () => {
      const { bodyText } = await body("enc-bogus-charset");
      expect(bodyText).toContain("charset nobody knows");
    });

    test("Print and View original keep a raw 8-bit body in its own charset", async () => {
      const id = named("enc-cp936-label").id;

      const printed = await mailPage("print", { id });
      expect(printed.status).toBe(200);
      expect(await printed.text()).toContain("中文测试邮件");

      const original = await mailPage("original", { id, download: "1" });
      expect(original.status).toBe(200);
      const saved = Buffer.from(await original.arrayBuffer());
      expect(saved.includes(Buffer.from("d6d0cec4b2e2cad4d3cabcfe", "hex"))).toBe(true);
    });

    test("UTF-8 bytes with no charset label read as UTF-8", async () => {
      const { bodyText } = await body("enc-8bit-no-cte");
      expect(bodyText).toContain("raw 8-bit ümlaut with no transfer encoding");
    });
  });

  test("Print shows No content for a message with headers only", async () => {
    const empty = everyEdge.find((e) => e.from === "a@edge.test");
    expect(empty, "the headers-only edge message").toBeDefined();
    const printed = await mailPage("print", { id: empty?.id ?? "" });
    expect(printed.status).toBe(200);
    const html = await printed.text();
    expect(html).toContain('<div class="print-body"><em>No content</em></div>');
    expect(html).toContain("(no subject)");
  });

  test("the raw source of malformed messages is returned as stored", async () => {
    for (const subject of ["garbage headers", "enc-invalid-utf8", "mime-missing-terminator"]) {
      const { raw } = await rpc<{ raw: string }>("mail.messages.getRaw", {
        ...scope,
        id: named(subject).id,
      });
      expect(raw, subject).toContain(subject);
    }
  });
});

describe("format=flowed plain text", () => {
  const token = `flowed${Date.now().toString(36)}`;
  const KICKOFF =
    "The rebrand starts on \r\nOctober 5, and the moodboard \r\nis due Friday.\r\n\r\nRaj\r\n";
  const SHIPPED =
    "Your walnut desk lamp ship \r\nped with Swift \r\npost today.\r\n\r\nBrightloom\r\n";
  const CASES = [
    { name: "flowed", contentType: "text/plain; charset=utf-8; format=flowed", body: KICKOFF },
    {
      name: "delsp",
      contentType: "text/plain; charset=utf-8; format=flowed; delsp=yes",
      body: SHIPPED,
    },
    { name: "fixed", contentType: "text/plain; charset=utf-8", body: KICKOFF },
  ];
  const appended: FixtureMail[] = [];
  let rpc: Rpc;
  let scope: object;

  async function bodyOf(name: string): Promise<string> {
    const subject = `${token} ${name}`;
    const { emails } = await until(
      () => rpc<{ emails: Listed[] }>("mail.messages.search", { ...scope, q: token }),
      (found) => found.emails.some((e) => e.subject === subject),
      { timeout: 30_000, what: `the ${name} message in search` },
    );
    const id = emails.find((e) => e.subject === subject)?.id;
    const { bodyText } = await rpc<{ bodyText?: string }>("mail.messages.get", {
      ...scope,
      id,
      folder: "inbox",
    });
    return bodyText ?? "";
  }

  beforeAll(async () => {
    const session = await ana();
    rpc = session.rpc;
    scope = mailboxScope(session.account);
    for (const c of CASES) {
      appended.push(
        await appendFixture(env.imap, {
          from: "Raj Mehta <raj@demo.trymetis.email>",
          subject: `${token} ${c.name}`,
          contentType: c.contentType,
          body: c.body,
        }),
      );
    }
  });

  afterAll(async () => {
    for (const mail of appended) await deleteFixture(env.imap, mail);
  });

  test("soft line breaks are joined and the hard ones kept", async () => {
    const text = await bodyOf("flowed");
    expect(text).toContain("The rebrand starts on October 5, and the moodboard is due Friday.");
    expect(text).toMatch(/Friday\.\r?\n\r?\nRaj/);
  });

  test("with delsp=yes the space before each soft break is removed too", async () => {
    const text = await bodyOf("delsp");
    expect(text).toContain("Your walnut desk lamp shipped with Swiftpost today.");
    expect(text).toMatch(/today\.\r?\n\r?\nBrightloom/);
  });

  test("plain text without format=flowed keeps its line breaks", async () => {
    const text = await bodyOf("fixed");
    expect(text).toMatch(/starts on \r?\nOctober 5/);
    expect(text).not.toContain("starts on October 5");
  });
});
