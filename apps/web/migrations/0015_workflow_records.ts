import type { InStatement } from "@libsql/client";
import { Environment } from "@marcbachmann/cel-js";

import type { Migration, MigrationDb, Row } from "@/db/migrations";

const ID = "0015_workflow_records";
const TIMESTAMP = "google.protobuf.Timestamp";
const UNRESOLVED = "Unresolved";
const TEMPLATE_PART = /\{\{([\s\S]+?)\}\}/g;
const RENAMED = /\.\s*\??\s*(mailbox|name|calendar|organizer|url|emails|phones)\b/;
const MAP_VALUES = ".map(v0, v0.value)";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Binding =
  | { kind: "literal"; value: Json }
  | { kind: "template"; text: string }
  | { kind: "expr"; cel: string };

interface GraphNode {
  id: string;
  step: string;
  title?: string;
  params: Record<string, Binding | undefined>;
}

interface GraphEdge {
  source: string;
  target: string;
  sourceHandle?: string;
}

interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  settings?: { limit?: { key?: string } };
}

type VT =
  | { k: "cel"; name: string }
  | { k: "list"; of: VT }
  | { k: "obj"; fields: Record<string, VT> };

const TEXT: VT = { k: "cel", name: "string" };
const NUMBER: VT = { k: "cel", name: "double" };
const INTEGER: VT = { k: "cel", name: "int" };
const BOOL: VT = { k: "cel", name: "bool" };
const DATE: VT = { k: "cel", name: TIMESTAMP };
const DYN: VT = { k: "cel", name: "dyn" };
const NONE: VT = { k: "cel", name: UNRESOLVED };
const rec = (name: string): VT => ({ k: "cel", name });
const list = (of: VT): VT => ({ k: "list", of });
const obj = (fields: Record<string, VT>): VT => ({ k: "obj", fields });

const MAIL = rec("Mail");
const EVENT = rec("Event");
const FILE = rec("File");
const CONTACT = rec("Contact");
const PERSON = rec("Person");

const OLD_RECORDS: Record<string, Record<string, VT>> = {
  Mail: {
    id: TEXT,
    mailboxId: TEXT,
    mailbox: TEXT,
    threadId: TEXT,
    from: TEXT,
    fromName: TEXT,
    to: list(TEXT),
    cc: list(TEXT),
    subject: TEXT,
    snippet: TEXT,
    body: TEXT,
    date: DATE,
    isRead: BOOL,
    isStarred: BOOL,
    labels: list(TEXT),
    folder: TEXT,
    hasAttachments: BOOL,
    attachments: list(rec("Attachment")),
  },
  Attachment: {
    id: TEXT,
    mailboxId: TEXT,
    messageId: TEXT,
    name: TEXT,
    mimeType: TEXT,
    size: INTEGER,
  },
  Thread: {
    id: TEXT,
    mailboxId: TEXT,
    subject: TEXT,
    count: INTEGER,
    participants: list(TEXT),
    lastDate: DATE,
    messages: list(MAIL),
  },
  Draft: {
    id: TEXT,
    mailboxId: TEXT,
    to: list(TEXT),
    cc: list(TEXT),
    bcc: list(TEXT),
    subject: TEXT,
    body: TEXT,
    html: TEXT,
    replyToMessageId: TEXT,
    attachments: list(rec("Blob")),
  },
  Event: {
    id: TEXT,
    accountId: TEXT,
    calendarId: TEXT,
    calendar: TEXT,
    title: TEXT,
    description: TEXT,
    location: TEXT,
    start: DATE,
    end: DATE,
    allDay: BOOL,
    status: TEXT,
    organizer: TEXT,
    attendees: list(rec("Attendee")),
    myResponse: TEXT,
    meetingUrl: TEXT,
    recurring: BOOL,
  },
  Attendee: { email: TEXT, name: TEXT, response: TEXT },
  File: {
    id: TEXT,
    driveId: TEXT,
    name: TEXT,
    kind: TEXT,
    mimeType: TEXT,
    size: INTEGER,
    modifiedAt: DATE,
    parentId: TEXT,
    url: TEXT,
  },
  Folder: { id: TEXT, driveId: TEXT, name: TEXT, url: TEXT },
  Person: { email: TEXT, name: TEXT },
  Contact: {
    id: TEXT,
    addressBookId: TEXT,
    bookId: TEXT,
    name: TEXT,
    email: TEXT,
    emails: list(TEXT),
    phones: list(TEXT),
    organization: TEXT,
    title: TEXT,
    notes: TEXT,
  },
  Blob: { id: TEXT, name: TEXT, mimeType: TEXT, size: INTEGER },
  Answer: { value: TEXT, label: TEXT, probability: NUMBER, score: NUMBER, model: TEXT },
};

type Rename = { replace: string } | { append: string };

const RENAMES: Record<string, Record<string, Rename>> = {
  Mail: { mailbox: { replace: "mailboxEmail" } },
  Attachment: { name: { replace: "filename" } },
  Event: { calendar: { replace: "calendarName" }, organizer: { append: ".email" } },
  File: { url: { replace: "webUrl" } },
  Folder: { url: { replace: "webUrl" } },
  Contact: {
    name: { append: ".display" },
    emails: { append: MAP_VALUES },
    phones: { append: MAP_VALUES },
  },
};

const INCLUDE_RENAMES: Record<string, Record<string, string>> = {
  Mail: { mailbox: "mailboxEmail" },
  Attachment: { name: "filename" },
  Event: { calendar: "calendarName" },
  File: { url: "webUrl" },
  Folder: { url: "webUrl" },
};

const STEP_LABELS: Record<string, string> = {
  "trigger.manual": "Run by hand",
  "trigger.schedule": "On a schedule",
  "trigger.once": "At a time",
  "trigger.call": "When called",
  "trigger.webhook": "Webhook",
  "trigger.mail.received": "Mail arrives",
  "trigger.mail.sent": "Mail is sent",
  "trigger.mail.starred": "Mail is starred",
  "trigger.mail.labelled": "Mail is labelled",
  "trigger.mail.beforeSend": "Before mail is sent",
  "trigger.calendar.created": "Event created",
  "trigger.calendar.updated": "Event changed",
  "trigger.calendar.cancelled": "Event cancelled",
  "trigger.calendar.invited": "Invitation received",
  "trigger.calendar.rsvp": "Reply to an invitation",
  "trigger.calendar.starting": "Event starting",
  "trigger.calendar.ended": "Event ended",
  "trigger.drive.added": "File added",
  "trigger.drive.changed": "File changed",
  "trigger.app.runFailed": "A run fails",
  "trigger.app.phishing": "Phishing detected",
  "trigger.app.aiLabel": "AI labels mail",
  "trigger.app.memberJoined": "Member joins",
  "mail.get": "Get a message",
  "mail.list": "List a folder",
  "mail.search": "Search mail",
  "mail.thread": "Get the thread",
  "mail.markRead": "Mark as read",
  "mail.star": "Star",
  "mail.label": "Label",
  "mail.mute": "Mute the thread",
  "mail.archive": "Archive",
  "mail.trash": "Move to trash",
  "mail.toInbox": "Move to Inbox",
  "mail.draft": "Create a draft",
  "mail.send": "Send mail",
  "mail.reply": "Reply",
  "mail.forward": "Forward",
  "mail.addBcc": "Add a Bcc",
  "mail.sendScheduled": "Send the scheduled message",
  "mail.saveAttachment": "Save attachment to a drive",
  "mail.saveEml": "Save message to a drive",
  "logic.if": "If",
  "logic.switch": "Switch",
  "logic.filter": "Filter",
  "logic.split": "Split",
  "logic.aggregate": "Aggregate",
  "logic.merge": "Merge",
  "logic.join": "Wait for all",
  "logic.set": "Set fields",
  "logic.stop": "Stop",
  "flow.delay": "Delay",
  "flow.waitUntil": "Wait until",
  "flow.waitFor": "Wait for",
  "flow.approval": "Ask for approval",
  "flow.call": "Call workflow",
  "flow.loop": "Loop",
  "flow.endLoop": "End loop",
  "flow.return": "Return",
  "ai.ask": "Ask",
  "ai.branch": "Branch",
  "ai.generate": "Write with AI",
  "ai.extract": "Extract fields",
  "ai.summarize": "Summarize",
  "ai.classify": "Classify",
  "ai.agent": "Agent",
  "calendar.list": "List events",
  "calendar.get": "Get an event",
  "calendar.create": "Create an event",
  "calendar.update": "Update an event",
  "calendar.delete": "Delete an event",
  "calendar.respond": "Respond to an invitation",
  "calendar.freeTime": "Find free time",
  "calendar.importIcs": "Add an invitation file",
  "drive.list": "List a folder",
  "drive.search": "Search files",
  "drive.get": "Get a file",
  "drive.readText": "Read a file",
  "drive.download": "Download a file",
  "drive.write": "Create a file",
  "drive.createFolder": "Create a folder",
  "drive.move": "Move a file",
  "drive.rename": "Rename a file",
  "drive.copy": "Copy a file",
  "drive.delete": "Delete a file",
  "contacts.list": "List contacts",
  "contacts.search": "Search contacts",
  "contacts.get": "Get a contact",
  "contacts.create": "Create a contact",
  "contacts.update": "Update a contact",
  "contacts.delete": "Delete a contact",
  "system.cimdPrune": "Prune MCP clients",
  "system.auditPrune": "Prune audit events",
  "system.mailCachePrune": "Prune cached message bodies",
  "system.workflowPrune": "Prune workflow data",
};

const FIELD_TYPES: Record<string, VT> = {
  text: TEXT,
  number: NUMBER,
  boolean: BOOL,
  date: DATE,
  mail: MAIL,
  thread: rec("Thread"),
  event: EVENT,
  file: FILE,
  folder: rec("Folder"),
  person: PERSON,
  attachment: rec("Attachment"),
  blob: rec("Blob"),
  json: DYN,
  "text list": list(TEXT),
  "mail list": list(MAIL),
  "event list": list(EVENT),
  "file list": list(FILE),
};

const PASS = new Set([
  "logic.if",
  "logic.switch",
  "logic.filter",
  "logic.merge",
  "logic.join",
  "flow.delay",
  "flow.waitUntil",
  "flow.approval",
  "ai.ask",
  "ai.branch",
  "ai.classify",
]);

const SAME = new Set([
  "logic.if",
  "logic.switch",
  "logic.filter",
  "logic.merge",
  "logic.join",
  "logic.stop",
]);

const FIXED: Record<string, VT> = {
  "trigger.schedule": obj({ firedAt: DATE, scheduledFor: DATE, missed: INTEGER }),
  "trigger.once": obj({ firedAt: DATE, scheduledFor: DATE, missed: INTEGER }),
  "trigger.mail.received": MAIL,
  "trigger.mail.sent": MAIL,
  "trigger.mail.starred": MAIL,
  "trigger.mail.labelled": MAIL,
  "trigger.mail.beforeSend": rec("Draft"),
  "trigger.calendar.created": EVENT,
  "trigger.calendar.updated": EVENT,
  "trigger.calendar.cancelled": EVENT,
  "trigger.calendar.invited": EVENT,
  "trigger.calendar.rsvp": obj({ event: EVENT, attendee: rec("Attendee"), previous: TEXT }),
  "trigger.calendar.starting": EVENT,
  "trigger.calendar.ended": EVENT,
  "trigger.drive.added": FILE,
  "trigger.drive.changed": FILE,
  "trigger.app.runFailed": obj({
    workflowId: TEXT,
    workflow: TEXT,
    runId: TEXT,
    error: TEXT,
    failedAt: DATE,
  }),
  "trigger.app.phishing": obj({ message: MAIL, verdict: TEXT, score: NUMBER }),
  "trigger.app.aiLabel": obj({ message: MAIL, label: TEXT }),
  "trigger.app.memberJoined": obj({ member: PERSON, userId: TEXT, role: TEXT, joinedAt: DATE }),
  "mail.get": MAIL,
  "mail.list": MAIL,
  "mail.search": MAIL,
  "mail.thread": rec("Thread"),
  "mail.markRead": MAIL,
  "mail.star": MAIL,
  "mail.label": MAIL,
  "mail.mute": MAIL,
  "mail.archive": MAIL,
  "mail.trash": MAIL,
  "mail.toInbox": MAIL,
  "mail.draft": rec("Draft"),
  "mail.send": MAIL,
  "mail.reply": MAIL,
  "mail.forward": MAIL,
  "mail.addBcc": rec("Draft"),
  "mail.sendScheduled": MAIL,
  "mail.saveAttachment": FILE,
  "mail.saveEml": FILE,
  "flow.delay": obj({ waitedUntil: DATE }),
  "flow.waitUntil": obj({ waitedUntil: DATE }),
  "flow.approval": obj({ decision: TEXT, decidedBy: PERSON, note: TEXT, decidedAt: DATE }),
  "flow.call": DYN,
  "flow.return": DYN,
  "ai.ask": obj({ answered: BOOL }),
  "ai.branch": rec("Answer"),
  "ai.generate": obj({ text: TEXT, data: DYN, complete: BOOL }),
  "ai.extract": obj({ data: DYN, complete: BOOL }),
  "ai.summarize": obj({ summary: TEXT }),
  "ai.classify": obj({ category: TEXT, label: TEXT, confidence: NUMBER }),
  "ai.agent": obj({ text: TEXT, data: DYN, sources: list(TEXT), complete: BOOL }),
  "calendar.list": EVENT,
  "calendar.get": EVENT,
  "calendar.create": EVENT,
  "calendar.update": EVENT,
  "calendar.delete": EVENT,
  "calendar.respond": EVENT,
  "calendar.freeTime": obj({
    found: BOOL,
    first: DATE,
    slots: list(obj({ start: DATE, end: DATE })),
  }),
  "calendar.importIcs": EVENT,
  "drive.list": FILE,
  "drive.search": FILE,
  "drive.get": FILE,
  "drive.readText": obj({ text: TEXT, truncated: BOOL }),
  "drive.download": rec("Blob"),
  "drive.write": FILE,
  "drive.createFolder": rec("Folder"),
  "drive.move": FILE,
  "drive.rename": FILE,
  "drive.copy": FILE,
  "drive.delete": FILE,
  "contacts.list": CONTACT,
  "contacts.search": CONTACT,
  "contacts.get": CONTACT,
  "contacts.create": CONTACT,
  "contacts.update": CONTACT,
  "contacts.delete": CONTACT,
  "system.cimdPrune": obj({ pruned: INTEGER }),
  "system.auditPrune": obj({ pruned: INTEGER }),
  "system.mailCachePrune": obj({ pruned: INTEGER }),
  "system.workflowPrune": obj({ pruned: INTEGER }),
};

const RUN = obj({ id: TEXT, workflowId: TEXT, workflow: TEXT, startedAt: DATE });

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function same(a: VT, b: VT): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function merged(types: VT[]): VT {
  const [first] = types;
  if (!first) return NONE;
  return types.every((t) => same(t, first)) ? first : NONE;
}

function literal(node: GraphNode, name: string): unknown {
  const bound = node.params[name];
  return bound?.kind === "literal" ? bound.value : undefined;
}

function fieldsType(value: unknown): VT {
  const decls = Array.isArray(value) ? value : [];
  const fields: Record<string, VT> = {};
  for (const decl of decls) {
    if (!decl || typeof decl !== "object" || Array.isArray(decl)) continue;
    const name = "name" in decl ? decl.name : undefined;
    const type = "type" in decl ? decl.type : undefined;
    if (typeof name !== "string" || typeof type !== "string") continue;
    fields[name] = FIELD_TYPES[type] ?? NONE;
  }
  return obj(fields);
}

function assignments(value: unknown): { name: string; value: Binding }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const name = "name" in entry ? entry.name : undefined;
    const bound = "value" in entry ? entry.value : undefined;
    if (typeof name !== "string" || !isBinding(bound)) return [];
    return [{ name, value: bound }];
  });
}

function isBinding(value: unknown): value is Binding {
  if (!value || typeof value !== "object" || Array.isArray(value) || !("kind" in value)) {
    return false;
  }
  if (value.kind === "expr") return "cel" in value && typeof value.cel === "string";
  if (value.kind === "template") return "text" in value && typeof value.text === "string";
  return value.kind === "literal";
}

type CelClass = new (fields: Record<string, unknown>) => object;

const classes = new Map<string, CelClass>();

function classFor(name: string): CelClass {
  const known = classes.get(name);
  if (known) return known;
  const created = {
    // oxlint-disable-next-line typescript/no-extraneous-class -- CEL matches a value to its declared type by constructor, so every type needs its own class
    [name]: class {
      constructor(fields: Record<string, unknown>) {
        Object.assign(this, fields);
      }
    },
  }[name];
  if (!created) throw new Error(`could not create a class for ${name}`);
  classes.set(name, created);
  return created;
}

function unused(): string {
  return "";
}

function baseEnvironment(): Environment {
  const env = new Environment({
    enableOptionalTypes: true,
    homogeneousAggregateLiterals: false,
    limits: { maxAstNodes: 2000, maxDepth: 40, maxListElements: 500, maxMapEntries: 200 },
  });
  env.registerType(UNRESOLVED, { ctor: classFor(UNRESOLVED), fields: {} });
  for (const [name, fields] of Object.entries(OLD_RECORDS)) {
    env.registerType(name, {
      ctor: classFor(name),
      fields: Object.fromEntries(Object.entries(fields).map(([f, t]) => [f, celName(t, null)])),
    });
  }
  return env
    .registerFunction(`string(${TIMESTAMP}): string`, unused)
    .registerFunction(`date(${TIMESTAMP}, string): string`, unused)
    .registerFunction(`time(${TIMESTAMP}, string): string`, unused)
    .registerFunction(`date(${TIMESTAMP}): string`, unused)
    .registerFunction(`time(${TIMESTAMP}): string`, unused)
    .registerFunction("domain(string): string", unused)
    .registerFunction("lower(string): string", unused)
    .registerFunction("upper(string): string", unused)
    .registerFunction("joined(list<string>, string): string", unused);
}

const OBJECTS = new Map<string, VT>();

function celName(
  type: VT,
  register: ((name: string, fields: Record<string, VT>) => void) | null,
): string {
  if (type.k === "cel") return type.name;
  if (type.k === "list") return `list<${celName(type.of, register)}>`;
  const name = `Obj_${hash(JSON.stringify(type.fields))}`;
  OBJECTS.set(name, type);
  register?.(name, type.fields);
  return name;
}

let base: Environment | null = null;

interface Scope {
  trigger: VT;
  item: VT;
  steps: Record<string, VT>;
}

function scopeEnvironment(scope: Scope): Environment {
  base ??= baseEnvironment();
  const env = base.clone();
  const registered = new Set<string>();
  const register = (name: string, fields: Record<string, VT>) => {
    if (registered.has(name)) return;
    registered.add(name);
    const celFields = Object.fromEntries(
      Object.entries(fields).map(([field, type]) => [field, celName(type, register)]),
    );
    env.registerType(name, { ctor: classFor(name), fields: celFields });
  };
  env.registerVariable("trigger", celName(scope.trigger, register));
  env.registerVariable("item", celName(scope.item, register));
  env.registerVariable("steps", celName(obj(scope.steps), register));
  env.registerVariable("run", celName(RUN, register));
  env.registerVariable("now", TIMESTAMP);
  env.registerVariable("error", "string");
  return env;
}

interface CelNode {
  op: string;
  args: unknown;
  range: { start: number; end: number };
  checkedType?: unknown;
}

function typeName(type: unknown): string {
  if (!type || typeof type !== "object" || !("name" in type)) return "";
  return typeof type.name === "string" ? type.name : "";
}

function isNode(value: unknown): value is CelNode {
  return !!value && typeof value === "object" && "op" in value && "range" in value;
}

function children(node: CelNode): CelNode[] {
  const args = Array.isArray(node.args) ? node.args : [node.args];
  return args.flatMap((arg: unknown) =>
    Array.isArray(arg) ? arg.filter(isNode) : isNode(arg) ? [arg] : [],
  );
}

interface Edit {
  at: number;
  end: number;
  text: string;
}

type Rewrite = { ok: true; cel: string } | { ok: false };

function rewriteCel(cel: string, scope: Scope): Rewrite {
  if (!RENAMED.test(cel)) return { ok: true, cel };
  let parsed: ReturnType<Environment["parse"]>;
  try {
    parsed = scopeEnvironment(scope).parse(cel);
  } catch {
    return { ok: false };
  }
  if (!parsed.check().valid) return { ok: false };
  const edits: Edit[] = [];
  let certain = true;
  const visit = (node: CelNode) => {
    if (node.op === "." || node.op === ".?") {
      const args = Array.isArray(node.args) ? node.args : [];
      const target: unknown = args[0];
      const field: unknown = args[1];
      if (isNode(target) && typeof field === "string") {
        const owner = typeName(target.checkedType);
        const wrapped = /^optional<(\w+)>$/.exec(owner)?.[1];
        const rename = RENAMES[owner]?.[field];
        if (wrapped && RENAMES[wrapped]?.[field]) certain = false;
        if (rename) {
          const { end } = node.range;
          if (node.op === ".?" || cel.slice(end - field.length, end) !== field) {
            certain = false;
          } else if ("replace" in rename) {
            edits.push({ at: end - field.length, end, text: rename.replace });
          } else {
            edits.push({ at: end, end, text: rename.append });
          }
        } else if (owner === UNRESOLVED) {
          certain = false;
        }
      }
    }
    for (const child of children(node)) visit(child);
  };
  const root: unknown = parsed.ast;
  if (isNode(root)) visit(root);
  if (!certain) return { ok: false };
  return { ok: true, cel: applyEdits(cel, edits) };
}

function applyEdits(text: string, edits: Edit[]): string {
  let out = text;
  for (const edit of edits.toSorted((a, b) => b.at - a.at)) {
    out = out.slice(0, edit.at) + edit.text + out.slice(edit.end);
  }
  return out;
}

function rewriteTemplate(text: string, scope: Scope): Rewrite {
  let certain = true;
  const out = text.replace(TEMPLATE_PART, (match, part: string) => {
    const lead = part.length - part.trimStart().length;
    const trail = part.length - part.trimEnd().length;
    const rewritten = rewriteCel(part.trim(), scope);
    if (!rewritten.ok) {
      certain = false;
      return match;
    }
    return `{{${part.slice(0, lead)}${rewritten.cel}${part.slice(part.length - trail)}}}`;
  });
  return certain ? { ok: true, cel: out } : { ok: false };
}

function rewriteBinding(bound: Binding, scope: Scope): { binding: Binding; ok: boolean } {
  if (bound.kind === "expr") {
    const r = rewriteCel(bound.cel, scope);
    return r.ok
      ? { binding: { kind: "expr", cel: r.cel }, ok: true }
      : { binding: bound, ok: false };
  }
  if (bound.kind === "template") {
    const r = rewriteTemplate(bound.text, scope);
    return r.ok
      ? { binding: { kind: "template", text: r.cel }, ok: true }
      : { binding: bound, ok: false };
  }
  return { binding: bound, ok: true };
}

function inferCel(cel: string, scope: Scope): VT {
  try {
    const result = scopeEnvironment(scope).check(cel);
    return result.valid && result.type ? fromCelName(result.type) : NONE;
  } catch {
    return NONE;
  }
}

function fromCelName(name: string): VT {
  const trimmed = name.trim();
  const listed = /^list<(.+)>$/.exec(trimmed);
  if (listed?.[1]) return list(fromCelName(listed[1]));
  if (
    trimmed in OLD_RECORDS ||
    ["string", "double", "int", "bool", "dyn", TIMESTAMP].includes(trimmed)
  ) {
    return { k: "cel", name: trimmed };
  }
  return OBJECTS.get(trimmed) ?? NONE;
}

function inferBinding(bound: Binding | undefined, scope: Scope): VT {
  if (!bound) return NONE;
  if (bound.kind === "expr") return inferCel(bound.cel, scope);
  return bound.kind === "template" ? TEXT : DYN;
}

function elementOf(type: VT): VT {
  return type.k === "list" ? type.of : DYN;
}

function topological(graph: Graph): GraphNode[] {
  const incoming = new Map(graph.nodes.map((n) => [n.id, 0]));
  for (const edge of graph.edges) incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
  const ready = graph.nodes.filter((n) => (incoming.get(n.id) ?? 0) === 0);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const order: GraphNode[] = [];
  while (ready.length > 0) {
    const node = ready.shift();
    if (!node) break;
    order.push(node);
    for (const edge of graph.edges.filter((e) => e.source === node.id)) {
      const left = (incoming.get(edge.target) ?? 0) - 1;
      incoming.set(edge.target, left);
      const target = byId.get(edge.target);
      if (left === 0 && target) ready.push(target);
    }
  }
  return order.length === graph.nodes.length ? order : graph.nodes;
}

interface Analysis {
  scopes: Map<string, Scope>;
}

function analyze(graph: Graph): Analysis {
  const outputs: Record<string, VT> = {};
  const inputs = new Map<string, VT>();
  const triggers = new Map<string, VT[]>();
  const scopes = new Map<string, Scope>();
  for (const node of topological(graph)) {
    const inbound = graph.edges.filter((e) => e.target === node.id);
    const isTrigger = node.step.startsWith("trigger.");
    const reaching: VT[] = [];
    const arriving: VT[] = [];
    for (const edge of inbound) {
      const source = graph.nodes.find((n) => n.id === edge.source);
      if (!source) continue;
      reaching.push(...(triggers.get(source.id) ?? []));
      const handle = edge.sourceHandle ?? "out";
      const passes =
        handle === "error" ||
        PASS.has(source.step) ||
        (source.step === "flow.waitFor" && handle === "timeout");
      arriving.push(passes ? (inputs.get(source.id) ?? NONE) : (outputs[source.id] ?? NONE));
    }
    const input = isTrigger ? NONE : merged(arriving);
    inputs.set(node.id, input);
    const scope: Scope = {
      trigger: isTrigger ? NONE : merged(reaching),
      item: input,
      steps: { ...outputs },
    };
    const output = outputOf(node, scope);
    outputs[node.id] = output;
    triggers.set(node.id, isTrigger ? [output] : reaching);
    scopes.set(node.id, isTrigger ? { trigger: output, item: output, steps: {} } : scope);
  }
  for (const scope of scopes.values()) scope.steps = outputs;
  return { scopes };
}

function outputOf(node: GraphNode, scope: Scope): VT {
  const fixed = FIXED[node.step];
  if (fixed) return fixed;
  if (SAME.has(node.step)) return scope.item;
  switch (node.step) {
    case "trigger.manual":
      return obj({
        inputs: fieldsType(literal(node, "inputs")),
        requestedBy: PERSON,
        requestedAt: DATE,
      });
    case "trigger.call":
      return obj({ inputs: fieldsType(literal(node, "inputs")), parentRunId: TEXT });
    case "trigger.webhook":
      return obj({ body: fieldsType(literal(node, "body")), headers: DYN, receivedAt: DATE });
    case "logic.split":
    case "flow.loop":
      return elementOf(inferBinding(node.params.list, scope));
    case "logic.aggregate":
      return obj({ key: TEXT, count: INTEGER, items: list(scope.item) });
    case "flow.endLoop":
      return obj({ results: list(scope.item), count: INTEGER });
    case "logic.set":
      return obj(
        Object.fromEntries(
          assignments(literal(node, "fields")).map((field) => [
            field.name,
            inferBinding(field.value, scope),
          ]),
        ),
      );
    case "flow.waitFor": {
      const kind = literal(node, "event");
      return kind === "rsvp" ? EVENT : kind === "file" ? FILE : MAIL;
    }
    default:
      return NONE;
  }
}

function stepName(node: GraphNode): string {
  return node.title?.trim() || STEP_LABELS[node.step] || node.step;
}

function rewriteNode(node: GraphNode, scope: Scope): { node: GraphNode; ok: boolean } {
  let ok = true;
  const params: Record<string, Binding | undefined> = {};
  for (const [name, bound] of Object.entries(node.params)) {
    if (!bound) continue;
    const rewritten = rewriteBinding(bound, scope);
    ok &&= rewritten.ok;
    params[name] = rewritten.binding;
  }
  for (const name of ["fields", "inputs"] as const) {
    if (node.step !== "logic.set" && node.step !== "flow.call" && node.step !== "flow.return")
      continue;
    const bound = params[name];
    if (bound?.kind !== "literal" || !Array.isArray(bound.value)) continue;
    const entries = bound.value.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry) || !isBinding(entry.value)) {
        return entry;
      }
      const rewritten = rewriteBinding(entry.value, scope);
      ok &&= rewritten.ok;
      return { ...entry, value: bindingJson(rewritten.binding) };
    });
    params[name] = { kind: "literal", value: entries };
  }
  const cases = params.cases;
  if (node.step === "logic.switch" && cases?.kind === "literal" && Array.isArray(cases.value)) {
    params.cases = {
      kind: "literal",
      value: cases.value.map((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
        if (typeof entry.when !== "string") return entry;
        const rewritten = rewriteCel(entry.when, scope);
        ok &&= rewritten.ok;
        return rewritten.ok ? { ...entry, when: rewritten.cel } : entry;
      }),
    };
  }
  const include = params.include;
  if (node.step === "ai.ask" && include?.kind === "literal" && Array.isArray(include.value)) {
    const subject = inferBinding(params.subject ?? { kind: "expr", cel: "item" }, scope);
    const renames = subject.k === "cel" ? INCLUDE_RENAMES[subject.name] : undefined;
    if (renames) {
      params.include = {
        kind: "literal",
        value: include.value.map((key) => (typeof key === "string" ? (renames[key] ?? key) : key)),
      };
    }
  }
  return { node: { ...node, params }, ok };
}

function rewriteGraph(graph: Graph): { graph: Graph; stuck: string[] } {
  const { scopes } = analyze(graph);
  const stuck: string[] = [];
  const nodes = graph.nodes.map((node) => {
    const scope = scopes.get(node.id) ?? { trigger: NONE, item: NONE, steps: {} };
    const rewritten = rewriteNode(node, scope);
    if (!rewritten.ok) stuck.push(stepName(node));
    return rewritten.node;
  });
  let settings = graph.settings;
  const key = settings?.limit?.key;
  if (settings?.limit && typeof key === "string") {
    const first = graph.nodes.find((n) => n.step.startsWith("trigger."));
    const trigger = (first && scopes.get(first.id)?.trigger) ?? NONE;
    const rewritten = rewriteCel(key, { trigger, item: trigger, steps: {} });
    if (rewritten.ok) settings = { ...settings, limit: { ...settings.limit, key: rewritten.cel } };
    else stuck.push("the Per setting of Rate limit");
  }
  return { graph: { ...graph, nodes, ...(settings ? { settings } : {}) }, stuck };
}

type Value = Json;

function isObject(value: Value | undefined): value is { [key: string]: Json } {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isString(value: Value | undefined): value is string {
  return typeof value === "string";
}

function reshape(value: Value): Value {
  if (Array.isArray(value)) return value.map(reshape);
  if (!isObject(value)) return value;
  const own = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, reshape(v)]));
  if (isString(own.mailboxId) && isString(own.mailbox) && !("mailboxEmail" in own)) {
    const { mailbox, ...rest } = own;
    return { ...rest, mailboxEmail: mailbox };
  }
  if (
    isString(own.mailboxId) &&
    isString(own.messageId) &&
    isString(own.name) &&
    !("filename" in own)
  ) {
    const { name, ...rest } = own;
    return { ...rest, filename: name };
  }
  if (isString(own.accountId) && isString(own.calendarId) && "start" in own) {
    const { calendar, organizer, ...rest } = own;
    const next: { [key: string]: Json } = { ...rest };
    if (calendar !== undefined) next.calendarName = calendar;
    if (isString(organizer)) {
      if (organizer) next.organizer = { email: organizer };
    } else if (organizer !== undefined) next.organizer = organizer;
    return next;
  }
  if (isString(own.driveId) && "url" in own && !("webUrl" in own)) {
    const { url, ...rest } = own;
    return { ...rest, webUrl: url };
  }
  if (isString(own.addressBookId) && isString(own.bookId) && isString(own.name)) {
    const emails = Array.isArray(own.emails) ? own.emails : [];
    const phones = Array.isArray(own.phones) ? own.phones : [];
    return {
      ...own,
      name: { display: own.name },
      emails: emails.map((entry, index) =>
        isString(entry)
          ? index === 0
            ? { value: entry, primary: true }
            : { value: entry }
          : entry,
      ),
      phones: phones.map((entry) => (isString(entry) ? { value: entry } : entry)),
      addresses: Array.isArray(own.addresses) ? own.addresses : [],
      urls: Array.isArray(own.urls) ? own.urls : [],
      groupIds: Array.isArray(own.groupIds) ? own.groupIds : [],
    };
  }
  return own;
}

function toJson(value: unknown): Json | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return value;
  if (Array.isArray(value)) return value.map((item) => toJson(item) ?? null);
  if (typeof value === "object") {
    const out: { [key: string]: Json } = {};
    for (const [key, item] of Object.entries(value)) {
      const json = toJson(item);
      if (json !== undefined) out[key] = json;
    }
    return out;
  }
  return undefined;
}

function parse(text: unknown): Value | undefined {
  if (typeof text !== "string") return undefined;
  try {
    return toJson(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function bindingJson(bound: Binding): Json {
  if (bound.kind === "expr") return { kind: "expr", cel: bound.cel };
  if (bound.kind === "template") return { kind: "template", text: bound.text };
  return { kind: "literal", value: bound.value };
}

function isGraph(value: Value | undefined): value is Value & Graph {
  return (
    isObject(value) &&
    Array.isArray(value.nodes) &&
    Array.isArray(value.edges) &&
    value.nodes.every(
      (node) =>
        isObject(node) &&
        isString(node.id) &&
        isString(node.step) &&
        isObject(node.params) &&
        Object.values(node.params).every((bound) => isBinding(bound)),
    )
  );
}

function reshaped(text: unknown): string | null {
  const value = parse(text);
  if (value === undefined) return null;
  const next = JSON.stringify(reshape(value));
  return next === text ? null : next;
}

const MARKERS = ['"mailbox":', '"messageId":', '"calendarId":', '"driveId":', '"addressBookId":'];

function marked(column: string): string {
  return `(${MARKERS.map(() => `\`${column}\` LIKE ?`).join(" OR ")})`;
}

const LIKE_ARGS = MARKERS.map((marker) => `%${marker}%`);

async function valueUpdates(db: MigrationDb): Promise<InStatement[]> {
  const statements: InStatement[] = [];
  const tables: { table: string; columns: string[] }[] = [
    { table: "workflow", columns: ["samples"] },
    { table: "workflow_event", columns: ["payload"] },
    { table: "workflow_run", columns: ["input", "output"] },
    { table: "workflow_step_run", columns: ["input", "output"] },
  ];
  for (const { table, columns } of tables) {
    const where = columns.map(marked).join(" OR ");
    // oxlint-disable-next-line eslint/no-await-in-loop -- one table at a time keeps the rows in memory small
    const rows: Row[] = await db.read(
      `SELECT \`id\`, ${columns.map((c) => `\`${c}\``).join(", ")} FROM \`${table}\` WHERE ${where}`,
      columns.flatMap(() => LIKE_ARGS),
    );
    for (const row of rows) {
      for (const column of columns) {
        const next = reshaped(row[column]);
        if (next === null) continue;
        statements.push({
          sql: `UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`id\` = ?`,
          args: [next, String(row.id)],
        });
      }
    }
  }
  return statements;
}

function stopStatements(workflowId: string, reason: string, now: number): InStatement[] {
  return [
    {
      sql: "UPDATE `workflow` SET `enabled` = 0, `disabled_reason` = ?, `updated_at` = ? WHERE `id` = ?",
      args: [reason, now, workflowId],
    },
    {
      sql: "UPDATE `workflow_wait` SET `status` = 'cancelled' WHERE `status` = 'open' AND `run_id` IN (SELECT `id` FROM `workflow_run` WHERE `workflow_id` = ? AND `status` IN ('pending', 'waiting'))",
      args: [workflowId],
    },
    {
      sql: "UPDATE `workflow_step_run` SET `status` = 'skipped', `error` = 'Cancelled while waiting', `wake_at` = NULL WHERE `status` = 'waiting' AND `run_id` IN (SELECT `id` FROM `workflow_run` WHERE `workflow_id` = ? AND `status` IN ('pending', 'waiting'))",
      args: [workflowId],
    },
    {
      sql: "UPDATE `workflow_run` SET `status` = 'cancelled', `finished_at` = ? WHERE `workflow_id` = ? AND `status` IN ('pending', 'waiting')",
      args: [now, workflowId],
    },
  ];
}

function reasonFor(stuck: string[]): string {
  const names = [...new Set(stuck)].join(", ");
  return `Turned off by the upgrade that renamed mail, event, file and contact fields: update the expressions in ${names}, then turn it on again.`;
}

async function up(db: MigrationDb): Promise<void> {
  const now = Date.now();
  const revisions = await db.read(
    "SELECT r.`id`, r.`workflow_id`, r.`revision`, r.`graph`, w.`kind`, w.`revision` AS `current`, w.`enabled` FROM `workflow_revision` r JOIN `workflow` w ON w.`id` = r.`workflow_id`",
  );
  const statements: InStatement[] = [];
  for (const row of revisions) {
    const graph = parse(row.graph);
    if (!isGraph(graph)) continue;
    const { graph: next, stuck } = rewriteGraph(graph);
    const text = JSON.stringify(next);
    if (text !== row.graph) {
      statements.push({
        sql: "UPDATE `workflow_revision` SET `graph` = ? WHERE `id` = ?",
        args: [text, String(row.id)],
      });
    }
    const current = Number(row.revision) === Number(row.current);
    if (stuck.length > 0 && current && row.kind === "user" && Number(row.enabled) === 1) {
      statements.push(...stopStatements(String(row.workflow_id), reasonFor(stuck), now));
    }
  }
  statements.push(...(await valueUpdates(db)));
  await db.apply(statements);
}

export default { id: ID, up } satisfies Migration;
