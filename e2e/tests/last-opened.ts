import type { Page } from "@playwright/test";
import { z } from "zod";

const READ = `Object.entries(localStorage)
  .filter(([key]) => key.startsWith("metis:last-opened:"))
  .map(([, value]) => value)`;

export async function lastOpened(page: Page): Promise<string[]> {
  return z.array(z.string()).parse(await page.evaluate(READ));
}
