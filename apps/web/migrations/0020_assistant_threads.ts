import type { InStatement } from "@libsql/client";
import { z } from "zod";

import { inBatches, type Migration, type MigrationDb } from "@/db/migrations";

const TABLES = [
  "CREATE TABLE `assistant_thread` (\n\t`id` text PRIMARY KEY NOT NULL,\n\t`workspace_id` text NOT NULL,\n\t`user_id` text NOT NULL,\n\t`title` text,\n\t`draft_title` text,\n\t`pinned` integer DEFAULT false NOT NULL,\n\t`archived` integer DEFAULT false NOT NULL,\n\t`created_at` integer NOT NULL,\n\t`updated_at` integer NOT NULL,\n\tFOREIGN KEY (`workspace_id`) REFERENCES `workspace`(`id`) ON UPDATE no action ON DELETE cascade,\n\tFOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade\n)",
  "CREATE INDEX `assistant_thread_owner_idx` ON `assistant_thread` (`user_id`,`workspace_id`,`updated_at`)",
  "CREATE INDEX `assistant_thread_workspace_idx` ON `assistant_thread` (`workspace_id`)",
  "CREATE TABLE `assistant_message` (\n\t`thread_id` text NOT NULL,\n\t`position` integer NOT NULL,\n\t`message` text NOT NULL,\n\tPRIMARY KEY(`thread_id`, `position`),\n\tFOREIGN KEY (`thread_id`) REFERENCES `assistant_thread`(`id`) ON UPDATE no action ON DELETE cascade\n)",
];

const probabilities = z.record(z.string(), z.number());

const oldAnswerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("boolean"), probability: z.number() }),
  z.strictObject({ type: z.literal("choice"), probabilities }),
  z.strictObject({ type: z.literal("score"), score: z.number(), probabilities }),
  z.strictObject({ type: z.literal("refusal") }),
]);

const askResultSchema = z.strictObject({
  answered: z.boolean(),
  question: z.looseObject({
    type: z.enum(["boolean", "choice", "score"]),
    levels: z
      .array(z.looseObject({ name: z.string(), description: z.string().optional() }))
      .default([]),
  }),
  answer: oldAnswerSchema,
  model: z.string(),
});

type AskResult = z.infer<typeof askResultSchema>;

function convertAnswer({ answer, question }: AskResult) {
  if (answer.type === "refusal") return null;
  if (answer.type === "boolean") return { ...answer, value: answer.probability >= 0.5 };
  const [first, ...others] = Object.entries(answer.probabilities);
  if (!first) return null;
  const [key, probability] = others.reduce(
    (best, next) => (next[1] > best[1] ? next : best),
    first,
  );
  const top = { value: key, probability, confidence: probability };
  if (answer.type === "choice") return { ...answer, ...top };
  const legend = Object.fromEntries(
    question.levels.map(({ name, description }, index) => [
      String(index),
      description ? `${name}: ${description}` : name,
    ]),
  );
  return { ...answer, ...top, value: legend[key] ?? key, legend };
}

function convertAnswers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(convertAnswers);
  if (value === null || typeof value !== "object") return value;
  const asked = askResultSchema.safeParse(value);
  if (asked.success) return { ...value, answer: convertAnswer(asked.data) };
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, convertAnswers(item)]),
  );
}

const ANSWER_COLUMNS = [
  ["workflow", "samples"],
  ["workflow_event", "payload"],
  ["workflow_run", "input"],
  ["workflow_run", "output"],
  ["workflow_step_run", "input"],
  ["workflow_step_run", "output"],
] as const;
const rowSizesSchema = z.array(z.object({ id: z.string(), bytes: z.number() }));
const rowsSchema = z.array(z.object({ id: z.string(), value: z.string() }));

async function answerUpdates(
  db: MigrationDb,
  table: string,
  column: string,
): Promise<InStatement[]> {
  const sizes = rowSizesSchema.parse(
    await db.read(
      `SELECT \`id\`, length(CAST(\`${column}\` AS BLOB)) AS \`bytes\` FROM \`${table}\` WHERE \`${column}\` LIKE '%"answered":%'`,
    ),
  );
  const updates: InStatement[] = [];
  for (const batch of inBatches(sizes, (row) => row.bytes)) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one batch at a time keeps each reply under the server's response limit
    const found = await db.read(
      `SELECT \`id\`, \`${column}\` AS \`value\` FROM \`${table}\` WHERE \`id\` IN (${batch.map(() => "?").join(", ")})`,
      batch.map((row) => row.id),
    );
    for (const { id, value } of rowsSchema.parse(found)) {
      const next = JSON.stringify(convertAnswers(JSON.parse(value)));
      if (next === value) continue;
      updates.push({
        sql: `UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`id\` = ?`,
        args: [next, id],
      });
    }
  }
  return updates;
}

const RESTART_AGENTS =
  "UPDATE `workflow_step_run` SET `state` = NULL WHERE json_type(`state`, '$.messages') = 'array'";

export default {
  id: "0020_assistant_threads",
  async up(db) {
    const updates = await Promise.all(
      ANSWER_COLUMNS.map(([table, column]) => answerUpdates(db, table, column)),
    );
    await db.apply([...TABLES, ...updates.flat(), RESTART_AGENTS]);
  },
} satisfies Migration;
