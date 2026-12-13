import { expect, test } from "vitest";

import type { Account } from "../../clients/harness";
import type { Rpc } from "../../clients/rpc";
import { uniqueName } from "../support/poll";
import { ana, scope } from "../support/session";
import {
  at,
  type Binding,
  cel,
  edge,
  type Graph,
  graphOf,
  lit,
  node,
  waitForRun,
} from "../support/workflow";

interface DirectoryEntry {
  id: string;
  slug: string;
}

type Value = Record<string, unknown>;

async function directory(rpc: Rpc, account: Account) {
  return (
    await rpc<{ directory: { calendars: DirectoryEntry[]; addressBooks: DirectoryEntry[] } }>(
      "workflows.list",
      scope(account),
    )
  ).directory;
}

function held(value: Value): Binding {
  return cel(`dyn(${JSON.stringify(value)})`);
}

async function outputsOf(rpc: Rpc, account: Account, graph: Graph): Promise<Map<string, Value>> {
  const { workflow } = await rpc<{ workflow: { id: string } }>("workflows.create", {
    ...scope(account),
    workflow: { name: uniqueName(), enabled: true, graph },
  });
  try {
    const { runId } = await rpc<{ runId: string }>("workflows.run", {
      ...scope(account),
      id: workflow.id,
    });
    const run = await waitForRun(rpc, account, runId);
    expect(run.status, run.error ?? "").toBe("completed");
    const detail = await rpc<{
      run: { nodes: { nodeId: string; items: { output: { value: Value }[] | null }[] }[] };
    }>("workflows.getRun", { ...scope(account), runId });
    return new Map(
      detail.run.nodes.flatMap((n) => {
        const value = n.items[0]?.output?.[0]?.value;
        return value ? [[n.nodeId, value] as const] : [];
      }),
    );
  } finally {
    await rpc("workflows.delete", { ...scope(account), id: workflow.id });
  }
}

function outputOf(outputs: Map<string, Value>, nodeId: string): Value {
  const value = outputs.get(nodeId);
  if (!value) throw new Error(`step ${nodeId} passed on nothing`);
  return value;
}

test("on CalDAV, Create an event and Update an event pass on what a fresh Get an event reads", async () => {
  const { rpc, account } = await ana();
  const calendar = (await directory(rpc, account)).calendars.find(
    (c) => c.slug === account.calendarSlug,
  )?.id;
  if (!calendar) throw new Error("the CalDAV calendar is not in the workflow directory");
  const start = new Date(Date.now() + 3 * 86_400_000);
  start.setUTCHours(10, 0, 0, 0);
  const end = new Date(start.getTime() + 3_600_000);
  const fresh = (event: string) =>
    node(`read${event}`, "calendar.get", at(2, 1), {
      calendar: lit(calendar),
      calendarId: cel(`item.calendarId`),
      eventId: cel(`item.id`),
    });

  const created = await outputsOf(
    rpc,
    account,
    graphOf(
      [
        node("manual", "trigger.manual", at(0)),
        node("create", "calendar.create", at(1), {
          calendar: lit(calendar),
          title: lit(uniqueName()),
          location: lit("Harbour room"),
          start: lit(start.toISOString()),
          end: lit(end.toISOString()),
        }),
        fresh("create"),
      ],
      [edge("manual", "create"), edge("create", "readcreate")],
    ),
  );
  const event = outputOf(created, "create");
  try {
    expect(event).toEqual(outputOf(created, "readcreate"));

    const updated = await outputsOf(
      rpc,
      account,
      graphOf(
        [
          node("manual", "trigger.manual", at(0)),
          node("update", "calendar.update", at(1), {
            event: held(event),
            title: lit(`${String(event.title)} moved`),
            location: lit("Studio"),
          }),
          fresh("update"),
        ],
        [edge("manual", "update"), edge("update", "readupdate")],
      ),
    );
    const changed = outputOf(updated, "update");
    expect(changed).toMatchObject({ title: `${String(event.title)} moved`, location: "Studio" });
    expect(changed).toEqual(outputOf(updated, "readupdate"));
  } finally {
    await outputsOf(
      rpc,
      account,
      graphOf(
        [
          node("manual", "trigger.manual", at(0)),
          node("delete", "calendar.delete", at(1), { event: held(event) }),
        ],
        [edge("manual", "delete")],
      ),
    );
  }
});

test("on CardDAV, Create a contact and Update a contact pass on what a fresh Get a contact reads, less the book name only a read knows", async () => {
  const { rpc, account } = await ana();
  const addressbook = (await directory(rpc, account)).addressBooks[0]?.id;
  if (!addressbook) throw new Error("the address book is not in the workflow directory");
  const name = uniqueName();
  const fresh = (contact: string) =>
    node(`read${contact}`, "contacts.get", at(2, 1), {
      addressbook: lit(addressbook),
      book: cel(`item.bookId`),
      contactId: cel(`item.id`),
    });

  const created = await outputsOf(
    rpc,
    account,
    graphOf(
      [
        node("manual", "trigger.manual", at(0)),
        node("create", "contacts.create", at(1), {
          addressbook: lit(addressbook),
          name: lit(name),
          email: lit(`${name}@demo.trymetis.email`),
          phone: lit("+351 210 000 222"),
        }),
        fresh("create"),
      ],
      [edge("manual", "create"), edge("create", "readcreate")],
    ),
  );
  const contact = outputOf(created, "create");
  try {
    expect(outputOf(created, "readcreate")).toMatchObject(contact);

    const updated = await outputsOf(
      rpc,
      account,
      graphOf(
        [
          node("manual", "trigger.manual", at(0)),
          node("update", "contacts.update", at(1), {
            contact: held(contact),
            organization: lit("Harbour Hall Venues"),
            title: lit("Venue manager"),
          }),
          fresh("update"),
        ],
        [edge("manual", "update"), edge("update", "readupdate")],
      ),
    );
    const changed = outputOf(updated, "update");
    expect(changed).toMatchObject({ organization: "Harbour Hall Venues", title: "Venue manager" });
    expect(outputOf(updated, "readupdate")).toMatchObject(changed);
  } finally {
    await outputsOf(
      rpc,
      account,
      graphOf(
        [
          node("manual", "trigger.manual", at(0)),
          node("delete", "contacts.delete", at(1), { contact: held(contact) }),
        ],
        [edge("manual", "delete")],
      ),
    );
  }
});
