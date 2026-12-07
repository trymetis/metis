import type { PushStore } from "@metis/gateway-contract/push";
import { z } from "zod";

import { query, run } from "./db";

const pushRowSchema = z.object({
  url: z.string(),
  secret: z.string(),
  failing_since: z.string().nullable(),
});

export const pushStore: PushStore = {
  async getPush(address) {
    const rows = await query(
      pushRowSchema,
      "SELECT url, secret, failing_since FROM push_subscription WHERE address = ?",
      [address],
    );
    const row = rows[0];
    return row ? { url: row.url, secret: row.secret, failingSince: row.failing_since } : null;
  },

  async putPush(address, { url, secret }) {
    await run(
      `INSERT INTO push_subscription (address, url, secret) VALUES (?, ?, ?)
       ON CONFLICT (address) DO UPDATE SET
         url = excluded.url, secret = excluded.secret, failing_since = NULL`,
      [address, url, secret],
    );
  },

  async deletePush(address) {
    await run("DELETE FROM push_subscription WHERE address = ?", [address]);
  },

  async setPushFailing(address, since) {
    await run("UPDATE push_subscription SET failing_since = ? WHERE address = ?", [since, address]);
  },
};
