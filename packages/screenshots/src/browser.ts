import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import { type Browser, chromium, type Page, type PageScreenshotOptions } from "@playwright/test";
import sharp from "sharp";

export const RENDER_FLAGS = [
  "--disable-lcd-text",
  "--font-render-hinting=none",
  "--disable-font-subpixel-positioning",
  "--disable-skia-runtime-opts",
  "--force-color-profile=srgb",
  "--disable-gpu",
];

export const VIEWPORT = { width: 1440, height: 900 };

export function launch(cdpUrl?: string): Promise<Browser> {
  return cdpUrl
    ? chromium.connectOverCDP(cdpUrl)
    : chromium.launch({ channel: "chrome", headless: true, args: RENDER_FLAGS });
}

export function contextOptions(baseURL: string) {
  return {
    baseURL,
    viewport: { ...VIEWPORT },
    deviceScaleFactor: 2,
    colorScheme: "light" as const,
    timezoneId: "UTC",
    locale: "en-US",
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.10" },
  };
}

export interface Written {
  hash: string;
  width: number;
  height: number;
  bytes: number;
}

export async function writeWebp(png: Buffer, file: string): Promise<Written> {
  await mkdir(dirname(file), { recursive: true });
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const hash = createHash("sha256")
    .update(`${info.width}x${info.height}x${info.channels}\n`)
    .update(data)
    .digest("hex");
  const out = await sharp(png).webp({ quality: 80 }).toFile(file);
  return { hash, width: out.width, height: out.height, bytes: out.size };
}

export async function shoot(
  page: Page,
  file: string,
  options: PageScreenshotOptions = {},
): Promise<Written> {
  return writeWebp(await page.screenshot({ ...options, type: "png" }), file);
}
