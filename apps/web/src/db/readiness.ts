import "server-only";
import { sql } from "drizzle-orm";

import { db } from ".";

const PROBE_TIMEOUT_MS = 5_000;

export async function databaseReady(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no answer within ${PROBE_TIMEOUT_MS} ms`)),
      PROBE_TIMEOUT_MS,
    );
  });
  try {
    await Promise.race([db.run(sql`select 1`), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
