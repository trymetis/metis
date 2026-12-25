import { type Client, createClient, type InStatement } from "@libsql/client";
import { z } from "zod";

import { loadConfigFile } from "@/config/from-file";
import { inBatches, type Migration, type MigrationDb } from "@/db/migrations";

const DISCOVERY_TOOL = "__lazy__tool__discovery__";
const PROBLEMS_SHOWN = 20;

const configFileSchema = z.object({
  db: z
    .object({
      mastra: z.object({ url: z.string().optional(), authToken: z.string().optional() }).optional(),
    })
    .optional(),
});

function oldDatabase(): { url: string; authToken?: string } | null {
  const file = configFileSchema.optional().parse(loadConfigFile())?.db?.mastra;
  const url = process.env.MASTRA_DATABASE_URL || file?.url;
  const authToken = process.env.MASTRA_DATABASE_AUTH_TOKEN || file?.authToken;
  return url ? { url, ...(authToken ? { authToken } : {}) } : null;
}

const json = z.string().transform((value, ctx): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    ctx.addIssue({ code: "custom", message: "not readable JSON" });
    return z.NEVER;
  }
});

const threadSchema = z.object({
  id: z.string(),
  resourceId: z.string(),
  title: z.string(),
  metadata: json.pipe(
    z.object({
      workspaceId: z.string(),
      draftTitle: z.string().nullish(),
      pinnedAt: z.string().nullish(),
    }),
  ),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const storedMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: json.pipe(
    z.object({
      format: z.literal(2),
      parts: z.array(z.looseObject({ type: z.string() })),
      metadata: z
        .object({ pendingToolApprovals: z.record(z.string(), z.unknown()).optional() })
        .optional(),
    }),
  ),
  createdAt: z.iso.datetime(),
});

const call = { toolCallId: z.string(), toolName: z.string(), args: z.unknown() };

const partSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("step-start") }),
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({
    type: z.literal("reasoning"),
    details: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    providerMetadata: z
      .object({
        anthropic: z
          .object({ signature: z.string().optional(), redactedData: z.string().optional() })
          .optional(),
      })
      .optional(),
  }),
  z.object({
    type: z.literal("tool-invocation"),
    toolInvocation: z.discriminatedUnion("state", [
      z.object({ ...call, state: z.enum(["partial-call", "approval-requested"]) }),
      z.object({ ...call, state: z.enum(["call", "approval-responded"]) }),
      z.object({
        ...call,
        state: z.literal("result"),
        result: z.unknown(),
        isError: z.boolean().optional(),
      }),
      z.object({ ...call, state: z.literal("output-error"), errorText: z.string() }),
      z.object({
        ...call,
        state: z.literal("output-denied"),
        approval: z.object({ reason: z.string().optional() }).optional(),
      }),
    ]),
  }),
]);

function reasonOf(error: z.ZodError): string {
  return error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`).join(", ");
}

type Part = z.infer<typeof partSchema>;
type Invocation = Extract<Part, { type: "tool-invocation" }>["toolInvocation"];

const toolSearchSchema = z.object({
  args: z.object({ query: z.string() }),
  result: z.object({
    results: z.array(z.object({ name: z.string(), description: z.string() })),
    loaded: z.array(z.string()).default([]),
  }),
});

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface Message {
  id?: string;
  role: "user" | "assistant" | "tool";
  content: string | null;
  createdAt: string;
  toolCallId?: string;
  toolCalls?: ToolCall[];
  thinking?: { content: string; signature?: string; redacted?: true }[];
  metadata?: { tanstack: { toolResultOutcome: "denied" | "cancelled" } };
  error?: string;
}

type ToolResult = Pick<Message, "content" | "error" | "metadata">;

function failed(error: string): ToolResult {
  return { content: JSON.stringify({ error }), error };
}

function toolResult(invocation: Invocation): ToolResult {
  switch (invocation.state) {
    case "result": {
      const content = JSON.stringify(invocation.result ?? null);
      return invocation.isError ? { content, error: content } : { content };
    }
    case "output-error":
      return failed(invocation.errorText);
    case "output-denied": {
      const reason = invocation.approval?.reason;
      return {
        content: JSON.stringify({ declined: true, ...(reason ? { reason } : {}) }),
        metadata: { tanstack: { toolResultOutcome: "denied" } },
      };
    }
    case "partial-call":
    case "approval-requested":
      return {
        content: JSON.stringify({ error: "This was never run." }),
        metadata: { tanstack: { toolResultOutcome: "cancelled" } },
      };
    case "call":
    case "approval-responded":
      return failed("This stopped before it finished, so its result is not known.");
  }
}

function toolCall(invocation: Invocation): { call: ToolCall; result: ToolResult } {
  const search =
    invocation.toolName === "search_tools"
      ? toolSearchSchema.safeParse(invocation).data
      : undefined;
  const name = search ? DISCOVERY_TOOL : invocation.toolName;
  const tools = search?.result.results.filter((tool) => search.result.loaded.includes(tool.name));
  return {
    call: {
      id: invocation.toolCallId,
      type: "function",
      function: { name, arguments: JSON.stringify(invocation.args ?? {}) },
    },
    result: tools
      ? {
          content: JSON.stringify({
            tools: tools.map(({ name: tool, description }) => ({ name: tool, description })),
          }),
        }
      : toolResult(invocation),
  };
}

function thinkingOf(part: Extract<Part, { type: "reasoning" }>): NonNullable<Message["thinking"]> {
  const { signature, redactedData } = part.providerMetadata?.anthropic ?? {};
  if (redactedData) return [{ content: "", signature: redactedData, redacted: true }];
  const content = part.details.map((detail) => detail.text).join("");
  return content || signature ? [{ content, ...(signature ? { signature } : {}) }] : [];
}

function modelCalls(parts: Part[]): Part[][] {
  const steps: Part[][] = [[]];
  for (const part of parts) {
    const isAfterCall = steps.at(-1)?.at(-1)?.type === "tool-invocation";
    if (part.type === "step-start" || (isAfterCall && part.type !== "tool-invocation")) {
      steps.push([]);
    }
    if (part.type !== "step-start") steps.at(-1)?.push(part);
  }
  return steps.filter((step) => step.length > 0);
}

function waitingAsRequested(part: Part, waiting: Record<string, unknown>): Part {
  if (part.type !== "tool-invocation" || part.toolInvocation.state !== "call") return part;
  const { toolInvocation } = part;
  return toolInvocation.toolCallId in waiting
    ? { ...part, toolInvocation: { ...toolInvocation, state: "approval-requested" } }
    : part;
}

function assistantMessages(id: string, createdAt: string, parts: Part[]): Message[] {
  return modelCalls(parts).flatMap((step, index): Message[] => {
    const text = step.flatMap((part) => (part.type === "text" ? part.text : [])).join("");
    const thinking = step.flatMap((part) => (part.type === "reasoning" ? thinkingOf(part) : []));
    const calls = step.flatMap((part) =>
      part.type === "tool-invocation" ? toolCall(part.toolInvocation) : [],
    );
    if (!text && thinking.length === 0 && calls.length === 0) return [];
    return [
      {
        id: index === 0 ? id : `${id}-${index}`,
        role: "assistant",
        content: text || null,
        createdAt,
        ...(calls.length > 0 ? { toolCalls: calls.map(({ call: made }) => made) } : {}),
        ...(thinking.length > 0 ? { thinking } : {}),
      },
      ...calls.map(({ call: made, result }): Message => ({
        role: "tool",
        toolCallId: made.id,
        createdAt,
        ...result,
      })),
    ];
  });
}

function convertMessage(row: unknown): { messages: Message[]; problems: string[] } {
  const stored = storedMessageSchema.safeParse(row);
  if (!stored.success) return { messages: [], problems: [reasonOf(stored.error)] };
  const { id, role, content, createdAt } = stored.data;
  const waiting = content.metadata?.pendingToolApprovals ?? {};
  const problems: string[] = [];
  const parts = content.parts.flatMap((part): Part[] => {
    const known = partSchema.safeParse(part);
    if (known.success && (role === "assistant" || known.data.type === "text")) {
      return [waitingAsRequested(known.data, waiting)];
    }
    problems.push(`its "${part.type}" part is not one this release can read`);
    return [];
  });
  if (role === "assistant") return { messages: assistantMessages(id, createdAt, parts), problems };
  const text = parts.flatMap((part) => (part.type === "text" ? part.text : [])).join("\n");
  return { messages: text ? [{ id, role, content: text, createdAt }] : [], problems };
}

async function storedMessages(mastra: Client, threadId: string): Promise<unknown[]> {
  const sizes = await mastra.execute({
    sql: "SELECT rowid AS `row`, length(CAST(`content` AS BLOB)) AS `bytes` FROM `mastra_messages` WHERE `thread_id` = ? ORDER BY `createdAt`, rowid",
    args: [threadId],
  });
  const rows: unknown[] = [];
  for (const batch of inBatches(sizes.rows, (row) => Number(row.bytes))) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one page at a time keeps each reply under the server's response limit
    const found = await mastra.execute({
      sql: `SELECT \`id\`, \`role\`, \`content\`, \`createdAt\` FROM \`mastra_messages\` WHERE rowid IN (${batch.map(() => "?").join(", ")}) ORDER BY \`createdAt\`, rowid`,
      args: batch.map((row) => row.row ?? null),
    });
    rows.push(...found.rows);
  }
  return rows;
}

async function writeThread(
  db: MigrationDb,
  thread: z.infer<typeof threadSchema>,
  messages: Message[],
): Promise<void> {
  const { id, resourceId, title, metadata, createdAt, updatedAt } = thread;
  const statements: Exclude<InStatement, string>[] = [
    {
      sql: "INSERT INTO `assistant_thread` (`id`, `workspace_id`, `user_id`, `title`, `draft_title`, `pinned`, `created_at`, `updated_at`) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      args: [
        id,
        metadata.workspaceId,
        resourceId,
        title || null,
        metadata.draftTitle || null,
        metadata.pinnedAt ? 1 : 0,
        Date.parse(createdAt),
        Date.parse(updatedAt),
      ],
    },
    ...messages.map((message, position) => ({
      sql: "INSERT INTO `assistant_message` (`thread_id`, `position`, `message`) VALUES (?, ?, ?)",
      args: [id, position, JSON.stringify(message)],
    })),
  ];
  for (const batch of inBatches(statements, (statement) => JSON.stringify(statement).length)) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one batch at a time keeps each request under the server's size limit
    await db.write(batch);
  }
}

async function copyThreads(db: MigrationDb, mastra: Client): Promise<string[]> {
  const users = new Set((await db.read("SELECT `id` FROM `user`")).map((row) => row.id));
  const workspaces = new Set((await db.read("SELECT `id` FROM `workspace`")).map((row) => row.id));
  const { rows } = await mastra.execute(
    "SELECT `id`, `resourceId`, `title`, json(`metadata`) AS `metadata`, `createdAt`, `updatedAt` FROM `mastra_threads` ORDER BY `createdAt`, `id`",
  );
  const problems: string[] = [];
  for (const row of rows) {
    const thread = threadSchema.safeParse(row);
    if (!thread.success) {
      problems.push(`chat ${JSON.stringify(row.id)}: ${reasonOf(thread.error)}`);
      continue;
    }
    const { id, resourceId, metadata } = thread.data;
    if (!users.has(resourceId) || !workspaces.has(metadata.workspaceId)) {
      problems.push(`chat ${id}: its user or workspace no longer exists`);
      continue;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- one thread at a time keeps the messages in memory small
    const stored = await storedMessages(mastra, id);
    const converted = stored.map((message) => {
      const { messages, problems: found } = convertMessage(message);
      const messageId = z.object({ id: z.unknown() }).parse(message).id;
      problems.push(
        ...found.map((problem) => `chat ${id}, message ${JSON.stringify(messageId)}: ${problem}`),
      );
      return messages;
    });
    // oxlint-disable-next-line eslint/no-await-in-loop -- one thread at a time keeps the messages in memory small
    await writeThread(db, thread.data, converted.flat());
  }
  return problems;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function openOldDatabase(source: { url: string; authToken?: string }): Promise<Client> {
  try {
    const mastra = createClient(source);
    await mastra.execute("SELECT 1");
    return mastra;
  } catch (err) {
    throw new Error(
      `the assistant's old database at MASTRA_DATABASE_URL could not be read, so its chats were not copied: ${messageOf(err)}. Make it reachable and run this again, or remove MASTRA_DATABASE_URL to go on without the old chats`,
      { cause: err },
    );
  }
}

async function hasChats(mastra: Client): Promise<boolean> {
  const found = await mastra.execute(
    "SELECT 1 FROM `sqlite_master` WHERE `type` = 'table' AND `name` = 'mastra_threads'",
  );
  return found.rows.length > 0;
}

function warningOf(problems: string[]): string {
  const more = problems.length - PROBLEMS_SHOWN;
  return [
    "The assistant's chats were copied into the app database, except for what is listed here. The database at MASTRA_DATABASE_URL still has all of it.",
    ...problems.slice(0, PROBLEMS_SHOWN),
    ...(more > 0 ? [`and ${more} more`] : []),
  ].join("\n");
}

export default {
  id: "0021_mastra_threads",
  async up(db) {
    await db.write(["DELETE FROM `assistant_message`", "DELETE FROM `assistant_thread`"]);
    const hasUsers = (await db.read("SELECT 1 FROM `user` LIMIT 1")).length > 0;
    const source = hasUsers ? oldDatabase() : null;
    if (source) {
      const mastra = await openOldDatabase(source);
      try {
        const problems = (await hasChats(mastra)) ? await copyThreads(db, mastra) : [];
        if (problems.length > 0) db.warn(warningOf(problems));
      } finally {
        mastra.close();
      }
    }
    await db.apply([]);
  },
} satisfies Migration;
