import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import type { Written } from "@metis/screenshots/browser";
import {
  capturedBy,
  type PageEntry,
  readLists,
  type TerminalEntry,
} from "@metis/screenshots/entries";
import { z } from "zod";

export const ROOT = join(import.meta.dirname, "..");
export const CAPTURE = join(ROOT, "capture");
export const OUT = join(CAPTURE, "images");
export const STACKS = ["web", "cli"] as const;
export type Stack = (typeof STACKS)[number];
export const THEMES = [
  { theme: "light", suffix: "" },
  { theme: "dark", suffix: "-dark" },
] as const;

const imageSchema = z
  .object({
    file: z.string(),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    bytes: z.number().int().positive(),
  })
  .strict();

const stateSchema = z
  .object({
    version: z.literal(1),
    stack: z.enum(STACKS),
    images: z.record(z.string(), imageSchema),
  })
  .strict();

type State = z.infer<typeof stateSchema>;
export type CapturedImage = z.infer<typeof imageSchema> & { name: string };

export interface DocsEntries {
  shots: PageEntry[];
  frozen: PageEntry[];
  terminals: TerminalEntry[];
}

export function docsEntries(
  stacks: readonly Stack[],
  picked: (name: string) => boolean = () => true,
) {
  const lists = readLists();
  const pages = lists.pages.filter((s) => capturedBy(s.target, "docs") && picked(s.name));
  const web = stacks.includes("web");
  const cli = stacks.includes("cli");
  return {
    shots: web ? pages.filter((s) => !s.maintenance) : [],
    frozen: cli ? pages.filter((s) => s.maintenance) : [],
    terminals: cli
      ? lists.terminals.filter((s) => capturedBy(s.target, "docs") && picked(s.name))
      : [],
  } satisfies DocsEntries;
}

function expectedNames(stack: Stack): string[] {
  const { shots, frozen, terminals } = docsEntries([stack]);
  return [...shots, ...frozen, ...terminals].flatMap((entry) =>
    THEMES.map(({ suffix }) => `${entry.name}${suffix}`),
  );
}

function statePath(dir: string, stack: Stack): string {
  return join(dir, `${stack}.json`);
}

async function readState(dir: string, stack: Stack): Promise<State> {
  const path = statePath(dir, stack);
  const state = stateSchema.parse(JSON.parse(await readFile(path, "utf8")));
  if (state.stack !== stack)
    throw new Error(`[docs-images] ${path} holds the ${state.stack} stack`);
  return state;
}

export class CaptureState {
  private readonly images: Record<Stack, Map<string, z.infer<typeof imageSchema>>> = {
    web: new Map(),
    cli: new Map(),
  };

  record(stack: Stack, name: string, file: string, written: Written) {
    this.images[stack].set(name, {
      file: relative(CAPTURE, file).split(sep).join("/"),
      ...written,
    });
  }

  async write(stacks: readonly Stack[], merge: boolean) {
    for (const stack of stacks) {
      const previous = merge ? await readState(CAPTURE, stack).catch(() => null) : null;
      const images = { ...previous?.images, ...Object.fromEntries(this.images[stack]) };
      const state: State = {
        version: 1,
        stack,
        images: Object.fromEntries(
          Object.entries(images).toSorted(([a], [b]) => a.localeCompare(b)),
        ),
      };
      const path = statePath(CAPTURE, stack);
      await mkdir(CAPTURE, { recursive: true });
      await writeFile(path, `${JSON.stringify(state, null, 2)}\n`);
      console.log(`[docs-shots] wrote ${relative(ROOT, path)}`);
    }
  }
}

export async function readCapture(dir: string): Promise<CapturedImage[]> {
  const images: CapturedImage[] = [];
  for (const stack of STACKS) {
    const state = await readState(dir, stack);
    const expected = new Set(expectedNames(stack));
    const missing = [...expected].filter((name) => !(name in state.images));
    const extra = Object.keys(state.images).filter((name) => !expected.has(name));
    if (missing.length > 0 || extra.length > 0)
      throw new Error(
        `[docs-images] the ${stack} capture does not match the screenshot lists (missing: ${missing.join(", ") || "none"}; not listed: ${extra.join(", ") || "none"})`,
      );
    for (const [name, image] of Object.entries(state.images)) {
      const file = join(dir, image.file);
      const { size } = await stat(file);
      if (size !== image.bytes)
        throw new Error(
          `[docs-images] ${image.file} is ${size} bytes, its capture says ${image.bytes}`,
        );
      images.push({ ...image, name, file });
    }
  }
  return images.toSorted((a, b) => a.name.localeCompare(b.name));
}
