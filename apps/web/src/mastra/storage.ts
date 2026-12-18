import "server-only";
import { createClient } from "@libsql/client";
import { LibSQLStore } from "@mastra/libsql";

import { config } from "@/config";

import { slimmingClient } from "./snapshot-size";

const local = config.db.mastra.url.startsWith("file:");

export const storage = new LibSQLStore(
  local
    ? { id: "metis-mastra", ...config.db.mastra }
    : { id: "metis-mastra", client: slimmingClient(createClient(config.db.mastra)) },
);
