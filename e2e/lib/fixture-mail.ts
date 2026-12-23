import { randomUUID } from "node:crypto";

import { ImapFlow } from "imapflow";

import type { ImapLogin } from "./late-arrival";

const ARRIVAL = new Date("2020-01-06T09:00:00Z");

export interface FixtureMail {
  messageId: string;
}

async function withInbox<T>(login: ImapLogin, run: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = new ImapFlow({
    host: login.host,
    port: login.port,
    secure: false,
    auth: { user: login.user, pass: login.pass },
    logger: false,
  });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.logout();
  }
}

export async function appendFixture(
  login: ImapLogin,
  mail: {
    from: string;
    subject: string;
    headers?: [string, string][];
    contentType?: string;
    body?: string;
    unread?: boolean;
  },
): Promise<FixtureMail> {
  const messageId = `<fixture-${randomUUID()}@demo.trymetis.email>`;
  const raw = [
    `From: ${mail.from}`,
    `To: ${login.user}@demo.trymetis.email`,
    `Subject: ${mail.subject.replace(/(.{60,70}) /g, "$1\r\n ")}`,
    `Date: ${ARRIVAL.toUTCString()}`,
    `Message-ID: ${messageId}`,
    ...(mail.headers ?? []).map(([name, value]) => `${name}: ${value}`),
    "MIME-Version: 1.0",
    `Content-Type: ${mail.contentType ?? "text/plain; charset=utf-8"}`,
    "",
    mail.body ?? "Sent by the e2e suite.\r\n",
  ].join("\r\n");
  await withInbox(login, (client) =>
    client.append("INBOX", raw, mail.unread ? [] : ["\\Seen"], ARRIVAL),
  );
  return { messageId };
}

export async function deleteFixture(login: ImapLogin, mail: FixtureMail): Promise<void> {
  await withInbox(login, async (client) => {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const uids = await client.search({ header: { "message-id": mail.messageId } }, { uid: true });
      if (uids && uids.length > 0) {
        await client.messageDelete(uids, { uid: true });
      }
    } finally {
      lock.release();
    }
  });
}
