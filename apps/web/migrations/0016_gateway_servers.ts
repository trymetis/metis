import crypto from "node:crypto";

import type { InStatement } from "@libsql/client";

import type { Migration, MigrationDb, Row } from "@/db/migrations";

const ID = "0016_gateway_servers";
const BACKENDS = ["cloudflare", "resend", "ses"] as const;
type Backend = (typeof BACKENDS)[number];
const BACKEND_LABELS: Record<Backend, string> = {
  cloudflare: "Cloudflare",
  resend: "Resend",
  ses: "Amazon SES",
};
const OLD_SECTIONS = new Set(["cloudflareServers", "resendServers", "sesServers"]);
const NEW_SECTION = "gatewayServers";
const NAME_MAX = 64;
const CLI_PREFIX = "metis-";
const PROVIDER_TERM = /\b(provider:"?)(cloudflare|resend|ses)\b/gi;
const PROVIDER_LITERAL = /(["'])(cloudflare|resend|ses)\1/g;
const TEMPLATE_PART = /\{\{([\s\S]+?)\}\}/g;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Entry = { [key: string]: Json };
type Moved = { id: string; name: string };

const CIPHER_PREFIX = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const KEY_BYTES = 32;
let cachedKey: Buffer | null = null;

function key(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = Buffer.from(process.env.METIS_ENCRYPTION_KEY ?? "", "base64");
  if (raw.length !== KEY_BYTES) {
    throw new Error(
      "METIS_ENCRYPTION_KEY must be 32 bytes, base64-encoded, to move the gateway servers and connections",
    );
  }
  cachedKey = raw;
  return raw;
}

function seal(plaintext: string): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key(), iv);
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [
    CIPHER_PREFIX,
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    body.toString("base64"),
  ].join(":");
}

function open(stored: string, column: string): string {
  const [version, ivB64, tagB64, bodyB64] = stored.split(":");
  if (version !== CIPHER_PREFIX || !ivB64 || !tagB64 || !bodyB64) {
    throw new Error(`${column} is not sealed with ${CIPHER_PREFIX}`);
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, key(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(bodyB64, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function isObject(value: unknown): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBackend(value: unknown): value is Backend {
  return typeof value === "string" && (BACKENDS as readonly string[]).includes(value);
}

function toJson(value: unknown): Json | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return value;
  if (Array.isArray(value)) return value.map((item) => toJson(item) ?? null);
  if (typeof value === "object") {
    const out: { [key: string]: Json } = {};
    for (const [name, item] of Object.entries(value)) {
      const json = toJson(item);
      if (json !== undefined) out[name] = json;
    }
    return out;
  }
  return undefined;
}

function parse(text: unknown): Json | undefined {
  if (typeof text !== "string") return undefined;
  try {
    return toJson(JSON.parse(text));
  } catch {
    return undefined;
  }
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function entryId(provider: string, name: string): string {
  return crypto
    .createHash("sha256")
    .update(`${provider}|${name}`, "utf8")
    .digest("hex")
    .slice(0, 16);
}

function accountId(email: string, server: string): string {
  return crypto
    .createHash("sha256")
    .update(`${email.trim().toLowerCase()}|${server.trim().toLowerCase()}`)
    .digest("hex");
}

function freeName(name: string, backend: Backend, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ` (${BACKEND_LABELS[backend]})` : ` (${BACKEND_LABELS[backend]} ${n})`;
    const candidate = `${name.slice(0, NAME_MAX - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function slug(domain: string): string {
  return domain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function newId(
  backend: Backend,
  oldId: string,
  entry: Entry,
  oldName: string,
  name: string,
): string {
  if (oldId === entryId(backend, oldName)) return entryId("gateway", name);
  if (oldId.startsWith(CLI_PREFIX) && typeof entry.domain === "string") {
    return `${CLI_PREFIX}gateway-${slug(entry.domain)}`;
  }
  return oldId;
}

function freeId(id: string, backend: Backend, taken: Set<string>): string {
  if (!taken.has(id)) return id;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? `-${backend}` : `-${backend}-${n}`;
    const candidate = `${id.slice(0, NAME_MAX - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function moveKey(backend: Backend, by: "id" | "name", value: string): string {
  return `${backend}\u0000${by}\u0000${value}`;
}

function mergeServers(servers: { [key: string]: Json }): {
  servers: { [key: string]: Json };
  moved: Map<string, Moved>;
} {
  const merged: Entry[] = [];
  const moved = new Map<string, Moved>();
  const names = new Set<string>();
  const ids = new Set<string>();
  const existing = servers.gateway;
  for (const entry of Array.isArray(existing) ? existing : []) {
    if (!isObject(entry)) continue;
    merged.push(entry);
    if (typeof entry.name === "string") names.add(entry.name);
    if (typeof entry.id === "string") ids.add(entry.id);
  }
  for (const backend of BACKENDS) {
    const list = servers[backend];
    for (const entry of Array.isArray(list) ? list : []) {
      if (!isObject(entry) || typeof entry.name !== "string") continue;
      const oldId = typeof entry.id === "string" ? entry.id : entryId(backend, entry.name);
      const name = freeName(entry.name, backend, names);
      const id = freeId(newId(backend, oldId, entry, entry.name, name), backend, ids);
      names.add(name);
      ids.add(id);
      merged.push({ ...entry, id, name, logo: entry.logo ?? backend });
      moved.set(moveKey(backend, "id", oldId), { id, name });
      moved.set(moveKey(backend, "name", entry.name), { id, name });
    }
  }
  const next: { [key: string]: Json } = {};
  for (const [section, value] of Object.entries(servers)) {
    if (!isBackend(section) && section !== "gateway") next[section] = value;
  }
  next.gateway = merged;
  return { servers: next, moved };
}

function renameSections(changed: unknown): string | null {
  const keys = parse(changed);
  if (!Array.isArray(keys) || !keys.some((k) => typeof k === "string" && OLD_SECTIONS.has(k))) {
    return null;
  }
  const next = [
    ...new Set(keys.map((k) => (typeof k === "string" && OLD_SECTIONS.has(k) ? NEW_SECTION : k))),
  ];
  return JSON.stringify(next);
}

async function configUpdates(db: MigrationDb): Promise<{
  statements: InStatement[];
  moved: Map<string, Moved>;
}> {
  const statements: InStatement[] = [];
  let current = new Map<string, Moved>();
  const rows = await db.read(
    "SELECT `version`, `is_current`, `servers`, `changed_keys` FROM `instance_config`",
  );
  for (const row of rows) {
    const servers = parse(open(String(row.servers), "instance_config.servers"));
    const merged = mergeServers(isObject(servers) ? servers : {});
    if (Number(row.is_current) === 1) current = merged.moved;
    const changed = renameSections(row.changed_keys);
    statements.push({
      sql: "UPDATE `instance_config` SET `servers` = ?, `changed_keys` = coalesce(?, `changed_keys`) WHERE `version` = ?",
      args: [seal(JSON.stringify(merged.servers)), changed, Number(row.version)],
    });
  }
  return { statements, moved: current };
}

async function connectionUpdates(
  db: MigrationDb,
  moved: Map<string, Moved>,
): Promise<InStatement[]> {
  const statements: InStatement[] = [];
  const rows = await db.read(
    "SELECT `id`, `provider`, `email`, `credentials`, `server`, `server_name`, `provider_account_id` FROM `connection` WHERE `provider` IN ('cloudflare', 'resend', 'ses')",
  );
  for (const row of rows) {
    const backend = row.provider;
    if (!isBackend(backend) || typeof row.credentials !== "string") continue;
    const credentials = parse(open(row.credentials, "connection.credentials"));
    if (!isObject(credentials)) continue;
    const serverId = typeof credentials.serverId === "string" ? credentials.serverId : null;
    const serverName = typeof credentials.server === "string" ? credentials.server : null;
    const target =
      (serverId ? moved.get(moveKey(backend, "id", serverId)) : undefined) ??
      (serverName && !serverId ? moved.get(moveKey(backend, "name", serverName)) : undefined);
    const next: { [key: string]: Json } = { ...credentials, provider: "gateway" };
    if (target) {
      next.serverId = target.id;
      next.server = target.name;
    }
    const renamed = target !== undefined && target.name !== serverName;
    statements.push({
      sql: "UPDATE `connection` SET `provider` = 'gateway', `credentials` = ?, `server` = ?, `server_name` = ?, `provider_account_id` = ? WHERE `id` = ?",
      args: [
        seal(JSON.stringify(next)),
        target ? target.id : textOrNull(row.server),
        target ? target.name : textOrNull(row.server_name),
        renamed ? accountId(String(row.email), target.name) : String(row.provider_account_id),
        String(row.id),
      ],
    });
  }
  return statements;
}

function rewriteTerms(text: string): string {
  return text.replace(PROVIDER_TERM, (_, prefix: string) => `${prefix}gateway`);
}

function rewriteExpression(cel: string): string {
  if (!/\.\s*\??\s*provider\b/.test(cel)) return rewriteTerms(cel);
  return rewriteTerms(cel).replace(
    PROVIDER_LITERAL,
    (_, quote: string) => `${quote}gateway${quote}`,
  );
}

function rewriteTemplate(text: string): string {
  return rewriteTerms(text).replace(
    TEMPLATE_PART,
    (_, cel: string) => `{{${rewriteExpression(cel)}}}`,
  );
}

function rewriteGraph(value: Json): Json {
  if (typeof value === "string") return rewriteTerms(value);
  if (Array.isArray(value)) return value.map(rewriteGraph);
  if (!isObject(value)) return value;
  if (value.kind === "expr" && typeof value.cel === "string") {
    return { ...value, cel: rewriteExpression(value.cel) };
  }
  if (value.kind === "template" && typeof value.text === "string") {
    return { ...value, text: rewriteTemplate(value.text) };
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewriteGraph(v)]));
}

function rewriteValue(value: Json): Json {
  if (Array.isArray(value)) return value.map(rewriteValue);
  if (isObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        k === "provider" && isBackend(v) ? "gateway" : rewriteValue(v),
      ]),
    );
  }
  return value;
}

function rewritten(text: unknown, rewrite: (value: Json) => Json): string | null {
  const value = parse(text);
  if (value === undefined) return null;
  const next = JSON.stringify(rewrite(value));
  return next === JSON.stringify(value) ? null : next;
}

const VALUE_MARKERS = BACKENDS.map((backend) => `%"provider":"${backend}"%`);

async function valueUpdates(db: MigrationDb): Promise<InStatement[]> {
  const statements: InStatement[] = [];
  const tables: { table: string; columns: string[] }[] = [
    { table: "workflow", columns: ["samples"] },
    { table: "workflow_event", columns: ["payload"] },
    { table: "workflow_run", columns: ["input", "output"] },
    { table: "workflow_step_run", columns: ["input", "output"] },
  ];
  for (const { table, columns } of tables) {
    const where = columns
      .map((column) => `(${VALUE_MARKERS.map(() => `\`${column}\` LIKE ?`).join(" OR ")})`)
      .join(" OR ");
    // oxlint-disable-next-line eslint/no-await-in-loop -- one table at a time keeps the rows in memory small
    const rows: Row[] = await db.read(
      `SELECT \`id\`, ${columns.map((c) => `\`${c}\``).join(", ")} FROM \`${table}\` WHERE ${where}`,
      columns.flatMap(() => VALUE_MARKERS),
    );
    for (const row of rows) {
      for (const column of columns) {
        const next = rewritten(row[column], rewriteValue);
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

async function graphUpdates(db: MigrationDb): Promise<InStatement[]> {
  const rows = await db.read(
    "SELECT `id`, `graph` FROM `workflow_revision` WHERE `graph` LIKE '%provider%'",
  );
  return rows.flatMap((row): InStatement[] => {
    const next = rewritten(row.graph, rewriteGraph);
    return next === null
      ? []
      : [
          {
            sql: "UPDATE `workflow_revision` SET `graph` = ? WHERE `id` = ?",
            args: [next, String(row.id)],
          },
        ];
  });
}

async function searchUpdates(db: MigrationDb): Promise<InStatement[]> {
  const rows = await db.read(
    "SELECT `id`, `query` FROM `saved_search` WHERE `query` LIKE '%provider:%'",
  );
  return rows.flatMap((row): InStatement[] => {
    const query = String(row.query);
    const next = query.replace(PROVIDER_TERM, (_, prefix: string) => `${prefix}gateway`);
    return next === query
      ? []
      : [
          {
            sql: "UPDATE `saved_search` SET `query` = ? WHERE `id` = ?",
            args: [next, String(row.id)],
          },
        ];
  });
}

async function up(db: MigrationDb): Promise<void> {
  const config = await configUpdates(db);
  await db.apply([
    ...config.statements,
    ...(await connectionUpdates(db, config.moved)),
    ...(await valueUpdates(db)),
    ...(await graphUpdates(db)),
    ...(await searchUpdates(db)),
  ]);
}

export default { id: ID, up } satisfies Migration;
