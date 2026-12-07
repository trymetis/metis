import { z } from "zod";

import type { CapturedImage } from "./capture.ts";

export const MANIFEST = "manifest.json";
export const IMMUTABLE = "public, max-age=31536000, immutable";
export const FRESH = "public, max-age=60";

const entrySchema = z
  .object({
    key: z.string(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    bytes: z.number().int().positive(),
  })
  .strict();

export const manifestSchema = z
  .object({
    version: z.literal(1),
    images: z.record(z.string(), entrySchema),
    retained: z.array(z.string()),
  })
  .strict();

export type Manifest = z.infer<typeof manifestSchema>;

export function keyOf(image: CapturedImage): string {
  return `images/${image.name}.${image.hash.slice(0, 16)}.webp`;
}

export function nextManifest(previous: Manifest, images: CapturedImage[]): Manifest {
  const entries = images.map((image) => {
    const key = keyOf(image);
    const kept = previous.images[image.name];
    const { width, height, bytes } = image;
    return [image.name, kept?.key === key ? kept : { key, width, height, bytes }] as const;
  });
  const keys = new Set(entries.map(([, entry]) => entry.key));
  const live = Object.values(previous.images).map((entry) => entry.key);
  return {
    version: 1,
    images: Object.fromEntries(entries),
    retained: live.filter((key) => !keys.has(key)).toSorted(),
  };
}
