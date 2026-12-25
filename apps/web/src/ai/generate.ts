import "server-only";
import {
  type AnyTextAdapter,
  chat,
  maxIterations,
  type ModelMessage,
  type SystemPrompt,
} from "@tanstack/ai";
import { z } from "zod";

import { takesJsonSchema } from "@/services/llm";

import { meterRun, type RunMeter } from "./token-usage";
import type { AiUsageFeature } from "./usage-features";

export interface GenerateOptions {
  adapter: AnyTextAdapter;
  feature: AiUsageFeature | "thread-title";
  instructions: string;
  prompt: string | ModelMessage[];
  modelOptions?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface GeneratedText extends RunMeter {
  text: string;
}

export type GeneratedObject<T> = RunMeter & ({ ok: true; object: T } | { ok: false; error: Error });

function request(options: GenerateOptions, meter: RunMeter) {
  const abortController = new AbortController();
  const { signal } = options;
  if (signal?.aborted) abortController.abort(signal.reason);
  else
    signal?.addEventListener("abort", () => abortController.abort(signal.reason), { once: true });
  const systemPrompts: SystemPrompt[] = [options.instructions];
  return {
    adapter: options.adapter,
    threadId: options.feature,
    systemPrompts,
    messages:
      typeof options.prompt === "string"
        ? [{ role: "user" as const, content: options.prompt }]
        : options.prompt,
    agentLoopStrategy: maxIterations(1),
    promptCache: "none" as const,
    middleware: [meterRun(meter)],
    abortController,
    debug: false,
  };
}

export async function generateText(options: GenerateOptions): Promise<GeneratedText> {
  const meter: RunMeter = { calls: 0 };
  const { text } = await chat({
    ...request(options, meter),
    modelOptions: options.modelOptions,
    stream: false,
  });
  options.signal?.throwIfAborted();
  return { ...meter, text };
}

const UNUSABLE_ANSWER_CODES = new Set(["max_tokens", "parse-error", "empty-response", "refusal"]);

function isUnusableAnswer(err: unknown): err is Error {
  if (!(err instanceof Error) || !("code" in err) || typeof err.code !== "string") return false;
  return err.code.startsWith("structured-output-") || UNUSABLE_ANSWER_CODES.has(err.code);
}

const FENCED = /^```(?:json)?\s*([\s\S]*?)\s*(?:```)?$/;

async function generateJson<S extends z.ZodType>(
  options: GenerateOptions & { schema: S },
): Promise<GeneratedObject<z.output<S>>> {
  const { text, ...meter } = await generateText({
    ...options,
    instructions: `${options.instructions}\n\nAnswer with only a JSON object that matches this JSON Schema:\n${JSON.stringify(z.toJSONSchema(options.schema))}`,
    modelOptions: { ...options.modelOptions, response_format: { type: "json_object" } },
  });
  const answer = text.trim();
  try {
    const object = options.schema.parse(JSON.parse(FENCED.exec(answer)?.[1] ?? answer));
    return { ...meter, ok: true, object };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ...meter, ok: false, error: new Error(`The model's JSON is unusable: ${reason}`) };
  }
}

export async function generateObject<S extends z.ZodType>(
  options: GenerateOptions & { schema: S },
): Promise<GeneratedObject<z.output<S>>> {
  if (!takesJsonSchema()) return generateJson(options);
  const meter: RunMeter = { calls: 0 };
  try {
    const object: unknown = await chat({
      ...request(options, meter),
      modelOptions: options.modelOptions,
      outputSchema: options.schema,
    });
    return { ...meter, ok: true, object: options.schema.parse(object) };
  } catch (err) {
    options.signal?.throwIfAborted();
    if (isUnusableAnswer(err)) return { ...meter, ok: false, error: err };
    throw err;
  }
}
